//! Read models for the dashboard: what the managed club's current snapshot says about its
//! starting XI, transfer targets, and prospects.

use rusqlite::{Connection, OptionalExtension};

pub mod commands;
mod fm_shortlist;
pub(crate) mod prospects;
mod recruitment_filters;
pub(crate) mod signings;

#[cfg(test)]
mod prospects_tests;
#[cfg(test)]
mod signings_tests;
#[cfg(test)]
mod test_support;

/// The save's current snapshot, or `None` without one or without a configured managed club.
fn club_snapshot_id(conn: &Connection, save_id: i64) -> Result<Option<i64>, String> {
    conn.query_row(
        "SELECT id
         FROM snapshots
         WHERE save_id = ?1
           AND is_current = 1
           AND EXISTS (SELECT 1 FROM managed_club_settings WHERE save_id = ?1)",
        [save_id],
        |row| row.get(0),
    )
    .optional()
    .map_err(|error| error.to_string())
}
