use crate::db::Db;
use crate::features::player::boost_batch::{
    self as player_batch, DynamicPaPhaseResult, SquadPlayerBoostProgress, SquadPlayerBoostResult,
};
use crate::features::player::boost_gate;
use crate::features::player::service::PlayerBoostError;
use crate::features::staff::boost_batch::{self as staff_batch, MyStaffBoostResult};
use crate::features::staff::service::StaffBoostError;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ManagedClubBoostPhase {
    Wonderkids,
    DynamicPa,
    PlayerCurrentAbility,
    StaffCurrentAbility,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct ManagedClubBoostProgress {
    pub(crate) phase: ManagedClubBoostPhase,
    pub(crate) processed: usize,
    pub(crate) total: usize,
    pub(crate) updated: usize,
    pub(crate) skipped: usize,
    pub(crate) failed: usize,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct ManagedClubBoostResult {
    pub(crate) wonderkids: SquadPlayerBoostResult,
    pub(crate) dynamic_pa: Option<DynamicPaPhaseResult>,
    pub(crate) player_current_ability: Option<SquadPlayerBoostResult>,
    pub(crate) staff_current_ability: Option<MyStaffBoostResult>,
}

#[derive(Debug)]
pub(crate) enum ManagedClubBoostError {
    Player(PlayerBoostError),
    Staff(StaffBoostError),
}

impl From<PlayerBoostError> for ManagedClubBoostError {
    fn from(error: PlayerBoostError) -> Self {
        Self::Player(error)
    }
}

impl From<StaffBoostError> for ManagedClubBoostError {
    fn from(error: StaffBoostError) -> Self {
        Self::Staff(error)
    }
}

pub(crate) fn boost_managed_club(
    db: &Db,
    on_progress: impl FnMut(ManagedClubBoostProgress) -> bool,
) -> Result<ManagedClubBoostResult, ManagedClubBoostError> {
    let on_progress = std::cell::RefCell::new(on_progress);
    let guard = boost_gate::acquire_boost_gate().map_err(|message| PlayerBoostError::Bridge {
        kind: "inProgress".to_string(),
        message,
    })?;

    execute_managed_club_boost(
        || player_batch::ensure_dynamic_pa_can_start(db).map_err(Into::into),
        || {
            player_batch::execute_squad_wonderkid_mentality_under_guard(
                db,
                &guard,
                player_batch::request_local_player_boost,
                |progress| {
                    on_progress.borrow_mut()(player_progress(
                        ManagedClubBoostPhase::Wonderkids,
                        progress,
                    ))
                },
            )
            .map_err(Into::into)
        },
        || {
            player_batch::execute_squad_dynamic_pa_under_guard(
                db,
                &guard,
                player_batch::request_local_player_boost,
                |progress| {
                    on_progress.borrow_mut()(player_progress(
                        ManagedClubBoostPhase::DynamicPa,
                        progress,
                    ))
                },
            )
            .map_err(Into::into)
        },
        || {
            player_batch::execute_squad_current_ability_under_guard(
                db,
                &guard,
                player_batch::request_local_player_boost,
                |progress| {
                    on_progress.borrow_mut()(player_progress(
                        ManagedClubBoostPhase::PlayerCurrentAbility,
                        progress,
                    ))
                },
            )
            .map_err(Into::into)
        },
        || {
            staff_batch::execute_my_staff_boost_under_guard(
                db,
                &guard,
                staff_batch::request_local_staff_boost,
                |progress| {
                    on_progress.borrow_mut()(ManagedClubBoostProgress {
                        phase: ManagedClubBoostPhase::StaffCurrentAbility,
                        processed: progress.processed,
                        total: progress.total,
                        updated: progress.updated,
                        skipped: progress.skipped,
                        failed: progress.failed,
                    })
                },
            )
            .map_err(Into::into)
        },
    )
}

fn player_progress(
    phase: ManagedClubBoostPhase,
    progress: SquadPlayerBoostProgress,
) -> ManagedClubBoostProgress {
    ManagedClubBoostProgress {
        phase,
        processed: progress.processed,
        total: progress.total,
        updated: progress.updated,
        skipped: progress.skipped,
        failed: progress.failed,
    }
}

/// Runs the phases in order, after the preflight passes, and stops before the next phase as
/// soon as one requires Load Data.
fn execute_managed_club_boost<C, W, D, P, S>(
    ensure_can_start: C,
    boost_wonderkids: W,
    grow_dynamic_pa: D,
    boost_player_current_ability: P,
    boost_staff_current_ability: S,
) -> Result<ManagedClubBoostResult, ManagedClubBoostError>
where
    C: FnOnce() -> Result<(), ManagedClubBoostError>,
    W: FnOnce() -> Result<SquadPlayerBoostResult, ManagedClubBoostError>,
    D: FnOnce() -> Result<DynamicPaPhaseResult, ManagedClubBoostError>,
    P: FnOnce() -> Result<SquadPlayerBoostResult, ManagedClubBoostError>,
    S: FnOnce() -> Result<MyStaffBoostResult, ManagedClubBoostError>,
{
    ensure_can_start()?;
    let mut result = ManagedClubBoostResult {
        wonderkids: boost_wonderkids()?,
        dynamic_pa: None,
        player_current_ability: None,
        staff_current_ability: None,
    };
    if result.wonderkids.recovery_required {
        return Ok(result);
    }

    let dynamic_pa = result.dynamic_pa.insert(grow_dynamic_pa()?);
    if dynamic_pa.batch.recovery_required {
        return Ok(result);
    }

    let player_current_ability = result
        .player_current_ability
        .insert(boost_player_current_ability()?);
    if player_current_ability.recovery_required {
        return Ok(result);
    }

    result.staff_current_ability = Some(boost_staff_current_ability()?);
    Ok(result)
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;
    use crate::features::player::dynamic_pa::DynamicPaUnavailable;

    fn player_result(recovery_required: bool) -> SquadPlayerBoostResult {
        SquadPlayerBoostResult {
            updated: 1,
            skipped: 0,
            failed: 0,
            recovery_required,
            recovery_message: recovery_required.then(|| "Load Data again".to_string()),
        }
    }

    fn dynamic_result(
        recovery_required: bool,
        unavailable: Option<DynamicPaUnavailable>,
    ) -> DynamicPaPhaseResult {
        DynamicPaPhaseResult {
            batch: player_result(recovery_required),
            unavailable,
            recipients: Vec::new(),
        }
    }

    fn staff_result() -> MyStaffBoostResult {
        MyStaffBoostResult {
            updated: 1,
            skipped: 0,
            failed: 0,
            recovery_required: false,
            recovery_message: None,
        }
    }

    #[test]
    fn runs_every_boost_in_order_after_the_preflight() {
        let phases = RefCell::new(Vec::new());

        let result = execute_managed_club_boost(
            || {
                phases.borrow_mut().push("preflight");
                Ok(())
            },
            || {
                phases.borrow_mut().push("wonderkids");
                Ok(player_result(false))
            },
            || {
                phases.borrow_mut().push("dynamic PA");
                Ok(dynamic_result(false, None))
            },
            || {
                phases.borrow_mut().push("player CA");
                Ok(player_result(false))
            },
            || {
                phases.borrow_mut().push("staff CA");
                Ok(staff_result())
            },
        )
        .expect("combined boost");

        assert_eq!(
            phases.into_inner(),
            [
                "preflight",
                "wonderkids",
                "dynamic PA",
                "player CA",
                "staff CA"
            ]
        );
        assert!(result.dynamic_pa.is_some());
        assert!(result.player_current_ability.is_some());
        assert!(result.staff_current_ability.is_some());
    }

    #[test]
    fn an_outdated_bridge_stops_the_run_before_any_phase() {
        let error = execute_managed_club_boost(
            || {
                Err(PlayerBoostError::Bridge {
                    kind: "unavailable".to_string(),
                    message: "Update the bridge plugin".to_string(),
                }
                .into())
            },
            || panic!("Wonderkid must not run"),
            || panic!("dynamic PA must not run"),
            || panic!("player CA must not run"),
            || panic!("staff CA must not run"),
        )
        .expect_err("preflight failure");

        assert!(matches!(
            error,
            ManagedClubBoostError::Player(PlayerBoostError::Bridge { kind, .. })
                if kind == "unavailable"
        ));
    }

    #[test]
    fn stops_after_wonderkids_require_load_data() {
        let result = execute_managed_club_boost(
            || Ok(()),
            || Ok(player_result(true)),
            || panic!("dynamic PA must not run"),
            || panic!("player CA must not run"),
            || panic!("staff CA must not run"),
        )
        .expect("partial combined boost");

        assert!(result.wonderkids.recovery_required);
        assert!(result.dynamic_pa.is_none());
        assert!(result.player_current_ability.is_none());
        assert!(result.staff_current_ability.is_none());
    }

    #[test]
    fn stops_after_dynamic_pa_requires_load_data() {
        let result = execute_managed_club_boost(
            || Ok(()),
            || Ok(player_result(false)),
            || Ok(dynamic_result(true, None)),
            || panic!("player CA must not run"),
            || panic!("staff CA must not run"),
        )
        .expect("partial combined boost");

        assert!(result
            .dynamic_pa
            .is_some_and(|phase| phase.batch.recovery_required));
        assert!(result.player_current_ability.is_none());
        assert!(result.staff_current_ability.is_none());
    }

    #[test]
    fn an_unavailable_dynamic_phase_lets_the_other_boosts_run() {
        let result = execute_managed_club_boost(
            || Ok(()),
            || Ok(player_result(false)),
            || {
                Ok(dynamic_result(
                    false,
                    Some(DynamicPaUnavailable::SeasonStats),
                ))
            },
            || Ok(player_result(false)),
            || Ok(staff_result()),
        )
        .expect("combined boost");

        assert_eq!(
            result.dynamic_pa.and_then(|phase| phase.unavailable),
            Some(DynamicPaUnavailable::SeasonStats)
        );
        assert!(result.player_current_ability.is_some());
        assert!(result.staff_current_ability.is_some());
    }

    #[test]
    fn stops_after_player_ca_requires_load_data() {
        let result = execute_managed_club_boost(
            || Ok(()),
            || Ok(player_result(false)),
            || Ok(dynamic_result(false, None)),
            || Ok(player_result(true)),
            || panic!("staff CA must not run"),
        )
        .expect("partial combined boost");

        assert!(result
            .player_current_ability
            .is_some_and(|phase| phase.recovery_required));
        assert!(result.staff_current_ability.is_none());
    }
}
