use crate::boost_batch::{self, BatchCounts, BatchFailureAction};
use crate::db::Db;
use crate::features::memory_read::service::{
    request_staff_boost_from_local_app_data, DumpWaitConfig,
    StaffBoostResult as BridgeStaffBoostResult,
};

use super::query;
use super::service::{
    self, PreparedStaffBoost, StaffBoostBatchContext, StaffBoostError, VerifiedStaffBoost,
};
use crate::features::player::boost_gate;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct MyStaffBoostProgress {
    pub(crate) processed: usize,
    pub(crate) total: usize,
    pub(crate) updated: usize,
    pub(crate) skipped: usize,
    pub(crate) failed: usize,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct MyStaffBoostResult {
    pub(crate) updated: usize,
    pub(crate) skipped: usize,
    pub(crate) failed: usize,
    pub(crate) recovery_required: bool,
    pub(crate) recovery_message: Option<String>,
}

pub(crate) fn execute_staff_boost<F>(
    uid: i64,
    db: &Db,
    request_bridge_boost: F,
) -> Result<VerifiedStaffBoost, StaffBoostError>
where
    F: FnOnce(&PreparedStaffBoost) -> Result<BridgeStaffBoostResult, StaffBoostError>,
{
    let _guard = boost_gate::acquire_boost_gate().map_err(|message| StaffBoostError::Bridge {
        kind: "inProgress".to_string(),
        message,
    })?;
    let prepared = {
        let conn = db.0.lock().map_err(|_| StaffBoostError::Eligibility {
            kind: "databaseUnavailable".to_string(),
            message: "could not read the current snapshot for this staff boost".to_string(),
        })?;
        service::prepare_current_ability_boost(&conn, uid)?
    };
    let result = match request_bridge_boost(&prepared) {
        Ok(result) => result,
        Err(error @ StaffBoostError::SnapshotSync { .. }) => {
            mark_recovery_required(db, &prepared)?;
            return Err(error);
        }
        Err(error) => return Err(error),
    };
    let reconciled = {
        let mut conn = db.0.lock().map_err(|_| StaffBoostError::SnapshotSync {
            message: "FM changed, but the local database is unavailable. Load Data again."
                .to_string(),
        })?;
        service::reconcile_verified_boost(&mut conn, &prepared, result)
    };
    match reconciled {
        Ok(result) => Ok(result),
        Err(error) => {
            mark_recovery_required(db, &prepared)?;
            Err(error)
        }
    }
}

pub(crate) fn execute_my_staff_boost<F, R>(
    db: &Db,
    request_bridge_boost: F,
    on_progress: R,
) -> Result<MyStaffBoostResult, StaffBoostError>
where
    F: FnMut(&PreparedStaffBoost) -> Result<BridgeStaffBoostResult, StaffBoostError>,
    R: FnMut(MyStaffBoostProgress) -> bool,
{
    let guard = boost_gate::acquire_boost_gate().map_err(|message| StaffBoostError::Bridge {
        kind: "inProgress".to_string(),
        message,
    })?;
    execute_my_staff_boost_under_guard(db, &guard, request_bridge_boost, on_progress)
}

pub(crate) fn execute_my_staff_boost_under_guard<F, R>(
    db: &Db,
    _guard: &boost_gate::BoostGuard,
    mut request_bridge_boost: F,
    mut on_progress: R,
) -> Result<MyStaffBoostResult, StaffBoostError>
where
    F: FnMut(&PreparedStaffBoost) -> Result<BridgeStaffBoostResult, StaffBoostError>,
    R: FnMut(MyStaffBoostProgress) -> bool,
{
    let outcome = boost_batch::run(
        || capture_my_staff_boost_cohort(db),
        |counts| {
            let _ = on_progress(progress(counts));
        },
        |context, uid| prepare_my_staff_boost(db, uid, context),
        |context, _| {
            let conn = db.0.lock().map_err(|_| StaffBoostError::SnapshotSync {
                message:
                    "The active save or snapshot changed. Load Data again before continuing the My Staff boost."
                        .to_string(),
            })?;
            if service::boost_context_matches(&conn, context)? {
                Ok(())
            } else {
                Err(StaffBoostError::SnapshotSync {
                    message:
                        "The active save or snapshot changed. Load Data again before continuing the My Staff boost."
                            .to_string(),
                })
            }
        },
        |prepared| {
            let bridge_result = request_bridge_boost(&prepared)?;
            let mut conn = db.0.lock().map_err(|_| StaffBoostError::SnapshotSync {
                message: "FM changed, but the local database is unavailable. Load Data again."
                    .to_string(),
            })?;
            service::reconcile_verified_boost(&mut conn, &prepared, bridge_result).map(|_| ())
        },
        classify_my_staff_boost_failure,
        |context, _| {
            let conn = db.0.lock().map_err(|_| StaffBoostError::SnapshotSync {
                message:
                    "FM may have changed, but the recovery requirement could not be saved. Load Data again."
                        .to_string(),
            })?;
            service::require_load_data_for_boost(&conn, &context.recovery_context())
        },
    )?;

    Ok(MyStaffBoostResult {
        updated: outcome.counts.updated,
        skipped: outcome.counts.skipped,
        failed: outcome.counts.failed,
        recovery_required: outcome.recovery_error.is_some(),
        recovery_message: outcome.recovery_error.map(|error| error.to_string()),
    })
}

fn progress(counts: BatchCounts) -> MyStaffBoostProgress {
    MyStaffBoostProgress {
        processed: counts.processed(),
        total: counts.total,
        updated: counts.updated,
        skipped: counts.skipped,
        failed: counts.failed,
    }
}

fn classify_my_staff_boost_failure(error: &StaffBoostError) -> BatchFailureAction {
    match error {
        StaffBoostError::Eligibility { kind, .. } if kind == "currentAbilityAtLimit" => {
            BatchFailureAction::Skip
        }
        StaffBoostError::LiveValue { .. } => BatchFailureAction::Failed,
        StaffBoostError::Bridge { .. } => BatchFailureAction::Stop,
        _ => BatchFailureAction::Recover,
    }
}

fn capture_my_staff_boost_cohort(
    db: &Db,
) -> Result<(StaffBoostBatchContext, Vec<i64>), StaffBoostError> {
    let conn = db.0.lock().map_err(|_| StaffBoostError::Eligibility {
        kind: "databaseUnavailable".to_string(),
        message: "could not read the current snapshot for this My Staff boost".to_string(),
    })?;
    let context = service::capture_boost_context(&conn)?;
    let staff_uids = query::list_my_staff_uids(&conn, context.save_id, context.snapshot_id)
        .map_err(|message| StaffBoostError::Eligibility {
            kind: "database".to_string(),
            message,
        })?
        .ok_or_else(|| StaffBoostError::Eligibility {
            kind: "managedClubRequired".to_string(),
            message: "Select your managed club in Settings before boosting My Staff.".to_string(),
        })?;
    Ok((context, staff_uids))
}

fn prepare_my_staff_boost(
    db: &Db,
    uid: i64,
    expected_context: &StaffBoostBatchContext,
) -> Result<PreparedStaffBoost, StaffBoostError> {
    let conn = db.0.lock().map_err(|_| StaffBoostError::Eligibility {
        kind: "databaseUnavailable".to_string(),
        message: "could not read the current snapshot for this My Staff boost".to_string(),
    })?;
    if !service::boost_context_matches(&conn, expected_context)? {
        return Err(StaffBoostError::SnapshotSync {
            message:
                "The active save or snapshot changed. Load Data again before continuing the My Staff boost."
                    .to_string(),
        });
    }
    service::prepare_current_ability_boost(&conn, uid)
}

fn mark_recovery_required(db: &Db, prepared: &PreparedStaffBoost) -> Result<(), StaffBoostError> {
    let conn = db.0.lock().map_err(|_| StaffBoostError::SnapshotSync {
        message:
            "FM may have changed, but the recovery requirement could not be saved. Load Data again."
                .to_string(),
    })?;
    service::require_load_data_for_boost(&conn, &prepared.context())
}

pub(crate) fn request_local_staff_boost(
    prepared: &PreparedStaffBoost,
) -> Result<BridgeStaffBoostResult, StaffBoostError> {
    request_staff_boost_from_local_app_data(
        &prepared.source_request_id,
        prepared.staff_uid,
        prepared.expected_current_ability as i32,
        prepared.expected_potential_ability as i32,
        DumpWaitConfig::default(),
    )
    .map_err(service::map_bridge_error)
}
