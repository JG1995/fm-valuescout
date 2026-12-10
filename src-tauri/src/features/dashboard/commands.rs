use serde::Serialize;
use tauri::State;

use crate::blocking;
use crate::db::result_cache::ResultCache;
use crate::db::Db;
use crate::features::managed_club::service::capture_fm_action_context;
use crate::features::memory_read::service::{self as bridge, DumpWaitConfig};
use crate::features::moneyball::comparison::ComparisonGroupsCache;
use crate::features::planner::commands::RecruitmentFilterDto;
use crate::features::player::boost_gate;
use crate::features::snapshot::service::active_save_id;

use super::fm_shortlist::{self, FmShortlistReport};
use super::signings::{
    self, IncumbentSource, LineupPlayer, LineupSlot, OtherLane, Outlook, Recommendation,
    ScoreBasis, ScoreMode, ScoredSignings, Signings, SigningsRequest,
};
use super::squad::{
    self, ExpiringContract, ExpiringContracts, Prospect, Prospects, YouthXiPlayer, YouthXiSlot,
};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineupPlayerDto {
    pub uid: i64,
    pub name: String,
    pub score: u8,
}

impl From<LineupPlayer> for LineupPlayerDto {
    fn from(value: LineupPlayer) -> Self {
        Self {
            uid: value.uid,
            name: value.name,
            score: value.score,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncumbentDto {
    pub uid: i64,
    pub name: String,
    pub score: u8,
    /// `planner` for the Planner's first-string player, `best_fit` for an allocated one.
    pub source: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineupSlotDto {
    pub lane_id: String,
    pub ip_position: String,
    pub ip_role_id: String,
    pub oop_position: String,
    pub oop_role_id: String,
    /// `attributes`, `moneyball_custom`, `moneyball_roles`, or `unavailable`.
    pub score_basis: &'static str,
    pub incumbent: Option<IncumbentDto>,
    pub cover: Option<LineupPlayerDto>,
    pub unscored_planner_player: Option<String>,
    pub best_signing: Option<RecommendationDto>,
    pub recruitment_filters: Vec<RecruitmentFilterDto>,
}

impl From<LineupSlot> for LineupSlotDto {
    fn from(value: LineupSlot) -> Self {
        Self {
            lane_id: value.lane.lane_id,
            ip_position: value.lane.ip_position,
            ip_role_id: value.lane.ip_role_id,
            oop_position: value.lane.oop_position,
            oop_role_id: value.lane.oop_role_id,
            score_basis: match value.score_basis {
                ScoreBasis::Attributes => "attributes",
                ScoreBasis::MoneyballCustom => "moneyball_custom",
                ScoreBasis::MoneyballRoles => "moneyball_roles",
                ScoreBasis::Unavailable => "unavailable",
            },
            incumbent: value.incumbent.map(|(player, source)| IncumbentDto {
                uid: player.uid,
                name: player.name,
                score: player.score,
                source: match source {
                    IncumbentSource::Planner => "planner",
                    IncumbentSource::BestFit => "best_fit",
                },
            }),
            cover: value.cover.map(Into::into),
            unscored_planner_player: value.unscored_planner_player,
            best_signing: value.best_signing.map(Into::into),
            recruitment_filters: value
                .lane
                .recruitment_filters
                .into_iter()
                .map(Into::into)
                .collect(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OtherLaneDto {
    pub lane_id: String,
    pub improvement: u8,
}

impl From<OtherLane> for OtherLaneDto {
    fn from(value: OtherLane) -> Self {
        Self {
            lane_id: value.lane_id,
            improvement: value.improvement,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlookDto {
    pub current: u8,
    pub potential: u8,
}

impl From<Outlook> for OutlookDto {
    fn from(value: Outlook) -> Self {
        Self {
            current: value.current,
            potential: value.potential,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecommendationDto {
    pub uid: i64,
    pub name: String,
    pub age: Option<i64>,
    pub club: Option<String>,
    pub club_uid: Option<i64>,
    pub market_value_gbp: Option<i64>,
    pub minutes: Option<i64>,
    /// The in-game date of kept statistics behind a Moneyball score.
    pub borrowed_stats_date: Option<String>,
    pub lane_id: String,
    /// The score after `age_penalty`, or a future signing's expected score.
    pub score: u8,
    pub improvement: u8,
    /// Points taken off for his age.
    pub age_penalty: u8,
    pub other_lanes: Vec<OtherLaneDto>,
    /// A future signing's scores now and at potential; `score` is then his expected score.
    pub outlook: Option<OutlookDto>,
}

impl From<Recommendation> for RecommendationDto {
    fn from(value: Recommendation) -> Self {
        Self {
            uid: value.uid,
            name: value.name,
            age: value.age,
            club: value.club,
            club_uid: value.club_uid,
            market_value_gbp: value.market_value_gbp,
            minutes: value.minutes,
            borrowed_stats_date: value.borrowed_stats_date,
            lane_id: value.lane_id,
            score: value.score,
            improvement: value.improvement,
            age_penalty: value.age_penalty,
            other_lanes: value.other_lanes.into_iter().map(Into::into).collect(),
            outlook: value.outlook.map(Into::into),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSigningsDto {
    pub tactic_is_default: bool,
    pub scores_available: bool,
    pub slots: Vec<LineupSlotDto>,
    /// Null for realistic signings, which are not counted unless the club has none.
    pub candidates: Option<usize>,
    pub total_recommendations: usize,
    pub recommendations: Vec<RecommendationDto>,
    /// Candidates held back from every slot they would improve, by its filters or too few
    /// minutes.
    pub filtered_out: usize,
    /// Of `filtered_out`, those under `minimum_minutes`.
    pub under_minimum_minutes: usize,
    /// The competitive minutes a candidate needs while season stats apply.
    pub minimum_minutes: i64,
    pub season_stats_available: bool,
    pub season_stats_applied: bool,
    /// The save's development age limit in a future read.
    pub future_max_age: Option<i64>,
}

impl From<Signings> for DashboardSigningsDto {
    fn from(value: Signings) -> Self {
        Self {
            tactic_is_default: value.tactic_is_default,
            scores_available: value.scores_available,
            slots: value.slots.into_iter().map(Into::into).collect(),
            candidates: value.candidates,
            total_recommendations: value.total_recommendations,
            recommendations: value.recommendations.into_iter().map(Into::into).collect(),
            filtered_out: value.filtered_out,
            under_minimum_minutes: value.under_minimum_minutes,
            minimum_minutes: signings::MIN_SEASON_MINUTES,
            season_stats_available: value.season_stats_available,
            season_stats_applied: value.season_stats_applied,
            future_max_age: value.future_max_age,
        }
    }
}

/// The active save's scored signings, kept as app state for the newest data generation: one
/// entry for each score mode, candidate source, season-stats, recruitment-scope, and Now or
/// Future choice last asked for. Every write advances the generation, so a tactic, Planner,
/// shortlist, or data change scores again.
#[derive(Clone)]
pub struct SigningsCache(ResultCache<Option<ScoredSignings>>);

impl Default for SigningsCache {
    fn default() -> Self {
        Self(ResultCache::new(4))
    }
}

/// The active save's starting XI and recommended signings in a score mode (`general` or
/// `moneyball`), or `null` without a current snapshot or a managed club. With `future`, in
/// General mode only, the signings are young candidates ranked by the score they are expected
/// to reach.
#[tauri::command]
#[allow(clippy::too_many_arguments)] // Tauri deserializes this flat request payload.
pub async fn get_dashboard_signings(
    mode: String,
    shortlist_id: Option<i64>,
    lane_id: Option<String>,
    season_stats: bool,
    recruitment_scope: bool,
    future: bool,
    db: State<'_, Db>,
    groups: State<'_, ComparisonGroupsCache>,
    cache: State<'_, SigningsCache>,
) -> Result<Option<DashboardSigningsDto>, String> {
    let db = db.inner().clone();
    let groups = groups.inner().clone();
    let cache = cache.inner().clone();
    blocking::run(move || {
        let request = signings_request(
            &mode,
            shortlist_id,
            lane_id.as_deref(),
            season_stats,
            recruitment_scope,
            future,
        )?;
        read_dashboard_signings(&db, &groups, &cache, request)
    })
    .await
}

fn read_dashboard_signings(
    db: &Db,
    groups: &ComparisonGroupsCache,
    cache: &SigningsCache,
    request: SigningsRequest<'_>,
) -> Result<Option<DashboardSigningsDto>, String> {
    signings::read_signings(db, groups, &cache.0, request).map(|signings| signings.map(Into::into))
}

fn signings_request<'a>(
    mode: &str,
    shortlist_id: Option<i64>,
    lane_id: Option<&'a str>,
    season_stats: bool,
    recruitment_scope: bool,
    future: bool,
) -> Result<SigningsRequest<'a>, String> {
    let mode = ScoreMode::parse(mode)?;
    if future && mode == ScoreMode::Moneyball {
        return Err("future signings are ranked on attribute scores, not Moneyball".to_string());
    }
    Ok(SigningsRequest {
        mode,
        shortlist_id,
        lane_id,
        // Moneyball mode applies season stats whatever the request says.
        season_stats: season_stats || mode == ScoreMode::Moneyball,
        recruitment_scope,
        future,
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FmShortlistDto {
    /// The list's name in FM.
    pub name: String,
    /// Players FM holds on the list.
    pub players: usize,
    /// Recommended signings that are not on it.
    pub left_out: usize,
}

impl From<FmShortlistReport> for FmShortlistDto {
    fn from(value: FmShortlistReport) -> Self {
        Self {
            name: value.name,
            players: value.players,
            left_out: value.left_out,
        }
    }
}

/// The bridge reads FM's answer about five times, each within a few seconds, and once more for
/// each name FM already has.
const SHORTLIST_WAIT: DumpWaitConfig = DumpWaitConfig {
    timeout: std::time::Duration::from_secs(120),
    poll_interval: std::time::Duration::from_millis(200),
};

/// Creates a player shortlist in FM holding every recommended signing of the request: the
/// whole ranking, not only the top of it that `get_dashboard_signings` returns.
#[tauri::command]
#[allow(clippy::too_many_arguments)] // Tauri deserializes this flat request payload.
pub async fn send_dashboard_signings_to_fm(
    mode: String,
    shortlist_id: Option<i64>,
    lane_id: Option<String>,
    season_stats: bool,
    recruitment_scope: bool,
    future: bool,
    db: State<'_, Db>,
    groups: State<'_, ComparisonGroupsCache>,
    cache: State<'_, SigningsCache>,
) -> Result<FmShortlistDto, String> {
    let db = db.inner().clone();
    let groups = groups.inner().clone();
    let cache = cache.inner().clone();
    blocking::run(move || {
        // The gate keeps Load Data and save switches out until FM has answered.
        let _guard = boost_gate::acquire_boost_gate()?;
        let request = signings_request(
            &mode,
            shortlist_id,
            lane_id.as_deref(),
            season_stats,
            recruitment_scope,
            future,
        )?;
        let scored = signings::scored_signings(&db, &groups, &cache.0, request)?;
        let recommended = (*scored)
            .as_ref()
            .ok_or("Use Load Data to read your club's squad first")?
            .recommended_uids(request.lane_id)?;
        let (context, name) = {
            let conn = db.read()?;
            let context = capture_fm_action_context(&conn, bridge::SHORTLIST_NEEDS_LOAD_DATA)?;
            let name = fm_shortlist::list_name(&conn, context.snapshot_id)?;
            (context, name)
        };
        fm_shortlist::send_to_fm(
            &context,
            &name,
            &recommended,
            |source, club, name, players| {
                bridge::request_player_shortlist_from_local_app_data(
                    source,
                    club,
                    name,
                    players,
                    SHORTLIST_WAIT,
                )
                .map_err(|error| error.to_string())
            },
        )
        .map(Into::into)
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpiringContractDto {
    pub uid: i64,
    pub name: String,
    pub age: Option<i64>,
    pub ca: i64,
    pub market_value_gbp: Option<i64>,
    pub weekly_wage_gbp: Option<i64>,
    pub expiry_date: String,
    pub days_remaining: Option<i64>,
    pub loaned_out: bool,
}

impl From<ExpiringContract> for ExpiringContractDto {
    fn from(value: ExpiringContract) -> Self {
        Self {
            uid: value.uid,
            name: value.name,
            age: value.age,
            ca: value.ca,
            market_value_gbp: value.market_value_gbp,
            weekly_wage_gbp: value.weekly_wage_gbp,
            expiry_date: value.expiry_date,
            days_remaining: value.days_remaining,
            loaned_out: value.loaned_out,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpiringContractsDto {
    pub window_months: Option<u32>,
    pub total: usize,
    pub players: Vec<ExpiringContractDto>,
}

impl From<ExpiringContracts> for ExpiringContractsDto {
    fn from(value: ExpiringContracts) -> Self {
        Self {
            window_months: value.window_months,
            total: value.total,
            players: value.players.into_iter().map(Into::into).collect(),
        }
    }
}

/// The managed club's contracts that end soonest, or `null` without a current snapshot or a
/// managed club.
#[tauri::command]
pub async fn get_dashboard_expiring_contracts(
    db: State<'_, Db>,
) -> Result<Option<ExpiringContractsDto>, String> {
    let db = db.inner().clone();
    blocking::run(move || {
        let conn = db.read()?;
        Ok(squad::get_expiring_contracts(&conn, active_save_id(&conn)?)?.map(Into::into))
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProspectDto {
    pub uid: i64,
    pub name: String,
    pub age: i64,
    pub lane_id: String,
    pub ip_position: String,
    pub ip_role_id: String,
    pub oop_position: String,
    pub oop_role_id: String,
    pub current_score: u8,
    pub potential_score: u8,
}

impl From<Prospect> for ProspectDto {
    fn from(value: Prospect) -> Self {
        Self {
            uid: value.uid,
            name: value.name,
            age: value.age,
            lane_id: value.lane.lane_id,
            ip_position: value.lane.ip_position,
            ip_role_id: value.lane.ip_role_id,
            oop_position: value.lane.oop_position,
            oop_role_id: value.lane.oop_role_id,
            current_score: value.current_score,
            potential_score: value.potential_score,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YouthXiPlayerDto {
    pub uid: i64,
    pub name: String,
    pub age: i64,
    pub current_score: u8,
    pub potential_score: u8,
}

impl From<YouthXiPlayer> for YouthXiPlayerDto {
    fn from(value: YouthXiPlayer) -> Self {
        Self {
            uid: value.uid,
            name: value.name,
            age: value.age,
            current_score: value.current_score,
            potential_score: value.potential_score,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YouthXiSlotDto {
    pub lane_id: String,
    pub ip_position: String,
    pub ip_role_id: String,
    pub oop_position: String,
    pub oop_role_id: String,
    pub player: Option<YouthXiPlayerDto>,
}

impl From<YouthXiSlot> for YouthXiSlotDto {
    fn from(value: YouthXiSlot) -> Self {
        Self {
            lane_id: value.lane.lane_id,
            ip_position: value.lane.ip_position,
            ip_role_id: value.lane.ip_role_id,
            oop_position: value.lane.oop_position,
            oop_role_id: value.lane.oop_role_id,
            player: value.player.map(Into::into),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardProspectsDto {
    pub players: Vec<ProspectDto>,
    pub youth_xi: Vec<YouthXiSlotDto>,
    /// The oldest age at which the save counts a player as developing.
    pub max_age: i64,
}

impl From<Prospects> for DashboardProspectsDto {
    fn from(value: Prospects) -> Self {
        Self {
            players: value.players.into_iter().map(Into::into).collect(),
            youth_xi: value.youth_xi.into_iter().map(Into::into).collect(),
            max_age: value.max_age,
        }
    }
}

/// The managed club's developing players with the highest potential in their development slots
/// and the XI its young players form, or `null` without a current snapshot or a managed club.
#[tauri::command]
pub async fn get_dashboard_prospects(
    db: State<'_, Db>,
) -> Result<Option<DashboardProspectsDto>, String> {
    let db = db.inner().clone();
    blocking::run(move || {
        let conn = db.read()?;
        Ok(squad::get_prospects(&conn, active_save_id(&conn)?)?.map(Into::into))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::managed_club::service::set_managed_club;

    #[test]
    fn signings_answer_on_a_reader_without_storing_planner_defaults() {
        let (_temp_dir, db) = crate::db::open_with_golden_snapshot();
        {
            let conn = db.0.lock().expect("lock writer");
            let save_id = active_save_id(&conn).expect("active save");
            set_managed_club(&conn, save_id, "Loan FC", Some(1000))
                .expect("configure managed club");
        }

        let signings = crate::db::read_while_writer_is_held(&db, |db| {
            read_dashboard_signings(
                db,
                &ComparisonGroupsCache::default(),
                &SigningsCache::default(),
                signings_request("general", None, None, true, true, false)?,
            )
        })
        .expect("signings on a reader")
        .expect("signings for a managed club");

        assert!(signings.tactic_is_default);
        assert_eq!(signings.slots.len(), 11);
        assert_eq!(
            signings_request("potential", None, None, true, true, false).map(|_| ()),
            Err("unknown dashboard score mode: potential".to_string())
        );
        assert_eq!(
            signings_request("moneyball", None, None, true, true, true).map(|_| ()),
            Err("future signings are ranked on attribute scores, not Moneyball".to_string())
        );
    }

    #[test]
    fn signings_are_scored_once_for_a_data_generation_and_answer_each_slot_from_it() {
        let (temp_dir, db) = crate::db::open_with_golden_snapshot();
        {
            let conn = db.0.lock().expect("lock writer");
            let save_id = active_save_id(&conn).expect("active save");
            set_managed_club(&conn, save_id, "Loan FC", Some(1000))
                .expect("configure managed club");
        }
        let groups = ComparisonGroupsCache::default();
        let cache = SigningsCache::default();
        let read = |lane_id: Option<&str>| {
            read_dashboard_signings(
                &db,
                &groups,
                &cache,
                signings_request("general", None, lane_id, false, true, false)?,
            )
        };
        let scored = read(None).expect("signings").expect("a managed club");

        // A change behind the app's writer leaves the data generation alone, so the next
        // request shows whether it scored again: without a managed club it would answer null.
        rusqlite::Connection::open(temp_dir.path().join(crate::db::APP_DB_FILE))
            .expect("open outside the app")
            .execute("DELETE FROM managed_club_settings", [])
            .expect("remove the managed club");
        let lane_id = scored.slots[0].lane_id.clone();
        let slot = read(Some(&lane_id))
            .expect("one slot's signings")
            .expect("answered from the scored signings");
        assert_eq!(slot.slots.len(), scored.slots.len());
        assert_eq!(
            read(Some("no-such-slot")).map(|_| ()),
            Err("unknown tactic lane: no-such-slot".to_string())
        );
        // Without the recruitment scope the candidates differ, so they are scored again.
        assert!(read_dashboard_signings(
            &db,
            &groups,
            &cache,
            signings_request("general", None, None, false, false, false).expect("request"),
        )
        .expect("scored without the scope")
        .is_none());
        // A future read ranks other candidates, so it is scored again too.
        assert!(read_dashboard_signings(
            &db,
            &groups,
            &cache,
            signings_request("general", None, None, false, true, true).expect("request"),
        )
        .expect("scored for the future")
        .is_none());

        db.0.lock()
            .expect("lock writer")
            .execute(
                "UPDATE saves SET moneyball_league_adjusted = NOT moneyball_league_adjusted",
                [],
            )
            .expect("write through the app");
        assert!(read(None).expect("scored again").is_none());
    }
}
