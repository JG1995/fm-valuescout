use crate::db::Db;
use crate::features::player::boost_batch::{
    self as player_batch, SquadPlayerBoostProgress, SquadPlayerBoostResult,
};
use crate::features::player::boost_gate;
use crate::features::player::service::PlayerBoostError;
use crate::features::staff::boost_batch::{self as staff_batch, MyStaffBoostResult};
use crate::features::staff::service::StaffBoostError;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ManagedClubBoostPhase {
    Wonderkids,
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

fn execute_managed_club_boost<W, P, S>(
    boost_wonderkids: W,
    boost_player_current_ability: P,
    boost_staff_current_ability: S,
) -> Result<ManagedClubBoostResult, ManagedClubBoostError>
where
    W: FnOnce() -> Result<SquadPlayerBoostResult, ManagedClubBoostError>,
    P: FnOnce() -> Result<SquadPlayerBoostResult, ManagedClubBoostError>,
    S: FnOnce() -> Result<MyStaffBoostResult, ManagedClubBoostError>,
{
    let wonderkids = boost_wonderkids()?;
    if wonderkids.recovery_required {
        return Ok(ManagedClubBoostResult {
            wonderkids,
            player_current_ability: None,
            staff_current_ability: None,
        });
    }

    let player_current_ability = boost_player_current_ability()?;
    if player_current_ability.recovery_required {
        return Ok(ManagedClubBoostResult {
            wonderkids,
            player_current_ability: Some(player_current_ability),
            staff_current_ability: None,
        });
    }

    Ok(ManagedClubBoostResult {
        wonderkids,
        player_current_ability: Some(player_current_ability),
        staff_current_ability: Some(boost_staff_current_ability()?),
    })
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;

    fn player_result(recovery_required: bool) -> SquadPlayerBoostResult {
        SquadPlayerBoostResult {
            updated: 1,
            skipped: 0,
            failed: 0,
            recovery_required,
            recovery_message: recovery_required.then(|| "Load Data again".to_string()),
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
    fn runs_all_three_boosts_in_order() {
        let phases = RefCell::new(Vec::new());

        let result = execute_managed_club_boost(
            || {
                phases.borrow_mut().push("wonderkids");
                Ok(player_result(false))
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

        assert_eq!(phases.into_inner(), ["wonderkids", "player CA", "staff CA"]);
        assert!(result.player_current_ability.is_some());
        assert!(result.staff_current_ability.is_some());
    }

    #[test]
    fn stops_after_wonderkids_require_load_data() {
        let result = execute_managed_club_boost(
            || Ok(player_result(true)),
            || panic!("player CA must not run"),
            || panic!("staff CA must not run"),
        )
        .expect("partial combined boost");

        assert!(result.wonderkids.recovery_required);
        assert!(result.player_current_ability.is_none());
        assert!(result.staff_current_ability.is_none());
    }

    #[test]
    fn stops_after_player_ca_requires_load_data() {
        let result = execute_managed_club_boost(
            || Ok(player_result(false)),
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
