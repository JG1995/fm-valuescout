use crate::boost_batch::{self, BatchCounts, BatchFailureAction};
use crate::db::Db;
use crate::features::managed_club::service as managed_club_service;
use crate::features::memory_read::service::{
    request_player_boost_from_local_app_data, DumpWaitConfig,
    PlayerBoostResult as BridgeBoostResult,
};
use crate::features::planner::squad as planner_squad;

use super::boost_gate;
use super::service::{
    self, PlayerBoostContext, PlayerBoostError, PreparedPlayerBoost, VerifiedPlayerBoost,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct SquadPlayerBoostProgress {
    pub(crate) processed: usize,
    pub(crate) total: usize,
    pub(crate) updated: usize,
    pub(crate) skipped: usize,
    pub(crate) failed: usize,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct SquadPlayerBoostResult {
    pub(crate) updated: usize,
    pub(crate) skipped: usize,
    pub(crate) failed: usize,
    pub(crate) recovery_required: bool,
    pub(crate) recovery_message: Option<String>,
}

pub(crate) fn execute_player_boost<F>(
    uid: i64,
    db: &Db,
    prepare: fn(&rusqlite::Connection, i64) -> Result<PreparedPlayerBoost, PlayerBoostError>,
    request_bridge_boost: F,
) -> Result<VerifiedPlayerBoost, PlayerBoostError>
where
    F: FnOnce(&PreparedPlayerBoost) -> Result<BridgeBoostResult, PlayerBoostError>,
{
    let _guard = acquire_player_boost_gate()?;
    let prepared = prepare_player_boost(uid, db, prepare)?;
    match request_and_reconcile_player_boost(&prepared, db, request_bridge_boost) {
        Ok(result) => Ok(result),
        Err(error @ PlayerBoostError::SnapshotSync { .. }) => {
            mark_player_boost_recovery_required(db, &prepared.context())?;
            Err(error)
        }
        Err(error) => Err(error),
    }
}

pub(crate) fn execute_squad_current_ability<F, R>(
    db: &Db,
    request_bridge_boost: F,
    on_progress: R,
) -> Result<SquadPlayerBoostResult, PlayerBoostError>
where
    F: FnMut(&PreparedPlayerBoost) -> Result<BridgeBoostResult, PlayerBoostError>,
    R: FnMut(SquadPlayerBoostProgress) -> bool,
{
    let guard = acquire_player_boost_gate()?;
    execute_squad_current_ability_under_guard(db, &guard, request_bridge_boost, on_progress)
}

pub(crate) fn execute_squad_wonderkid_mentality<F, R>(
    db: &Db,
    request_bridge_boost: F,
    on_progress: R,
) -> Result<SquadPlayerBoostResult, PlayerBoostError>
where
    F: FnMut(&PreparedPlayerBoost) -> Result<BridgeBoostResult, PlayerBoostError>,
    R: FnMut(SquadPlayerBoostProgress) -> bool,
{
    let guard = acquire_player_boost_gate()?;
    execute_squad_wonderkid_mentality_under_guard(db, &guard, request_bridge_boost, on_progress)
}

pub(crate) fn execute_squad_current_ability_under_guard<F, R>(
    db: &Db,
    guard: &boost_gate::BoostGuard,
    request_bridge_boost: F,
    on_progress: R,
) -> Result<SquadPlayerBoostResult, PlayerBoostError>
where
    F: FnMut(&PreparedPlayerBoost) -> Result<BridgeBoostResult, PlayerBoostError>,
    R: FnMut(SquadPlayerBoostProgress) -> bool,
{
    execute_squad_player_boost_under_guard(
        db,
        guard,
        service::prepare_squad_current_ability_boost,
        request_bridge_boost,
        on_progress,
    )
}

pub(crate) fn execute_squad_wonderkid_mentality_under_guard<F, R>(
    db: &Db,
    guard: &boost_gate::BoostGuard,
    request_bridge_boost: F,
    on_progress: R,
) -> Result<SquadPlayerBoostResult, PlayerBoostError>
where
    F: FnMut(&PreparedPlayerBoost) -> Result<BridgeBoostResult, PlayerBoostError>,
    R: FnMut(SquadPlayerBoostProgress) -> bool,
{
    execute_squad_player_boost_under_guard(
        db,
        guard,
        service::prepare_wonderkid_mentality_boost,
        request_bridge_boost,
        on_progress,
    )
}

fn execute_squad_player_boost_under_guard<F, R>(
    db: &Db,
    _guard: &boost_gate::BoostGuard,
    prepare: fn(&rusqlite::Connection, i64) -> Result<PreparedPlayerBoost, PlayerBoostError>,
    mut request_bridge_boost: F,
    on_progress: R,
) -> Result<SquadPlayerBoostResult, PlayerBoostError>
where
    F: FnMut(&PreparedPlayerBoost) -> Result<BridgeBoostResult, PlayerBoostError>,
    R: FnMut(SquadPlayerBoostProgress) -> bool,
{
    let cohort = capture_squad_cohort(db)?;
    run_squad_phase(
        db,
        cohort,
        prepare,
        |prepared| {
            request_and_reconcile_player_boost(&prepared, db, |prepared| {
                request_bridge_boost(prepared)
            })
            .map(|_| ())
        },
        on_progress,
    )
}

/// Runs one squad phase over a captured managed-club cohort: each player is prepared under
/// the writer after the captured context is re-checked, then executed outside it.
fn run_squad_phase<P>(
    db: &Db,
    cohort: (PlayerBoostContext, Vec<i64>),
    mut prepare: impl FnMut(&rusqlite::Connection, i64) -> Result<P, PlayerBoostError>,
    execute: impl FnMut(P) -> Result<(), PlayerBoostError>,
    mut on_progress: impl FnMut(SquadPlayerBoostProgress) -> bool,
) -> Result<SquadPlayerBoostResult, PlayerBoostError> {
    let outcome = boost_batch::run(
        || Ok(cohort),
        |counts| {
            let _ = on_progress(progress(counts));
        },
        |context, uid| {
            let conn = db.0.lock().map_err(|_| PlayerBoostError::Eligibility {
                kind: "databaseUnavailable".to_string(),
                message: "could not read the current snapshot for this player boost".to_string(),
            })?;
            ensure_squad_boost_context(&conn, context)?;
            prepare(&conn, uid)
        },
        |context, _| ensure_squad_boost_context_is_current(db, context),
        execute,
        classify_squad_player_boost_failure,
        |context, _| mark_player_boost_recovery_required(db, context),
    )?;

    Ok(SquadPlayerBoostResult {
        updated: outcome.counts.updated,
        skipped: outcome.counts.skipped,
        failed: outcome.counts.failed,
        recovery_required: outcome.recovery_error.is_some(),
        recovery_message: outcome.recovery_error.map(|error| error.to_string()),
    })
}

fn capture_squad_cohort(db: &Db) -> Result<(PlayerBoostContext, Vec<i64>), PlayerBoostError> {
    let conn = db.0.lock().map_err(|_| PlayerBoostError::Eligibility {
        kind: "databaseUnavailable".to_string(),
        message: "could not read the current snapshot for this squad boost".to_string(),
    })?;
    capture_squad_player_boost_cohort(&conn)
}

fn progress(counts: BatchCounts) -> SquadPlayerBoostProgress {
    SquadPlayerBoostProgress {
        processed: counts.processed(),
        total: counts.total,
        updated: counts.updated,
        skipped: counts.skipped,
        failed: counts.failed,
    }
}

fn classify_squad_player_boost_failure(error: &PlayerBoostError) -> BatchFailureAction {
    match error {
        PlayerBoostError::Eligibility { kind, .. }
            if matches!(
                kind.as_str(),
                "unknownAge" | "ageIneligible" | "currentAbilityAtLimit" | "noEligibleMentality"
            ) =>
        {
            BatchFailureAction::Skip
        }
        PlayerBoostError::LiveValue { .. } => BatchFailureAction::Failed,
        _ => BatchFailureAction::Recover,
    }
}

fn acquire_player_boost_gate() -> Result<boost_gate::BoostGuard, PlayerBoostError> {
    boost_gate::acquire_boost_gate().map_err(|message| PlayerBoostError::Bridge {
        kind: "inProgress".to_string(),
        message,
    })
}

fn capture_squad_player_boost_cohort(
    conn: &rusqlite::Connection,
) -> Result<(PlayerBoostContext, Vec<i64>), PlayerBoostError> {
    let context = service::capture_active_player_boost_context(conn)?;
    let managed_club =
        managed_club_service::selected_club(conn, context.save_id).map_err(|_| {
            PlayerBoostError::Eligibility {
                kind: "database".to_string(),
                message: "could not read the managed club for this squad boost".to_string(),
            }
        })?;
    if managed_club.is_none() {
        return Err(PlayerBoostError::Eligibility {
            kind: "managedClubRequired".to_string(),
            message: "Select your managed club in Settings before boosting the squad.".to_string(),
        });
    }
    let player_uids =
        planner_squad::list_squad_player_uids(conn, context.save_id, context.snapshot_id).map_err(
            |_| PlayerBoostError::Eligibility {
                kind: "database".to_string(),
                message: "could not read the current squad for this boost".to_string(),
            },
        )?;
    Ok((context, player_uids))
}

fn prepare_player_boost(
    uid: i64,
    db: &Db,
    prepare: fn(&rusqlite::Connection, i64) -> Result<PreparedPlayerBoost, PlayerBoostError>,
) -> Result<PreparedPlayerBoost, PlayerBoostError> {
    let conn = db.0.lock().map_err(|_| PlayerBoostError::Eligibility {
        kind: "databaseUnavailable".to_string(),
        message: "could not read the current snapshot for this player boost".to_string(),
    })?;
    prepare(&conn, uid)
}

fn ensure_squad_boost_context_is_current(
    db: &Db,
    expected_context: &PlayerBoostContext,
) -> Result<(), PlayerBoostError> {
    let conn = db.0.lock().map_err(|_| PlayerBoostError::SnapshotSync {
        message:
            "The active save or snapshot changed. Load Data again before continuing the squad boost."
                .to_string(),
    })?;
    ensure_squad_boost_context(&conn, expected_context)
}

fn ensure_squad_boost_context(
    conn: &rusqlite::Connection,
    expected_context: &PlayerBoostContext,
) -> Result<(), PlayerBoostError> {
    let matches = service::active_player_boost_context_matches(conn, expected_context).map_err(
        |_| PlayerBoostError::SnapshotSync {
            message:
                "The active save or snapshot changed. Load Data again before continuing the squad boost."
                    .to_string(),
        },
    )?;
    if matches {
        Ok(())
    } else {
        Err(PlayerBoostError::SnapshotSync {
            message:
                "The active save or snapshot changed. Load Data again before continuing the squad boost."
                    .to_string(),
        })
    }
}

fn mark_player_boost_recovery_required(
    db: &Db,
    context: &PlayerBoostContext,
) -> Result<(), PlayerBoostError> {
    let conn = db.0.lock().map_err(|_| PlayerBoostError::SnapshotSync {
        message:
            "FM may have changed, but FM ValueScout could not preserve the recovery requirement. Load Data again."
                .to_string(),
    })?;
    service::require_load_data_for_player_boost(&conn, context)
}

fn request_and_reconcile_player_boost<F>(
    prepared: &PreparedPlayerBoost,
    db: &Db,
    request_bridge_boost: F,
) -> Result<VerifiedPlayerBoost, PlayerBoostError>
where
    F: FnOnce(&PreparedPlayerBoost) -> Result<BridgeBoostResult, PlayerBoostError>,
{
    let bridge_result = request_bridge_boost(prepared)?;
    let mut conn = db.0.lock().map_err(|_| PlayerBoostError::SnapshotSync {
        message:
            "FM may have changed, but FM ValueScout could not update its snapshot. Load Data again."
                .to_string(),
    })?;
    service::reconcile_verified_boost(&mut conn, prepared, bridge_result)
}

pub(crate) fn request_local_player_boost(
    prepared: &PreparedPlayerBoost,
) -> Result<BridgeBoostResult, PlayerBoostError> {
    request_player_boost_from_local_app_data(
        &prepared.source_request_id,
        prepared.player_uid,
        prepared.expected_current_ability as i32,
        prepared.expected_potential_ability as i32,
        prepared.bridge_operation(),
        DumpWaitConfig::default(),
    )
    .map_err(service::map_bridge_error)
}
