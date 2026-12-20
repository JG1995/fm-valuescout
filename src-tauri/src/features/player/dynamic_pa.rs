//! Dynamic PA: the performance-based PA growth Apply all boosts gives a young managed-club
//! player at or within `MAX_GAP` points of his potential. Rust derives each award from the
//! current snapshot's own season statistics, ranked by `moneyball::comparison` and adjusted by
//! `moneyball::league_strength`; this module holds the award rule, the evidence it reads, and
//! the save-scoped ledger that caps a player's lifetime growth.

use rusqlite::{params, Connection};

use crate::features::moneyball::comparison::ComparisonGroups;
use crate::features::moneyball::league_strength::{self, LeagueAdjustment};

/// The base growth for this season's competitive minutes: `(fewest minutes, base)`, ascending.
/// Fewer minutes than the first entry support no award.
pub(crate) const MINUTES_BASES: [(i64, i64); 3] = [(900, 1), (1_800, 2), (2_700, 3)];
/// The rating multiplier, in halves, for the league-adjusted average-rating percentile:
/// `(lowest percentile, multiplier halves)`, ascending. Halves keep `ceil` exact.
pub(crate) const RATING_MULTIPLIER_HALVES: [(u8, i64); 4] = [(0, 0), (50, 2), (75, 3), (90, 4)];
/// The largest award at an age: `(oldest age, cap)`, ascending. Older players get none.
pub(crate) const AGE_CAPS: [(i64, i64); 3] = [(20, 6), (22, 4), (23, 2)];
/// The most PA dynamic growth adds to one player in one in-app save.
pub(crate) const LIFETIME_ALLOWANCE: i64 = 15;
/// The largest CA-to-PA gap that still allows growth.
pub(crate) const MAX_GAP: i64 = 2;
/// The fewest peers a position family needs for its rating ranking to count.
pub(crate) const MIN_FAMILY_PEERS: usize = 30;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct DynamicPaInput {
    pub(crate) age: Option<i64>,
    pub(crate) previous_ca: i64,
    pub(crate) previous_pa: i64,
    pub(crate) minutes: i64,
    pub(crate) raw_rating_percentile: Option<u8>,
    pub(crate) league_shift: i16,
    pub(crate) reserved_pa: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct DynamicPaAward {
    pub(crate) raw_rating_percentile: u8,
    pub(crate) adjusted_rating_percentile: u8,
    pub(crate) pa_increment: i64,
    /// The new PA, which is also the new CA.
    pub(crate) target: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct InvalidAbilities;

/// The award for one player, or none when he is ineligible. Position only chose the family his
/// `raw_rating_percentile` ranks in, so equal percentiles give every position the same award.
pub(crate) fn calculate(input: DynamicPaInput) -> Result<Option<DynamicPaAward>, InvalidAbilities> {
    if !(1..=200).contains(&input.previous_ca)
        || !(1..=200).contains(&input.previous_pa)
        || input.previous_ca > input.previous_pa
    {
        return Err(InvalidAbilities);
    }
    if input.previous_pa - input.previous_ca > MAX_GAP || input.previous_pa >= 200 {
        return Ok(None);
    }
    let Some(minutes_base) = band(&MINUTES_BASES, input.minutes) else {
        return Ok(None);
    };
    let Some(raw_rating_percentile) = input.raw_rating_percentile else {
        return Ok(None);
    };

    let adjusted_rating_percentile =
        league_strength::shifted(raw_rating_percentile, input.league_shift);
    let multiplier_halves =
        band(&RATING_MULTIPLIER_HALVES, adjusted_rating_percentile).unwrap_or_default();
    let performance_growth = (minutes_base * multiplier_halves + 1) / 2;
    let lifetime_headroom = (LIFETIME_ALLOWANCE - input.reserved_pa.max(0)).max(0);
    let pa_increment = performance_growth
        .min(age_cap(input.age))
        .min(lifetime_headroom)
        .min(200 - input.previous_pa);
    if pa_increment <= 0 {
        return Ok(None);
    }

    Ok(Some(DynamicPaAward {
        raw_rating_percentile,
        adjusted_rating_percentile,
        pa_increment,
        target: input.previous_pa + pa_increment,
    }))
}

/// The value of the last band whose lower bound `value` reaches.
fn band<K: PartialOrd + Copy>(bands: &[(K, i64)], value: K) -> Option<i64> {
    bands
        .iter()
        .rev()
        .find(|(lowest, _)| value >= *lowest)
        .map(|(_, result)| *result)
}

fn age_cap(age: Option<i64>) -> i64 {
    let Some(age) = age.filter(|age| *age >= 0) else {
        return 0;
    };
    AGE_CAPS
        .iter()
        .find(|(oldest, _)| age <= *oldest)
        .map_or(0, |(_, cap)| *cap)
}

/// Why a whole dynamic phase cannot award growth.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DynamicPaUnavailable {
    /// No linked save, or the current snapshot has no scored season statistics of its own.
    SeasonStats,
    /// No fully measured league to judge the player's league against.
    LeagueBaseline,
    /// The statistics or league strengths could not be read.
    EvidenceUnreadable,
}

/// What a dynamic phase reads once, before it prepares any player.
pub(crate) struct DynamicPaEvidence {
    groups: ComparisonGroups,
    league: LeagueAdjustment,
    pub(crate) snapshot_game_date: Option<String>,
    pub(crate) statistics_as_of_date: Option<String>,
}

/// Reads the comparison groups and league strengths of the current snapshot's own statistics.
/// Statistics borrowed from a kept snapshot never count.
pub(crate) fn load_evidence(
    conn: &Connection,
    save_id: i64,
    snapshot_id: i64,
) -> Result<DynamicPaEvidence, DynamicPaUnavailable> {
    read_evidence(conn, save_id, snapshot_id).unwrap_or_else(|error| {
        log::warn!("dynamic PA evidence could not be read: {error}");
        Err(DynamicPaUnavailable::EvidenceUnreadable)
    })
}

fn read_evidence(
    conn: &Connection,
    save_id: i64,
    snapshot_id: i64,
) -> Result<Result<DynamicPaEvidence, DynamicPaUnavailable>, String> {
    let (linked, scored, snapshot_game_date, statistics_as_of_date): (
        bool,
        bool,
        Option<String>,
        Option<String>,
    ) = conn
        .query_row(
            "SELECT saves.linked_save_file_path IS NOT NULL,
                    EXISTS (
                        SELECT 1 FROM player_moneyball_stats
                        WHERE snapshot_id = snapshots.id AND percentiles_json IS NOT NULL
                    ),
                    snapshots.game_date,
                    snapshots.moneyball_stats_game_date
             FROM snapshots
             INNER JOIN saves ON saves.id = snapshots.save_id
             WHERE snapshots.id = ?1 AND snapshots.save_id = ?2",
            params![snapshot_id, save_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .map_err(|error| error.to_string())?;
    if !linked || !scored {
        return Ok(Err(DynamicPaUnavailable::SeasonStats));
    }
    let league = LeagueAdjustment::load_required(conn, snapshot_id)?;
    if !league.has_baseline() {
        return Ok(Err(DynamicPaUnavailable::LeagueBaseline));
    }
    Ok(Ok(DynamicPaEvidence {
        groups: ComparisonGroups::load(conn, snapshot_id)?,
        league,
        snapshot_game_date,
        statistics_as_of_date,
    }))
}

/// One player's season facts, from the current snapshot's own scored statistics row.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PlayerEvidence {
    pub(crate) name: String,
    pub(crate) minutes: i64,
    pub(crate) raw_rating_percentile: Option<u8>,
    pub(crate) league_shift: i16,
    pub(crate) reserved_pa: i64,
}

pub(crate) fn player_evidence(
    conn: &Connection,
    evidence: &DynamicPaEvidence,
    save_id: i64,
    snapshot_id: i64,
    player_uid: i64,
) -> Result<PlayerEvidence, String> {
    let (name, division, minutes, average_rating): (
        String,
        Option<String>,
        Option<i64>,
        Option<f64>,
    ) = conn
        .query_row(
            "SELECT players.name, players.division, stats.minutes, stats.average_rating
             FROM players
             LEFT JOIN player_moneyball_stats stats
                ON stats.snapshot_id = players.snapshot_id
               AND stats.player_uid = players.uid
               AND stats.percentiles_json IS NOT NULL
             WHERE players.snapshot_id = ?1 AND players.uid = ?2",
            params![snapshot_id, player_uid],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .map_err(|error| error.to_string())?;
    Ok(PlayerEvidence {
        name,
        minutes: minutes.unwrap_or(0),
        raw_rating_percentile: family_rating_percentile(
            &evidence.groups,
            player_uid,
            average_rating,
        ),
        league_shift: evidence.league.shift(division.as_deref()),
        reserved_pa: reserved_pa(conn, save_id, player_uid)?,
    })
}

/// The player's average-rating percentile in the family of his best position. A family needs
/// `MIN_FAMILY_PEERS` peers and a varied ranking; neither a missing nor a uniform percentile
/// counts.
fn family_rating_percentile(
    groups: &ComparisonGroups,
    player_uid: i64,
    average_rating: Option<f64>,
) -> Option<u8> {
    let rankings = groups.family(groups.own_family(player_uid)?);
    (rankings.peers() >= MIN_FAMILY_PEERS)
        .then(|| rankings.varied_percentile_of("average_rating", average_rating))
        .flatten()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct NewDynamicAttempt {
    pub(crate) save_id: i64,
    pub(crate) player_uid: i64,
    pub(crate) player_name: String,
    pub(crate) pa_increment: i64,
    pub(crate) previous_ca: i64,
    pub(crate) previous_pa: i64,
    pub(crate) target_ca: i64,
    pub(crate) target_pa: i64,
    pub(crate) age: i64,
    pub(crate) minutes: i64,
    pub(crate) raw_rating_percentile: u8,
    pub(crate) adjusted_rating_percentile: u8,
    pub(crate) league_shift: i16,
    pub(crate) snapshot_game_date: Option<String>,
    pub(crate) statistics_as_of_date: Option<String>,
    pub(crate) source_snapshot_id: i64,
    pub(crate) source_snapshot_context_token: String,
    pub(crate) source_request_id: String,
}

/// Persists the conservative reservation before any bridge request can write to FM.
pub(crate) fn persist_unresolved_intent(
    conn: &Connection,
    attempt: &NewDynamicAttempt,
) -> Result<String, String> {
    conn.query_row(
        "INSERT INTO dynamic_pa_attempts (
             attempt_id, save_id, player_uid, player_name, status, pa_increment,
             previous_ca, previous_pa, target_ca, target_pa, age, minutes,
             raw_rating_percentile, adjusted_rating_percentile, league_shift,
             snapshot_game_date, statistics_as_of_date, source_snapshot_id,
             source_snapshot_context_token, source_request_id
         ) VALUES (
             lower(hex(randomblob(16))), ?1, ?2, ?3, 'unresolved', ?4,
             ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18
         )
         RETURNING attempt_id",
        params![
            attempt.save_id,
            attempt.player_uid,
            attempt.player_name,
            attempt.pa_increment,
            attempt.previous_ca,
            attempt.previous_pa,
            attempt.target_ca,
            attempt.target_pa,
            attempt.age,
            attempt.minutes,
            i64::from(attempt.raw_rating_percentile),
            i64::from(attempt.adjusted_rating_percentile),
            i64::from(attempt.league_shift),
            attempt.snapshot_game_date,
            attempt.statistics_as_of_date,
            attempt.source_snapshot_id,
            attempt.source_snapshot_context_token,
            attempt.source_request_id,
        ],
        |row| row.get(0),
    )
    .map_err(|error| error.to_string())
}

/// Verified and unresolved attempts both reserve growth. Proven no-write intents are deleted.
pub(crate) fn reserved_pa(conn: &Connection, save_id: i64, player_uid: i64) -> Result<i64, String> {
    conn.query_row(
        "SELECT COALESCE(SUM(pa_increment), 0)
         FROM dynamic_pa_attempts
         WHERE save_id = ?1 AND player_uid = ?2",
        params![save_id, player_uid],
        |row| row.get(0),
    )
    .map_err(|error| error.to_string())
}

pub(crate) fn remove_unresolved_intent(
    conn: &Connection,
    save_id: i64,
    player_uid: i64,
    attempt_id: &str,
) -> Result<(), String> {
    let changed = conn
        .execute(
            "DELETE FROM dynamic_pa_attempts
             WHERE save_id = ?1 AND player_uid = ?2 AND attempt_id = ?3
               AND status = 'unresolved'",
            params![save_id, player_uid, attempt_id],
        )
        .map_err(|error| error.to_string())?;
    if changed == 1 {
        Ok(())
    } else {
        Err("the unresolved dynamic PA attempt no longer matches this player".to_string())
    }
}

pub(crate) fn mark_intent_verified(
    conn: &Connection,
    save_id: i64,
    player_uid: i64,
    attempt_id: &str,
) -> Result<(), String> {
    let changed = conn
        .execute(
            "UPDATE dynamic_pa_attempts
             SET status = 'verified',
                 updated_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE save_id = ?1 AND player_uid = ?2 AND attempt_id = ?3
               AND status = 'unresolved'",
            params![save_id, player_uid, attempt_id],
        )
        .map_err(|error| error.to_string())?;
    if changed == 1 {
        Ok(())
    } else {
        Err("the unresolved dynamic PA attempt no longer matches this player".to_string())
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use rusqlite::{Connection, OptionalExtension};

    use super::*;
    use crate::db::migrations;
    use crate::features::snapshot::ingest::ingest_dump_file;

    fn input(
        age: Option<i64>,
        previous_ca: i64,
        previous_pa: i64,
        minutes: i64,
        raw_rating_percentile: Option<u8>,
    ) -> DynamicPaInput {
        DynamicPaInput {
            age,
            previous_ca,
            previous_pa,
            minutes,
            raw_rating_percentile,
            league_shift: 0,
            reserved_pa: 0,
        }
    }

    fn increment(input: DynamicPaInput) -> Option<i64> {
        calculate(input)
            .expect("valid abilities")
            .map(|award| award.pa_increment)
    }

    #[test]
    fn worked_examples_produce_the_specified_targets() {
        let cases = [
            (19, 150, 150, 2_400, 92, 4, 154),
            (19, 150, 150, 3_200, 98, 6, 156),
            (22, 150, 150, 3_200, 98, 4, 154),
            (23, 150, 150, 3_200, 98, 2, 152),
            (20, 150, 150, 1_200, 99, 2, 152),
            (20, 150, 150, 2_400, 80, 3, 153),
            (20, 150, 150, 2_700, 80, 5, 155),
            (19, 148, 150, 2_400, 92, 4, 154),
        ];

        for (age, ca, pa, minutes, percentile, expected_increment, target) in cases {
            let award = calculate(input(Some(age), ca, pa, minutes, Some(percentile)))
                .expect("valid abilities")
                .expect("eligible award");
            assert_eq!(
                award.pa_increment, expected_increment,
                "age {age}, {minutes} min"
            );
            assert_eq!(award.target, target, "age {age}, {minutes} min");
        }
    }

    #[test]
    fn rating_thresholds_use_the_exact_broad_bands() {
        // At 2,700 minutes the base is 3: ×1 gives 3, ×1.5 gives 5, ×2 gives 6.
        for (percentile, expected) in [
            (49, None),
            (50, Some(3)),
            (74, Some(3)),
            (75, Some(5)),
            (89, Some(5)),
            (90, Some(6)),
            (100, Some(6)),
        ] {
            assert_eq!(
                increment(input(Some(20), 150, 150, 2_700, Some(percentile))),
                expected,
                "percentile {percentile}"
            );
        }
    }

    #[test]
    fn minutes_bases_and_age_caps_include_every_boundary() {
        for (minutes, expected) in [
            (899, None),
            (900, Some(2)),
            (1_799, Some(2)),
            (1_800, Some(4)),
            (2_699, Some(4)),
            (2_700, Some(6)),
        ] {
            assert_eq!(
                increment(input(Some(20), 150, 150, minutes, Some(100))),
                expected,
                "minutes {minutes}"
            );
        }

        for (age, expected) in [
            (Some(20), Some(6)),
            (Some(21), Some(4)),
            (Some(22), Some(4)),
            (Some(23), Some(2)),
            (Some(24), None),
            (None, None),
            (Some(-1), None),
        ] {
            assert_eq!(
                increment(input(age, 150, 150, 3_000, Some(100))),
                expected,
                "age {age:?}"
            );
        }
    }

    #[test]
    fn lifetime_and_two_hundred_headroom_cap_the_increment() {
        let mut reserved = input(Some(19), 150, 150, 3_200, Some(100));
        reserved.reserved_pa = 12;
        assert_eq!(increment(reserved), Some(3));
        reserved.reserved_pa = 15;
        assert_eq!(increment(reserved), None);

        let near_ceiling = calculate(input(Some(19), 197, 199, 3_200, Some(100)))
            .expect("valid abilities")
            .expect("one point remains");
        assert_eq!((near_ceiling.pa_increment, near_ceiling.target), (1, 200));
        assert_eq!(increment(input(Some(19), 200, 200, 3_200, Some(100))), None);
    }

    #[test]
    fn league_shift_moves_the_percentile_before_the_multiplier_and_clamps_to_the_scale() {
        let mut weaker_league = input(Some(20), 150, 150, 2_700, Some(80));
        weaker_league.league_shift = -6;
        let award = calculate(weaker_league)
            .expect("valid abilities")
            .expect("award");
        assert_eq!(award.adjusted_rating_percentile, 74);
        assert_eq!(award.pa_increment, 3);

        let mut clamped = input(Some(20), 150, 150, 1_200, Some(10));
        clamped.league_shift = 100;
        let award = calculate(clamped).expect("valid abilities").expect("award");
        assert_eq!(award.adjusted_rating_percentile, 100);
        assert_eq!(award.pa_increment, 2);
    }

    #[test]
    fn a_gap_above_two_is_left_to_the_ordinary_boost_and_invalid_abilities_are_rejected() {
        assert_eq!(increment(input(Some(20), 147, 150, 3_000, Some(100))), None);
        assert_eq!(
            increment(input(Some(20), 148, 150, 3_000, Some(100))),
            Some(6)
        );
        assert_eq!(
            calculate(input(Some(20), 0, 150, 3_000, Some(100))),
            Err(InvalidAbilities)
        );
        assert_eq!(
            calculate(input(Some(20), 151, 150, 3_000, Some(100))),
            Err(InvalidAbilities)
        );
    }

    fn ledger_database() -> Connection {
        let conn = Connection::open_in_memory().expect("open database");
        conn.pragma_update(None, "foreign_keys", true)
            .expect("enable foreign keys");
        migrations::apply(&conn).expect("apply migrations");
        conn.execute(
            "INSERT INTO saves (id, name, is_active) VALUES (1, 'Save', 1)",
            [],
        )
        .expect("insert save");
        conn
    }

    fn attempt(increment: i64) -> NewDynamicAttempt {
        NewDynamicAttempt {
            save_id: 1,
            player_uid: 77,
            player_name: "Player".to_string(),
            pa_increment: increment,
            previous_ca: 150,
            previous_pa: 150,
            target_ca: 150 + increment,
            target_pa: 150 + increment,
            age: 19,
            minutes: 2_400,
            raw_rating_percentile: 92,
            adjusted_rating_percentile: 96,
            league_shift: 4,
            snapshot_game_date: Some("2026-12-01".to_string()),
            statistics_as_of_date: Some("2026-11-30".to_string()),
            source_snapshot_id: 10,
            source_snapshot_context_token: "snapshot-token".to_string(),
            source_request_id: "scan-1".to_string(),
        }
    }

    #[test]
    fn ledger_reserves_both_states_and_releases_only_a_proven_no_write_intent() {
        let conn = ledger_database();
        let first = persist_unresolved_intent(&conn, &attempt(4)).expect("persist intent");
        let second = persist_unresolved_intent(&conn, &attempt(3)).expect("persist intent");
        assert_eq!(reserved_pa(&conn, 1, 77).expect("reserved"), 7);

        mark_intent_verified(&conn, 1, 77, &first).expect("mark verified");
        assert_eq!(reserved_pa(&conn, 1, 77).expect("reserved"), 7);
        assert!(remove_unresolved_intent(&conn, 1, 77, &first).is_err());

        remove_unresolved_intent(&conn, 1, 77, &second).expect("remove proven no-write");
        assert_eq!(reserved_pa(&conn, 1, 77).expect("reserved"), 4);
        let status: Option<String> = conn
            .query_row(
                "SELECT status FROM dynamic_pa_attempts WHERE attempt_id = ?1",
                [first],
                |row| row.get(0),
            )
            .optional()
            .expect("read status");
        assert_eq!(status.as_deref(), Some("verified"));

        conn.execute("DELETE FROM saves WHERE id = 1", [])
            .expect("delete save");
        assert_eq!(reserved_pa(&conn, 1, 77).expect("empty ledger"), 0);
    }

    /// A save with a linked file and a current snapshot holding `families` × 31 peers, each
    /// family's peers rated 6.1 through 9.1 so the same rank gives the same percentile.
    fn comparison_fixture(families: &[&str]) -> (tempfile::TempDir, Connection, i64) {
        let temp_dir = tempfile::tempdir().expect("temp dir");
        let path: PathBuf = temp_dir.path().join("comparison.db");
        let mut conn = Connection::open(path).expect("open db");
        conn.pragma_update(None, "foreign_keys", true)
            .expect("enable foreign keys");
        migrations::apply(&conn).expect("apply migrations");

        let mut dump: serde_json::Value =
            serde_json::from_str(include_str!("../memory_read/fixtures/golden_dump_v12.json"))
                .expect("parse golden dump");
        let template = dump["players"][0].clone();
        let players = families
            .iter()
            .enumerate()
            .flat_map(|(family_index, position)| {
                let template = template.clone();
                (1..=31).map(move |rank| {
                    let mut player = template.clone();
                    player["uid"] = (family_index as i64 * 100 + rank).into();
                    let positions = player["positions"]
                        .as_object_mut()
                        .expect("golden positions object");
                    for value in positions.values_mut() {
                        *value = serde_json::Value::Null;
                    }
                    positions.insert((*position).to_string(), 20.into());
                    player
                })
            })
            .collect::<Vec<_>>();
        dump["playerCount"] = players.len().into();
        dump["players"] = serde_json::Value::Array(players);
        let dump_path = temp_dir.path().join("dump.json");
        std::fs::write(&dump_path, dump.to_string()).expect("write dump");
        let snapshot_id = ingest_dump_file(&mut conn, &dump_path)
            .expect("ingest dump")
            .id;
        conn.execute(
            "UPDATE saves SET linked_save_file_path = '/saves/Career.fm'
             WHERE id = (SELECT save_id FROM snapshots WHERE id = ?1)",
            [snapshot_id],
        )
        .expect("link the save file");

        for family_index in 0..families.len() as i64 {
            for rank in 1..=31 {
                conn.execute(
                    "INSERT INTO player_moneyball_stats (
                         snapshot_id, player_uid, minutes, percentiles_json, average_rating
                     ) VALUES (?1, ?2, 2400, '{}', ?3)",
                    params![
                        snapshot_id,
                        family_index * 100 + rank,
                        6.0 + rank as f64 * 0.1
                    ],
                )
                .expect("insert statistic");
            }
        }
        (temp_dir, conn, snapshot_id)
    }

    fn save_id(conn: &Connection, snapshot_id: i64) -> i64 {
        conn.query_row(
            "SELECT save_id FROM snapshots WHERE id = ?1",
            [snapshot_id],
            |row| row.get(0),
        )
        .expect("snapshot save")
    }

    #[test]
    fn family_percentiles_use_the_comparison_groups_and_require_thirty_peers() {
        let (_temp_dir, conn, snapshot_id) = comparison_fixture(&["ST"]);
        let groups = ComparisonGroups::load(&conn, snapshot_id).expect("comparison groups");
        assert_eq!(family_rating_percentile(&groups, 31, Some(9.1)), Some(100));

        conn.execute(
            "DELETE FROM player_moneyball_stats
             WHERE snapshot_id = ?1 AND player_uid IN (1, 2)",
            [snapshot_id],
        )
        .expect("leave fewer than thirty peers");
        let groups = ComparisonGroups::load(&conn, snapshot_id).expect("comparison groups");
        assert_eq!(family_rating_percentile(&groups, 31, Some(9.1)), None);
    }

    #[test]
    fn equal_family_percentiles_give_a_goalkeeper_and_a_striker_the_same_evidence() {
        let (_temp_dir, conn, snapshot_id) = comparison_fixture(&["GK", "ST"]);
        let save_id = save_id(&conn, snapshot_id);
        let evidence = DynamicPaEvidence {
            groups: ComparisonGroups::load(&conn, snapshot_id).expect("comparison groups"),
            league: LeagueAdjustment::default(),
            snapshot_game_date: None,
            statistics_as_of_date: None,
        };

        let goalkeeper = player_evidence(&conn, &evidence, save_id, snapshot_id, 28)
            .expect("goalkeeper evidence");
        let striker =
            player_evidence(&conn, &evidence, save_id, snapshot_id, 128).expect("striker evidence");
        assert_eq!(goalkeeper.raw_rating_percentile, Some(90));
        assert_eq!(
            (striker.minutes, striker.raw_rating_percentile),
            (goalkeeper.minutes, goalkeeper.raw_rating_percentile)
        );

        let award = |player: &PlayerEvidence| {
            calculate(DynamicPaInput {
                age: Some(19),
                previous_ca: 150,
                previous_pa: 150,
                minutes: player.minutes,
                raw_rating_percentile: player.raw_rating_percentile,
                league_shift: player.league_shift,
                reserved_pa: player.reserved_pa,
            })
            .expect("valid abilities")
        };
        assert_eq!(award(&goalkeeper), award(&striker));
        assert_eq!(award(&goalkeeper).map(|award| award.pa_increment), Some(4));
    }

    #[test]
    fn a_phase_without_stats_or_a_league_baseline_is_unavailable() {
        let (_temp_dir, conn, snapshot_id) = comparison_fixture(&["ST"]);
        let save_id = save_id(&conn, snapshot_id);
        // One club in one league: nothing is measured fully enough to be the reference.
        assert_eq!(
            load_evidence(&conn, save_id, snapshot_id).err(),
            Some(DynamicPaUnavailable::LeagueBaseline)
        );

        conn.execute("UPDATE saves SET linked_save_file_path = NULL", [])
            .expect("unlink the save file");
        assert_eq!(
            load_evidence(&conn, save_id, snapshot_id).err(),
            Some(DynamicPaUnavailable::SeasonStats)
        );

        conn.execute(
            "UPDATE saves SET linked_save_file_path = '/saves/Career.fm'",
            [],
        )
        .expect("link the save file");
        conn.execute(
            "UPDATE player_moneyball_stats SET percentiles_json = NULL",
            [],
        )
        .expect("leave the cohort unscored");
        assert_eq!(
            load_evidence(&conn, save_id, snapshot_id).err(),
            Some(DynamicPaUnavailable::SeasonStats)
        );
    }
}
