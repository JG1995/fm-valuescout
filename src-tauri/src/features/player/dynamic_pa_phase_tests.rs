//! The dynamic PA phase of Apply all boosts against a real database and a fake bridge.

use std::cell::{Cell, RefCell};

use rusqlite::{params, Connection};

use super::boost_batch::{
    execute_squad_current_ability_under_guard, execute_squad_dynamic_pa_under_guard,
    DynamicPaPhaseResult, DynamicPaRecipient,
};
use super::boost_gate::{self, BOOST_TEST_GATE};
use super::dynamic_pa::{self, DynamicPaUnavailable};
use super::service::{PlayerBoostError, PreparedBoostOperation, PreparedPlayerBoost};
use crate::db::{migrations, Db};
use crate::features::managed_club::service as managed_club_service;
use crate::features::memory_read::service::{PlayerBoostResult, OPERATION_BOOST_DYNAMIC_PA};
use crate::features::snapshot::ingest::ingest_dump_file;
use crate::features::snapshot::service as snapshot_service;

const GOLDEN_FIXTURE: &str = include_str!("../memory_read/fixtures/golden_dump_v12.json");
const DIVISION: &str = "Test League";
/// At or near PA, 19, 2,400 minutes, top-rated striker: base 2 × 2 = +4.
const GROWER: i64 = 77;
/// Ten points below PA: left to the ordinary CA boost.
const FAR_BELOW_PA: i64 = 78;
/// At PA but 25: no dynamic growth at his age.
const TOO_OLD: i64 = 79;

/// A managed club of three players beside 31 strikers elsewhere, all with scored statistics
/// in a fully measured league, and a linked save file.
fn phase_db() -> (tempfile::TempDir, Db) {
    let temp_dir = tempfile::tempdir().expect("temp dir");
    let mut conn = Connection::open(temp_dir.path().join("dynamic-pa-phase.db")).expect("open db");
    conn.pragma_update(None, "foreign_keys", true)
        .expect("enable foreign keys");
    migrations::apply(&conn).expect("apply migrations");

    let mut dump: serde_json::Value =
        serde_json::from_str(GOLDEN_FIXTURE).expect("parse golden fixture");
    let original = dump["players"][0].clone();
    let player = |uid: i64, age: i64, ca: i64, pa: i64, club: &str| {
        let mut player = original.clone();
        player["uid"] = uid.into();
        player["name"] = format!("Player {uid}").into();
        player["age"] = age.into();
        player["ca"] = ca.into();
        player["pa"] = pa.into();
        player["currentClub"] = club.into();
        let positions = player["positions"]
            .as_object_mut()
            .expect("golden positions object");
        for value in positions.values_mut() {
            *value = serde_json::Value::Null;
        }
        positions.insert("ST".to_string(), 20.into());
        player
    };
    let mut players = (1..=31)
        .map(|uid| player(uid, 27, 120, 130, "Elsewhere FC"))
        .collect::<Vec<_>>();
    players.extend([
        player(GROWER, 19, 148, 150, "Loan FC"),
        player(FAR_BELOW_PA, 20, 140, 150, "Loan FC"),
        player(TOO_OLD, 25, 150, 150, "Loan FC"),
    ]);
    dump["playerCount"] = players.len().into();
    dump["players"] = serde_json::Value::Array(players);
    let dump_path = temp_dir.path().join("players.json");
    std::fs::write(&dump_path, dump.to_string()).expect("write dump");
    let snapshot = ingest_dump_file(&mut conn, &dump_path).expect("ingest players");

    let save_id = snapshot_service::active_save_id(&conn).expect("active save");
    managed_club_service::set_managed_club(&conn, save_id, "Loan FC", Some(1000))
        .expect("configure managed club");
    conn.execute_batch(&format!(
        "UPDATE snapshots SET bridge_source_request_id = 'scan-1',
             game_date = '2027-03-01', moneyball_stats_game_date = '2027-03-01'
         WHERE id = {id};
         UPDATE saves SET linked_save_file_path = '/saves/Career.fm' WHERE id = {save_id};
         UPDATE players SET division = '{DIVISION}' WHERE snapshot_id = {id};
         INSERT INTO league_strengths (snapshot_id, division, club_strength, clubs)
         VALUES ({id}, '{DIVISION}', 70.0, 6);",
        id = snapshot.id
    ))
    .expect("link save, provenance, and league");
    let statistics = (1..=31).map(|uid| (uid, 6.0 + uid as f64 * 0.1)).chain([
        (GROWER, 9.5),
        (FAR_BELOW_PA, 9.5),
        (TOO_OLD, 9.5),
    ]);
    for (uid, rating) in statistics {
        conn.execute(
            "INSERT INTO player_moneyball_stats (
                 snapshot_id, player_uid, minutes, percentiles_json, average_rating
             ) VALUES (?1, ?2, 2400, '{}', ?3)",
            params![snapshot.id, uid, rating],
        )
        .expect("insert season statistic");
    }

    (temp_dir, Db::new(conn))
}

