use serde::Serialize;
use tauri::State;

use crate::blocking;
use crate::db::Db;
use crate::features::player::boost_batch::{DynamicPaPhaseResult, DynamicPaRecipient};
use crate::features::player::commands::SquadPlayerBoostResultDto;
use crate::features::player::dynamic_pa::DynamicPaUnavailable;
use crate::features::player::service::PlayerBoostError;
use crate::features::staff::commands::MyStaffBoostResultDto;
use crate::features::staff::service::StaffBoostError;

use super::service::{
    self, ManagedClubBoostPhase as ServicePhase, ManagedClubBoostProgress, ManagedClubBoostResult,
};

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ManagedClubBoostPhase {
    Wonderkids,
    DynamicPa,
    PlayerCurrentAbility,
    StaffCurrentAbility,
}

impl From<ServicePhase> for ManagedClubBoostPhase {
    fn from(phase: ServicePhase) -> Self {
        match phase {
            ServicePhase::Wonderkids => Self::Wonderkids,
            ServicePhase::DynamicPa => Self::DynamicPa,
            ServicePhase::PlayerCurrentAbility => Self::PlayerCurrentAbility,
            ServicePhase::StaffCurrentAbility => Self::StaffCurrentAbility,
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedClubBoostProgressDto {
    pub phase: ManagedClubBoostPhase,
    pub processed: usize,
    pub total: usize,
    pub updated: usize,
    pub skipped: usize,
    pub failed: usize,
}

impl From<ManagedClubBoostProgress> for ManagedClubBoostProgressDto {
    fn from(progress: ManagedClubBoostProgress) -> Self {
        Self {
            phase: progress.phase.into(),
            processed: progress.processed,
            total: progress.total,
            updated: progress.updated,
            skipped: progress.skipped,
            failed: progress.failed,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DynamicPaUnavailableReason {
    SeasonStats,
    LeagueBaseline,
    EvidenceUnreadable,
}

impl From<DynamicPaUnavailable> for DynamicPaUnavailableReason {
    fn from(reason: DynamicPaUnavailable) -> Self {
        match reason {
            DynamicPaUnavailable::SeasonStats => Self::SeasonStats,
            DynamicPaUnavailable::LeagueBaseline => Self::LeagueBaseline,
            DynamicPaUnavailable::EvidenceUnreadable => Self::EvidenceUnreadable,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DynamicPaRecipientDto {
    pub uid: i64,
    pub name: String,
    pub previous_potential_ability: i64,
    pub potential_ability: i64,
}

impl From<DynamicPaRecipient> for DynamicPaRecipientDto {
    fn from(recipient: DynamicPaRecipient) -> Self {
        Self {
            uid: recipient.player_uid,
            name: recipient.name,
            previous_potential_ability: recipient.previous_potential_ability,
            potential_ability: recipient.potential_ability,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DynamicPaPhaseResultDto {
    #[serde(flatten)]
    pub batch: SquadPlayerBoostResultDto,
    pub unavailable_reason: Option<DynamicPaUnavailableReason>,
    pub recipients: Vec<DynamicPaRecipientDto>,
}

impl From<DynamicPaPhaseResult> for DynamicPaPhaseResultDto {
    fn from(result: DynamicPaPhaseResult) -> Self {
        Self {
            batch: result.batch.into(),
            unavailable_reason: result.unavailable.map(Into::into),
            recipients: result.recipients.into_iter().map(Into::into).collect(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedClubBoostResultDto {
    pub wonderkids: SquadPlayerBoostResultDto,
    pub dynamic_pa: Option<DynamicPaPhaseResultDto>,
    pub player_current_ability: Option<SquadPlayerBoostResultDto>,
    pub staff_current_ability: Option<MyStaffBoostResultDto>,
}

impl From<ManagedClubBoostResult> for ManagedClubBoostResultDto {
    fn from(result: ManagedClubBoostResult) -> Self {
        Self {
            wonderkids: result.wonderkids.into(),
            dynamic_pa: result.dynamic_pa.map(Into::into),
            player_current_ability: result.player_current_ability.map(Into::into),
            staff_current_ability: result.staff_current_ability.map(Into::into),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum ManagedClubBoostError {
    Player(PlayerBoostError),
    Staff(StaffBoostError),
}

impl From<service::ManagedClubBoostError> for ManagedClubBoostError {
    fn from(error: service::ManagedClubBoostError) -> Self {
        match error {
            service::ManagedClubBoostError::Player(error) => Self::Player(error),
            service::ManagedClubBoostError::Staff(error) => Self::Staff(error),
        }
    }
}

#[tauri::command]
pub async fn boost_managed_club(
    db: State<'_, Db>,
    on_progress: tauri::ipc::Channel<ManagedClubBoostProgressDto>,
) -> Result<ManagedClubBoostResultDto, ManagedClubBoostError> {
    let db = db.inner().clone();
    blocking::run(move || {
        service::boost_managed_club(&db, |progress| send_progress(&on_progress, progress.into()))
            .map(Into::into)
            .map_err(Into::into)
    })
    .await
}

fn send_progress(
    channel: &tauri::ipc::Channel<ManagedClubBoostProgressDto>,
    progress: ManagedClubBoostProgressDto,
) -> bool {
    match channel.send(progress) {
        Ok(()) => true,
        Err(error) => {
            log::debug!("managed-club boost progress delivery failed: {error}");
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::player::boost_batch::SquadPlayerBoostResult;
    use crate::features::staff::boost_batch::MyStaffBoostResult;

    fn player_result() -> SquadPlayerBoostResult {
        SquadPlayerBoostResult {
            updated: 1,
            skipped: 0,
            failed: 0,
            recovery_required: false,
            recovery_message: None,
        }
    }

    #[test]
    fn serializes_the_combined_result_for_the_frontend_contract() {
        let result: ManagedClubBoostResultDto = ManagedClubBoostResult {
            wonderkids: player_result(),
            dynamic_pa: Some(DynamicPaPhaseResult {
                batch: player_result(),
                unavailable: Some(DynamicPaUnavailable::LeagueBaseline),
                recipients: vec![DynamicPaRecipient {
                    player_uid: 77,
                    name: "Player 77".to_string(),
                    previous_potential_ability: 150,
                    potential_ability: 154,
                }],
            }),
            player_current_ability: Some(player_result()),
            staff_current_ability: Some(MyStaffBoostResult {
                updated: 1,
                skipped: 0,
                failed: 0,
                recovery_required: false,
                recovery_message: None,
            }),
        }
        .into();

        let json = serde_json::to_value(result).expect("serialize result");

        assert_eq!(json["wonderkids"]["updated"], 1);
        assert_eq!(json["dynamicPa"]["updated"], 1);
        assert_eq!(json["dynamicPa"]["recoveryRequired"], false);
        assert_eq!(json["dynamicPa"]["unavailableReason"], "leagueBaseline");
        assert_eq!(
            json["dynamicPa"]["recipients"],
            serde_json::json!([{
                "uid": 77,
                "name": "Player 77",
                "previousPotentialAbility": 150,
                "potentialAbility": 154,
            }])
        );
        assert_eq!(json["playerCurrentAbility"]["updated"], 1);
        assert_eq!(json["staffCurrentAbility"]["updated"], 1);
    }
}
