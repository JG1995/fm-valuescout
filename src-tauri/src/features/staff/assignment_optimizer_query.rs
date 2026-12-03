use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension};

use crate::features::managed_club::service::selected_club;
use crate::features::snapshot::service::capture_active_save_context;
use crate::features::staff::query::managed_club_staff_sql;
use crate::features::staff::scoring::{
    assert_read_models_complete, staff_role_column, SCORE_MODEL_VERSION, STAFF_METRICS_ALIAS,
};

use super::assignment_optimizer::{
    allocate_staff_assignments, current_job_classification, preferred_job_classification,
    recruit_teams, StaffAssignmentAllocation, StaffAssignmentCandidate,
    StaffAssignmentClassification, StaffAssignmentEvidence, StaffAssignmentJobSource,
    StaffAssignmentScoreSet, StaffAssignmentSlot, StaffAssignmentSurplus, Teams,
};
use super::assignment_targets::{
    read_nonzero_targets_without_initializing_teams, target_job_display_rank,
};

const MAX_STAFF_ASSIGNMENT_SLOTS: usize = 959;
const SCORE_ROLE_IDS: [&str; 21] = [
    "manager",
    "assistant_manager",
    "coach_attacking_technical",
    "coach_attacking_tactical",
    "coach_defending_technical",
    "coach_defending_tactical",
    "coach_possession_technical",
    "coach_possession_tactical",
    "coach_fitness",
    "coach_goalkeeping",
    "set_piece_coach",
    "head_performance_analyst",
    "performance_analyst",
    "head_of_youth_development",
    "director_of_football",
    "technical_director",
    "loan_manager",
    "recruitment_analyst",
    "scout",
    "physio",
    "sports_scientist",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum StaffAssignmentOptimizationState {
    StaleContext,
    NoCurrentSnapshot,
    NoManagedClub,
    NoShortlist,
    Ready,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct StaffAssignmentResultSlot {
    pub(super) scope_display_name: String,
    pub(super) slot: StaffAssignmentSlot,
}

/// One person the save has skipped, named from the current snapshot when it has them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct StaffAssignmentSkip {
    pub(super) uid: i64,
    pub(super) name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct StaffAssignmentOptimization {
    pub(super) state: StaffAssignmentOptimizationState,
    pub(super) save_id: i64,
    pub(super) save_context_token: String,
    pub(super) snapshot_id: Option<i64>,
    pub(super) snapshot_context_token: Option<String>,
    pub(super) joined_candidate_count: i64,
    pub(super) configured_slot_count: i64,
    pub(super) unsupported_preferred_job_count: i64,
    pub(super) slots: Vec<StaffAssignmentResultSlot>,
    pub(super) evidence: Vec<StaffAssignmentEvidence>,
    pub(super) skipped: Vec<StaffAssignmentSkip>,
    pub(super) surplus: Vec<StaffAssignmentSurplus>,
    /// Each enabled Planner team's display name by scope, for naming a person's current team.
    pub(super) team_names: std::collections::BTreeMap<String, String>,
}

pub(super) fn optimize_staff_assignments(
    conn: &Connection,
    expected_save_context_token: &str,
    expected_snapshot_context_token: &str,
) -> Result<StaffAssignmentOptimization, String> {
    let Some((save_id, save_context_token)) = conn
        .query_row(
            "SELECT id, context_token FROM saves WHERE is_active = 1 LIMIT 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?
    else {
        return Err("No active save is available".to_string());
    };
    if save_context_token != expected_save_context_token {
        return Ok(result(
            StaffAssignmentOptimizationState::StaleContext,
            save_id,
            save_context_token,
            None,
            None,
        ));
    }

    let snapshot: Option<(i64, String)> = conn
        .query_row(
            "SELECT id, context_token FROM snapshots
             WHERE save_id = ?1 AND is_current = 1 LIMIT 1",
            [save_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some((snapshot_id, snapshot_context_token)) = snapshot else {
        return Ok(result(
            StaffAssignmentOptimizationState::NoCurrentSnapshot,
            save_id,
            save_context_token,
            None,
            None,
        ));
    };
    if snapshot_context_token != expected_snapshot_context_token {
        return Ok(result(
            StaffAssignmentOptimizationState::StaleContext,
            save_id,
            save_context_token,
            Some(snapshot_id),
            Some(snapshot_context_token),
        ));
    }

    if selected_club(conn, save_id)?.is_none() {
        return Ok(result(
            StaffAssignmentOptimizationState::NoManagedClub,
            save_id,
            save_context_token,
            Some(snapshot_id),
            Some(snapshot_context_token),
        ));
    }
    let has_shortlist: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM staff_shortlist_entries WHERE save_id = ?1)",
            [save_id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    if !has_shortlist {
        return Ok(result(
            StaffAssignmentOptimizationState::NoShortlist,
            save_id,
            save_context_token,
            Some(snapshot_id),
            Some(snapshot_context_token),
        ));
    }

    let targets = read_nonzero_targets_without_initializing_teams(conn, save_id)?;
    let scope_display_names = load_scope_display_names(conn, save_id)?;
    let configured_slot_count = targets.iter().map(|target| target.slot_count).sum::<i64>();
    let configured_slot_count_usize = usize::try_from(configured_slot_count)
        .map_err(|_| "Staff assignment targets exceed the supported slot limit".to_string())?;
    if configured_slot_count_usize > MAX_STAFF_ASSIGNMENT_SLOTS {
        return Err("Staff assignment targets exceed the supported slot limit".to_string());
    }
    let candidates = load_candidates(conn, save_id, snapshot_id)?;
    let unsupported_preferred_job_count = i64::try_from(
        candidates
            .iter()
            .filter(|candidate| candidate.job.is_none())
            .count(),
    )
    .map_err(|_| "Staff shortlist candidate count is too large".to_string())?;
    let joined_candidate_count = i64::try_from(candidates.len())
        .map_err(|_| "Staff shortlist candidate count is too large".to_string())?;
    let StaffAssignmentAllocation {
        slots,
        evidence,
        surplus,
    } = allocate_staff_assignments(&targets, &candidates);
    if slots.len() > MAX_STAFF_ASSIGNMENT_SLOTS {
        return Err("Staff assignment result exceeds the supported slot limit".to_string());
    }

    let senior_enabled = scope_display_names.contains_key("senior");
    let mut slots = slots
        .into_iter()
        .map(|slot| {
            let scope = match &slot {
                StaffAssignmentSlot::Recommendation(recommendation) => &recommendation.scope,
                StaffAssignmentSlot::Vacancy(vacancy) => &vacancy.scope,
            };
            let scope_display_name = if scope == "club" {
                "Club".to_string()
            } else {
                scope_display_names.get(scope).cloned().ok_or_else(|| {
                    "Staff assignment targets reference an unavailable Planner team".to_string()
                })?
            };
            Ok(StaffAssignmentResultSlot {
                scope_display_name,
                slot,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    slots.sort_by_key(|result_slot| {
        let (scope, job_id, slot_number) = match &result_slot.slot {
            StaffAssignmentSlot::Recommendation(recommendation) => (
                recommendation.scope.as_str(),
                recommendation.job_id.as_str(),
                recommendation.slot_number,
            ),
            StaffAssignmentSlot::Vacancy(vacancy) => (
                vacancy.scope.as_str(),
                vacancy.job_id.as_str(),
                vacancy.slot_number,
            ),
        };
        let scope_rank = match scope {
            "senior" => 0,
            "reserves" => 1,
            "youth" => 2,
            "club" if senior_enabled => 0,
            "club" => 3,
            _ => usize::MAX,
        };
        (scope_rank, target_job_display_rank(job_id), slot_number)
    });

    Ok(StaffAssignmentOptimization {
        state: StaffAssignmentOptimizationState::Ready,
        save_id,
        save_context_token,
        snapshot_id: Some(snapshot_id),
        snapshot_context_token: Some(snapshot_context_token),
        joined_candidate_count,
        configured_slot_count,
        unsupported_preferred_job_count,
        slots,
        evidence,
        skipped: load_skips(conn, save_id, snapshot_id)?,
        surplus,
        team_names: scope_display_names.into_iter().collect(),
    })
}

/// Skips one person in the active save's staff assignments, or restores them.
pub(super) fn set_staff_assignment_skip(
    conn: &Connection,
    expected_save_context_token: &str,
    uid: i64,
    skipped: bool,
) -> Result<(), String> {
    let context = capture_active_save_context(conn)?;
    if context.context_token != expected_save_context_token {
        return Err("Save changed or no longer exists".to_string());
    }
    if uid <= 0 {
        return Err("Staff UID must be positive".to_string());
    }
    let sql = if skipped {
        "INSERT OR IGNORE INTO staff_assignment_skips (save_id, staff_uid) VALUES (?1, ?2)"
    } else {
        "DELETE FROM staff_assignment_skips WHERE save_id = ?1 AND staff_uid = ?2"
    };
    conn.execute(sql, params![context.id, uid])
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn load_skips(
    conn: &Connection,
    save_id: i64,
    snapshot_id: i64,
) -> Result<Vec<StaffAssignmentSkip>, String> {
    conn.prepare(
        "SELECT skipped.staff_uid, staff.name
         FROM staff_assignment_skips skipped
         LEFT JOIN staff ON staff.snapshot_id = ?2 AND staff.uid = skipped.staff_uid
         WHERE skipped.save_id = ?1
         ORDER BY staff.name IS NULL, staff.name COLLATE NOCASE, skipped.staff_uid",
    )
    .map_err(|error| error.to_string())?
    .query_map([save_id, snapshot_id], |row| {
        Ok(StaffAssignmentSkip {
            uid: row.get(0)?,
            name: row.get(1)?,
        })
    })
    .map_err(|error| error.to_string())?
    .collect::<Result<Vec<_>, _>>()
    .map_err(|error| error.to_string())
}

fn result(
    state: StaffAssignmentOptimizationState,
    save_id: i64,
    save_context_token: String,
    snapshot_id: Option<i64>,
    snapshot_context_token: Option<String>,
) -> StaffAssignmentOptimization {
    StaffAssignmentOptimization {
        state,
        save_id,
        save_context_token,
        snapshot_id,
        snapshot_context_token,
        joined_candidate_count: 0,
        configured_slot_count: 0,
        unsupported_preferred_job_count: 0,
        slots: Vec::new(),
        evidence: Vec::new(),
        skipped: Vec::new(),
        surplus: Vec::new(),
        team_names: std::collections::BTreeMap::new(),
    }
}

fn load_scope_display_names(
    conn: &Connection,
    save_id: i64,
) -> Result<HashMap<String, String>, String> {
    conn.prepare("SELECT team, display_name FROM planner_teams WHERE save_id = ?1")
        .map_err(|error| error.to_string())?
        .query_map([save_id], |row| Ok((row.get(0)?, row.get(1)?)))
        .map_err(|error| error.to_string())?
        .collect::<Result<HashMap<_, _>, _>>()
        .map_err(|error| error.to_string())
}

pub(super) fn load_candidates(
    conn: &Connection,
    save_id: i64,
    snapshot_id: i64,
) -> Result<Vec<StaffAssignmentCandidate>, String> {
    // Every candidate read requires the compact staff snapshot to be complete
    // with the checked-in model version; a missing or wrong-version row must
    // fail the read rather than returning partial nulls.
    assert_read_models_complete(conn, snapshot_id)?;
    let metric_columns = SCORE_ROLE_IDS
        .iter()
        .map(|role_id| {
            let column = staff_role_column(role_id)?;
            Ok(format!("{STAFF_METRICS_ALIAS}.{column}"))
        })
        .collect::<Result<Vec<_>, String>>()?
        .join(", ");
    // A team has its own staff shortlist when anyone the save lists is on it, whether or not
    // the current snapshot holds them.
    let with_shortlist = conn
        .query_row(
            "SELECT COALESCE(MAX(on_senior_shortlist), 0), COALESCE(MAX(on_reserves_shortlist), 0),
                    COALESCE(MAX(on_youth_shortlist), 0)
             FROM staff_shortlist_entries WHERE save_id = ?1",
            [save_id],
            |row| {
                Ok(Teams {
                    senior: row.get(0)?,
                    reserves: row.get(1)?,
                    youth: row.get(2)?,
                })
            },
        )
        .map_err(|error| error.to_string())?;
    // The pool is the save's shortlist plus the managed club's own staff, without the human
    // manager and anyone the save has skipped. Shortlisted people join by their Preferred Job;
    // club staff off the shortlist join by the job they hold now.
    let at_managed_club = managed_club_staff_sql("?2", "?1");
    let sql = format!(
        "SELECT staff.uid, staff.name, staff.club, {at_managed_club}, shortlist.preferred_job,
                staff.job_id,
                json_extract(staff.staff_attributes_json, '$.WorkingWithYoungsters'),
                staff.team_level,
                COALESCE(shortlist.on_senior_shortlist, 0),
                COALESCE(shortlist.on_reserves_shortlist, 0),
                COALESCE(shortlist.on_youth_shortlist, 0),
                {metric_columns}
         FROM staff
         LEFT JOIN staff_shortlist_entries shortlist
             ON shortlist.save_id = ?1 AND shortlist.staff_uid = staff.uid
         LEFT JOIN staff_role_metrics {STAFF_METRICS_ALIAS}
             ON {STAFF_METRICS_ALIAS}.snapshot_id = staff.snapshot_id
            AND {STAFF_METRICS_ALIAS}.uid = staff.uid
            AND {STAFF_METRICS_ALIAS}.score_model_version = {SCORE_MODEL_VERSION}
         WHERE staff.snapshot_id = ?2
           AND (shortlist.staff_uid IS NOT NULL OR {at_managed_club})
           AND staff.uid IS NOT (SELECT manager_uid FROM snapshots WHERE id = ?2)
           AND NOT EXISTS (
               SELECT 1 FROM staff_assignment_skips skipped
               WHERE skipped.save_id = ?1 AND skipped.staff_uid = staff.uid
           )
         ORDER BY staff.uid ASC"
    );
    let mut statement = conn.prepare(&sql).map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![save_id, snapshot_id], |row| {
            let uid: i64 = row.get(0)?;
            let name: Option<String> = row.get(1)?;
            let club: Option<String> = row.get(2)?;
            let at_managed_club: bool = row.get(3)?;
            let preferred_job: Option<String> = row.get(4)?;
            let job_id: Option<i64> = row.get(5)?;
            let working_with_youngsters: Option<i64> = row.get(6)?;
            let team_level: Option<String> = row.get(7)?;
            let listed_by = Teams {
                senior: row.get(8)?,
                reserves: row.get(9)?,
                youth: row.get(10)?,
            };
            let scores: Vec<Option<i64>> = (0..SCORE_ROLE_IDS.len())
                .map(|index| row.get::<_, Option<i64>>(11 + index))
                .collect::<Result<Vec<_>, _>>()?;
            Ok((
                uid,
                name,
                club,
                at_managed_club,
                preferred_job,
                job_id,
                working_with_youngsters,
                team_level,
                listed_by,
                scores,
            ))
        })
        .map_err(|error| error.to_string())?;
    let mut candidates = Vec::new();
    for row in rows {
        let (
            uid,
            name,
            club,
            at_managed_club,
            preferred_job,
            job_id,
            working_with_youngsters,
            team_level,
            listed_by,
            scores,
        ) = row.map_err(|error| error.to_string())?;
        let (preferred_job, job_source, job) = match preferred_job {
            Some(preferred_job) => {
                let job = preferred_job_classification(&preferred_job);
                (preferred_job, StaffAssignmentJobSource::PreferredJob, job)
            }
            None => match job_id.and_then(current_job_classification) {
                Some((current_job, job)) => (
                    current_job.to_string(),
                    StaffAssignmentJobSource::CurrentJob,
                    Some(job),
                ),
                None => continue,
            },
        };
        let mut score_set = StaffAssignmentScoreSet::default();
        for (role_id, score) in SCORE_ROLE_IDS.iter().zip(scores) {
            set_score(
                &mut score_set,
                role_id,
                score.and_then(|value| u8::try_from(value).ok()),
            );
        }
        candidates.push(StaffAssignmentCandidate {
            uid,
            name,
            preferred_job,
            job_source,
            job,
            classification: if at_managed_club {
                StaffAssignmentClassification::CurrentStaff
            } else {
                StaffAssignmentClassification::Recruitment
            },
            club,
            current_job_id: job_id,
            // FM's team levels are the Planner's teams.
            current_team: match team_level.as_deref() {
                Some("senior") => Some("senior"),
                Some("reserve") => Some("reserves"),
                Some("youth") => Some("youth"),
                _ => None,
            },
            working_with_youngsters: working_with_youngsters
                .and_then(|value| u8::try_from(value).ok())
                .filter(|value| (1..=20).contains(value)),
            scores: score_set,
            teams: if at_managed_club {
                Teams::ALL
            } else {
                recruit_teams(listed_by, with_shortlist)
            },
        });
    }
    Ok(candidates)
}

fn set_score(scores: &mut StaffAssignmentScoreSet, role_id: &str, score: Option<u8>) {
    match role_id {
        "manager" => scores.manager = score,
        "assistant_manager" => scores.assistant_manager = score,
        "coach_attacking_technical" => scores.coach_attacking_technical = score,
        "coach_attacking_tactical" => scores.coach_attacking_tactical = score,
        "coach_defending_technical" => scores.coach_defending_technical = score,
        "coach_defending_tactical" => scores.coach_defending_tactical = score,
        "coach_possession_technical" => scores.coach_possession_technical = score,
        "coach_possession_tactical" => scores.coach_possession_tactical = score,
        "coach_fitness" => scores.coach_fitness = score,
        "coach_goalkeeping" => scores.coach_goalkeeping = score,
        "set_piece_coach" => scores.set_piece_coach = score,
        "head_performance_analyst" => scores.head_performance_analyst = score,
        "performance_analyst" => scores.performance_analyst = score,
        "head_of_youth_development" => scores.head_of_youth_development = score,
        "director_of_football" => scores.director_of_football = score,
        "technical_director" => scores.technical_director = score,
        "loan_manager" => scores.loan_manager = score,
        "recruitment_analyst" => scores.recruitment_analyst = score,
        "scout" => scores.scout = score,
        "physio" => scores.physio = score,
        "sports_scientist" => scores.sports_scientist = score,
        _ => {}
    }
}