fn run_phase<F>(db: &Db, request_bridge_boost: F) -> DynamicPaPhaseResult
where
    F: FnMut(&PreparedPlayerBoost) -> Result<PlayerBoostResult, PlayerBoostError>,
{
    // The guard drops before any panic here, so one failure cannot poison the gate for the rest.
    let result = {
        let guard = boost_gate::acquire_boost_gate().expect("boost gate");
        execute_squad_dynamic_pa_under_guard(db, &guard, request_bridge_boost, |_| true)
    };
    result.expect("dynamic PA phase")
}

/// What FM reports after applying exactly the prepared paired write.
fn verified_result_for(prepared: &PreparedPlayerBoost) -> PlayerBoostResult {
    let PreparedBoostOperation::DynamicPa { target, .. } = prepared.operation else {
        panic!("a dynamic PA result needs a prepared dynamic PA boost");
    };
    PlayerBoostResult {
        operation: OPERATION_BOOST_DYNAMIC_PA.to_string(),
        outcome: "verified".to_string(),
        rollback: "not-needed".to_string(),
        previous_current_ability: Some(prepared.expected_current_ability as i32),
        current_ability: Some(target as i32),
        previous_potential_ability: Some(prepared.expected_potential_ability as i32),
        potential_ability: Some(target as i32),
        previous_ambition: None,
        ambition: None,
        previous_professionalism: None,
        professionalism: None,
        previous_determination: None,
        determination: None,
    }
}

