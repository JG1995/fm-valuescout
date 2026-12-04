//! The save's recruitment scope: recruitment filters every signing must pass, in each tactic
//! slot on the Dashboard and in Player Search. It takes the rules a slot takes (see
//! `search::filter::compile_slot_filters`) and never applies to the club's own players.

use rusqlite::{params, Connection, OptionalExtension};

use crate::features::search::filter::{compile_slot_filters, FilterRule};

use super::tactic::{parse_recruitment_filters, recruitment_filters_json, RecruitmentFilter};

/// The save's stored scope, keeping only the rules that still compile.
pub fn read_scope(conn: &Connection, save_id: i64) -> Result<Vec<RecruitmentFilter>, String> {
    let json = conn
        .query_row(
            "SELECT recruitment_scope_json FROM saves WHERE id = ?1",
            params![save_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| format!("Save {save_id} does not exist"))?;
    parse_recruitment_filters(&json).map_err(|error| error.to_string())
}

/// The save's scope as Search filter rules.
pub(crate) fn scope_rules(conn: &Connection, save_id: i64) -> Result<Vec<FilterRule>, String> {
    read_scope(conn, save_id)?
        .iter()
        .map(RecruitmentFilter::to_filter_rule)
        .collect()
}

/// Replaces the save's scope after checking that a slot could hold its rules.
pub fn save_scope(
    conn: &Connection,
    save_id: i64,
    filters: &[RecruitmentFilter],
) -> Result<(), String> {
    filters
        .iter()
        .map(RecruitmentFilter::to_filter_rule)
        .collect::<Result<Vec<_>, _>>()
        .and_then(|rules| compile_slot_filters(&rules, 1))
        .map_err(|error| format!("Recruitment scope: {error}"))?;
    let updated = conn
        .execute(
            "UPDATE saves SET recruitment_scope_json = ?1 WHERE id = ?2",
            params![recruitment_filters_json(filters), save_id],
        )
        .map_err(|error| error.to_string())?;
    if updated == 0 {
        return Err(format!("Save {save_id} does not exist"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::db::migrations;
    use crate::features::snapshot;

    fn open_save() -> (tempfile::TempDir, Connection, i64) {
        let temp_dir = tempfile::tempdir().expect("temp dir");
        let conn = Connection::open(temp_dir.path().join("scope.db")).expect("open db");
        migrations::apply(&conn).expect("apply migrations");
        let save_id = snapshot::service::list_saves(&conn)
            .expect("seed default save")
            .into_iter()
            .find(|save| save.is_active)
            .expect("active save")
            .id;
        (temp_dir, conn, save_id)
    }

    fn filter(field: &str, op: &str, value: serde_json::Value) -> RecruitmentFilter {
        RecruitmentFilter {
            field: field.to_string(),
            op: op.to_string(),
            value,
        }
    }

    #[test]
    fn a_saved_scope_reads_back_and_a_new_save_has_none() {
        let (_dir, conn, save_id) = open_save();
        assert_eq!(read_scope(&conn, save_id), Ok(Vec::new()));

        let scope = vec![
            filter("nationality", "in", json!(["Sweden", "Norway"])),
            filter("attr.WorkRate", "gte", json!(15)),
            filter("moneyball.tackles_completed_per_90", "pct_gte", json!(70)),
        ];
        save_scope(&conn, save_id, &scope).expect("save scope");

        assert_eq!(read_scope(&conn, save_id), Ok(scope));
        save_scope(&conn, save_id, &[]).expect("clear scope");
        assert_eq!(read_scope(&conn, save_id), Ok(Vec::new()));
    }

    #[test]
    fn a_scope_a_slot_could_not_hold_is_refused_and_nothing_changes() {
        let (_dir, conn, save_id) = open_save();
        let kept = vec![filter("age", "lte", json!(28))];
        save_scope(&conn, save_id, &kept).expect("save scope");

        let realistic = [filter("realistic_signing", "is", json!(true))];
        let eleven = vec![filter("age", "lte", json!(28)); 11];
        for refused in [&realistic[..], &eleven[..]] {
            let error = save_scope(&conn, save_id, refused).expect_err("refused scope");
            assert!(error.starts_with("Recruitment scope: "), "{error}");
        }
        assert_eq!(read_scope(&conn, save_id), Ok(kept));
    }

    #[test]
    fn a_stored_rule_that_no_longer_compiles_drops_out_on_read() {
        let (_dir, conn, save_id) = open_save();
        conn.execute(
            "UPDATE saves SET recruitment_scope_json = ?1 WHERE id = ?2",
            params![
                json!([
                    { "field": "attr.NoSuchAttribute", "op": "gte", "value": 10 },
                    { "field": "age", "op": "lte", "value": 28 }
                ])
                .to_string(),
                save_id
            ],
        )
        .expect("store scope");

        assert_eq!(
            read_scope(&conn, save_id),
            Ok(vec![filter("age", "lte", json!(28))])
        );
    }
}