fn abilities(db: &Db, uid: i64) -> (i64, i64) {
    let conn = db.0.lock().expect("db lock");
    conn.query_row(
        "SELECT ca, pa FROM players
         WHERE uid = ?1 AND snapshot_id = (SELECT id FROM snapshots WHERE is_current = 1)",
        [uid],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .expect("player abilities")
}

fn ledger(db: &Db) -> Vec<(i64, String, i64)> {
    let conn = db.0.lock().expect("db lock");
    let mut statement = conn
        .prepare(
            "SELECT player_uid, status, pa_increment FROM dynamic_pa_attempts
             ORDER BY created_at_utc, rowid",
        )
        .expect("prepare ledger");
    statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .expect("read ledger")
        .collect::<Result<_, _>>()
        .expect("ledger rows")
}

fn recovery_required(db: &Db) -> bool {
    let conn = db.0.lock().expect("db lock");
    conn.query_row(
        "SELECT boost_recovery_required FROM snapshots WHERE is_current = 1",
        [],
        |row| row.get::<_, i64>(0),
    )
    .expect("recovery flag")
        == 1
}

#[test]
fn a_verified_award_raises_both_abilities_and_reserves_its_growth() {
    let _serial = BOOST_TEST_GATE
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let (_temp_dir, db) = phase_db();
    let requests = Cell::new(0);

    let result = run_phase(&db, |prepared| {
        requests.set(requests.get() + 1);
        assert_eq!(i64::from(prepared.player_uid), GROWER);
        assert!(
            db.0.try_lock().is_ok(),
            "the database lock must not cover the bridge request"
        );
        assert_eq!(
            ledger(&db),
            [(GROWER, "unresolved".to_string(), 4)],
            "the intent must exist before the bridge is asked"
        );
        Ok(verified_result_for(prepared))
    });

    assert_eq!(requests.get(), 1);
    assert_eq!(
        (
            result.batch.updated,
            result.batch.skipped,
            result.batch.failed
        ),
        (1, 2, 0)
    );
    assert_eq!(result.unavailable, None);
    assert_eq!(
        result.recipients,
        [DynamicPaRecipient {
            player_uid: GROWER,
            name: format!("Player {GROWER}"),
            previous_potential_ability: 150,
            potential_ability: 154,
        }]
    );
    assert_eq!(abilities(&db, GROWER), (154, 154));
    assert_eq!(abilities(&db, FAR_BELOW_PA), (140, 150));
    assert_eq!(ledger(&db), [(GROWER, "verified".to_string(), 4)]);
    let projected_rows: i64 = {
        let conn = db.0.lock().expect("db lock");
        conn.query_row(
            "SELECT COUNT(*) FROM player_projected_attributes WHERE uid = ?1",
            [GROWER],
            |row| row.get(0),
        )
        .expect("projected attributes")
    };
    assert_eq!(projected_rows, 1);

    // The ordinary CA phase gives the recipient nothing more and the far-below player his boost.
    let boosted = RefCell::new(Vec::new());
    let ordinary = {
        let guard = boost_gate::acquire_boost_gate().expect("boost gate");
        execute_squad_current_ability_under_guard(
            &db,
            &guard,
            |prepared| {
                boosted.borrow_mut().push(i64::from(prepared.player_uid));
                Err(PlayerBoostError::LiveValue {
                    message: "player values changed in FM; Load Data again".to_string(),
                })
            },
            |_| true,
        )
    };
    ordinary.expect("ordinary CA phase");
    assert_eq!(boosted.into_inner(), [FAR_BELOW_PA]);
}

#[test]
fn repeated_runs_award_again_from_unchanged_statistics_until_the_lifetime_allowance() {
    let _serial = BOOST_TEST_GATE
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let (_temp_dir, db) = phase_db();

    let mut awarded = Vec::new();
    for _ in 0..5 {
        let result = run_phase(&db, |prepared| Ok(verified_result_for(prepared)));
        awarded.push(result.batch.updated);
    }

    assert_eq!(awarded, [1, 1, 1, 1, 0]);
    assert_eq!(abilities(&db, GROWER), (165, 165));
    let increments = ledger(&db)
        .into_iter()
        .map(|(_, _, increment)| increment)
        .collect::<Vec<_>>();
    assert_eq!(increments, [4, 4, 4, 3]);
}

#[test]
fn goals_assists_xg_personality_reputation_and_value_do_not_change_the_award() {
    let _serial = BOOST_TEST_GATE
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let (_temp_dir, db) = phase_db();
    db.0.lock()
        .expect("db lock")
        .execute_batch(&format!(
            "UPDATE player_moneyball_stats SET goals = 30, assists = 20, xg = 25.0
             WHERE player_uid = {GROWER};
             UPDATE players
             SET personality_json = '{{\"Ambition\": 20, \"Professionalism\": 20}}',
                 reputation_current = 9000, reputation_world = 9000,
                 market_value_gbp = 90000000
             WHERE uid = {GROWER};"
        ))
        .expect("change only the excluded fields");

    let mut increments = Vec::new();
    run_phase(&db, |prepared| {
        if let PreparedBoostOperation::DynamicPa { increment, .. } = prepared.operation {
            increments.push(increment);
        }
        Ok(verified_result_for(prepared))
    });

    assert_eq!(increments, [4]);
}

#[test]
fn load_data_keeps_the_lifetime_accounting_and_another_save_has_its_own() {
    let _serial = BOOST_TEST_GATE
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let (temp_dir, db) = phase_db();
    run_phase(&db, |_| {
        Err(PlayerBoostError::SnapshotSync {
            message: "FM may have changed. Load Data again".to_string(),
        })
    });

    let mut conn = db.0.lock().expect("db lock");
    let mut dump: serde_json::Value =
        serde_json::from_str(GOLDEN_FIXTURE).expect("parse golden fixture");
    dump["gameDate"] = "2027-04-01".into();
    let dump_path = temp_dir.path().join("later.json");
    std::fs::write(&dump_path, dump.to_string()).expect("write later dump");
    let later = ingest_dump_file(&mut conn, &dump_path).expect("Load Data again");
    let save_id = snapshot_service::active_save_id(&conn).expect("active save");
    let current: i64 = conn
        .query_row(
            "SELECT id FROM snapshots WHERE save_id = ?1 AND is_current = 1",
            [save_id],
            |row| row.get(0),
        )
        .expect("current snapshot");
    assert_eq!(current, later.id);
    assert_eq!(
        dynamic_pa::reserved_pa(&conn, save_id, GROWER).expect("reserved growth"),
        4,
        "an unresolved attempt stays reserved across Load Data"
    );

    conn.execute(
        "INSERT INTO saves (name, is_active) VALUES ('Another career', 0)",
        [],
    )
    .expect("create another save");
    let other_save = conn.last_insert_rowid();
    assert_eq!(
        dynamic_pa::reserved_pa(&conn, other_save, GROWER).expect("reserved growth"),
        0
    );
}

#[test]
fn a_proven_no_write_releases_the_intent_and_the_phase_continues() {
    let _serial = BOOST_TEST_GATE
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let (_temp_dir, db) = phase_db();

    let result = run_phase(&db, |_| {
        Err(PlayerBoostError::LiveValue {
            message: "player values changed in FM; Load Data again".to_string(),
        })
    });

    assert_eq!(
        (
            result.batch.updated,
            result.batch.skipped,
            result.batch.failed
        ),
        (0, 2, 1)
    );
    assert!(result.recipients.is_empty());
    assert!(!result.batch.recovery_required);
    assert!(ledger(&db).is_empty());
    assert_eq!(abilities(&db, GROWER), (148, 150));
    assert!(!recovery_required(&db));
}

#[test]
fn a_rejection_before_any_write_releases_the_intent_but_still_requires_load_data() {
    let _serial = BOOST_TEST_GATE
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let (_temp_dir, db) = phase_db();

    let result = run_phase(&db, |_| {
        Err(PlayerBoostError::Bridge {
            kind: "rejected".to_string(),
            message: "player was not found in the latest live scan; Load Data again".to_string(),
        })
    });

    assert!(result.batch.recovery_required);
    assert!(result.recipients.is_empty());
    assert!(ledger(&db).is_empty());
    assert_eq!(abilities(&db, GROWER), (148, 150));
    assert!(recovery_required(&db));
}

#[test]
fn an_uncertain_write_keeps_the_intent_and_requires_load_data() {
    let _serial = BOOST_TEST_GATE
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let (_temp_dir, db) = phase_db();

    let result = run_phase(&db, |_| {
        Err(PlayerBoostError::SnapshotSync {
            message: "FM may have changed. Load Data again".to_string(),
        })
    });

    assert!(result.batch.recovery_required);
    assert!(result.recipients.is_empty());
    assert_eq!(ledger(&db), [(GROWER, "unresolved".to_string(), 4)]);
    assert_eq!(abilities(&db, GROWER), (148, 150));
    assert!(recovery_required(&db));
}

#[test]
fn a_result_that_does_not_match_the_award_keeps_the_intent_unresolved() {
    let _serial = BOOST_TEST_GATE
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let (_temp_dir, db) = phase_db();

    let result = run_phase(&db, |prepared| {
        let mut result = verified_result_for(prepared);
        result.potential_ability = Some(160);
        Ok(result)
    });

    assert!(result.batch.recovery_required);
    assert!(result.recipients.is_empty());
    assert_eq!(ledger(&db), [(GROWER, "unresolved".to_string(), 4)]);
    assert_eq!(abilities(&db, GROWER), (148, 150));
}

#[test]
fn without_a_league_baseline_the_phase_skips_everyone_and_says_why() {
    let _serial = BOOST_TEST_GATE
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let (_temp_dir, db) = phase_db();
    db.0.lock()
        .expect("db lock")
        .execute("DELETE FROM league_strengths", [])
        .expect("remove the league baseline");

    let result = run_phase(&db, |_| panic!("no bridge request without a baseline"));

    assert_eq!(
        result.unavailable,
        Some(DynamicPaUnavailable::LeagueBaseline)
    );
    assert_eq!(
        (
            result.batch.updated,
            result.batch.skipped,
            result.batch.failed
        ),
        (0, 3, 0)
    );
    assert!(ledger(&db).is_empty());
}

#[test]
fn without_its_own_season_statistics_the_phase_skips_everyone() {
    let _serial = BOOST_TEST_GATE
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let (_temp_dir, db) = phase_db();
    db.0.lock()
        .expect("db lock")
        .execute("DELETE FROM player_moneyball_stats", [])
        .expect("drop the current snapshot's own statistics");

    let result = run_phase(&db, |_| panic!("no bridge request without own statistics"));

    assert_eq!(result.unavailable, Some(DynamicPaUnavailable::SeasonStats));
    assert_eq!(result.batch.skipped, 3);
}
