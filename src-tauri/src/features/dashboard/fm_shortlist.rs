//! Sends the recommended signings to a new player shortlist in FM through the bridge.

use rusqlite::{Connection, OptionalExtension};

use crate::features::managed_club::service::FmActionContext;
use crate::features::memory_read::service::{ShortlistResult, MAX_SHORTLIST_PLAYERS};

const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/// What FM holds once a shortlist was sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct FmShortlistReport {
    /// The list's name in FM, which numbers a name it already has.
    pub(crate) name: String,
    /// Players FM holds on the list.
    pub(crate) players: usize,
    /// Recommended signings not on it: past the most one list takes, or unknown to FM's live
    /// scan.
    pub(crate) left_out: usize,
}

/// The name to ask FM for: `ValueScout` and the snapshot's in-game date, such as
/// `ValueScout 13 Jul 2027`.
pub(crate) fn list_name(conn: &Connection, snapshot_id: i64) -> Result<String, String> {
    let game_date: Option<String> = conn
        .query_row(
            "SELECT CASE WHEN date(game_date) IS game_date THEN game_date END
             FROM snapshots WHERE id = ?1",
            [snapshot_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .flatten();
    Ok(dated_name(game_date.as_deref()))
}

fn dated_name(game_date: Option<&str>) -> String {
    let dated = game_date.and_then(|date| {
        let mut parts = date.split('-');
        let (year, month, day) = (parts.next()?, parts.next()?, parts.next()?);
        let month = MONTHS.get(month.parse::<usize>().ok()?.checked_sub(1)?)?;
        Some(format!(
            "ValueScout {} {month} {year}",
            day.trim_start_matches('0')
        ))
    });
    dated.unwrap_or_else(|| "ValueScout".to_string())
}

/// Asks FM for a shortlist named `name` holding `recommended`, best first, and says what FM
/// holds afterwards. A list takes at most `MAX_SHORTLIST_PLAYERS`, so a longer ranking is cut
/// from its end. Every outcome but a list holding exactly the players sent is an error that
/// says what is in FM now.
pub(crate) fn send_to_fm<F>(
    context: &FmActionContext,
    name: &str,
    recommended: &[i64],
    send: F,
) -> Result<FmShortlistReport, String>
where
    F: FnOnce(&str, u32, &str, &[u32]) -> Result<ShortlistResult, String>,
{
    if recommended.is_empty() {
        return Err("There are no recommended signings to send".to_string());
    }
    let players = recommended
        .iter()
        .take(MAX_SHORTLIST_PLAYERS)
        .map(|&uid| {
            u32::try_from(uid)
                .map_err(|_| "A recommended signing has an invalid player identity".to_string())
        })
        .collect::<Result<Vec<_>, _>>()?;

    let result = send(&context.source_request_id, context.club_uid, name, &players)?;
    let left_in_fm = |list: &str| {
        if result.stray_list_left {
            format!(" {list} is still in FM; delete it there.")
        } else {
            String::new()
        }
    };
    match result.outcome.as_str() {
        "created" => Ok(FmShortlistReport {
            name: result.name.unwrap_or_else(|| name.to_string()),
            players: result.on_list,
            left_out: recommended.len().saturating_sub(result.on_list),
        }),
        "staff-shortlist" => Err(format!(
            "FM made a staff shortlist, because its staff shortlists were on screen last. \
             Open Scouting > Shortlist in FM, then send again.{}",
            left_in_fm("The empty staff shortlist")
        )),
        "name-taken" => Err(format!(
            "FM already has too many shortlists named {name}. Delete some in FM, then send again.{}",
            left_in_fm("A new, empty shortlist")
        )),
        "not-confirmed" => Err(match &result.name {
            Some(list) => format!(
                "FM holds {} of the {} players on {list}. Check the shortlist in FM.",
                result.on_list,
                players.len()
            ),
            None => "FM did not select the new shortlist, so no player was added. \
                     Check your shortlists in FM."
                .to_string(),
        }),
        "no-players" => Err(
            "FM's live scan has none of the recommended signings. Load Data, then send again."
                .to_string(),
        ),
        _ => Err(
            "FM did not report what it made of the shortlist. Check your shortlists in FM."
                .to_string(),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn context() -> FmActionContext {
        FmActionContext {
            save_id: 1,
            snapshot_id: 2,
            source_request_id: "scan-1".to_string(),
            club_uid: 439,
        }
    }

    fn result(outcome: &str, name: Option<&str>, on_list: usize) -> ShortlistResult {
        ShortlistResult {
            outcome: outcome.to_string(),
            name: name.map(str::to_string),
            on_list,
            ..ShortlistResult::default()
        }
    }

    #[test]
    fn the_name_carries_the_in_game_date_when_the_snapshot_has_one() {
        assert_eq!(dated_name(Some("2027-07-13")), "ValueScout 13 Jul 2027");
        assert_eq!(dated_name(Some("2028-12-01")), "ValueScout 1 Dec 2028");
        assert_eq!(dated_name(None), "ValueScout");
        assert_eq!(dated_name(Some("2027-13-01")), "ValueScout");
    }

    #[test]
    fn sends_the_ranking_for_the_club_and_reports_the_list_fm_named() {
        let mut sent = None;

        let report = send_to_fm(
            &context(),
            "ValueScout 13 Jul 2027",
            &[30, 10, 20],
            |source, club, name, players| {
                sent = Some((source.to_string(), club, name.to_string(), players.to_vec()));
                Ok(ShortlistResult {
                    not_found: 1,
                    ..result("created", Some("ValueScout 13 Jul 2027 (2)"), 2)
                })
            },
        );

        assert_eq!(
            sent,
            Some((
                "scan-1".to_string(),
                439,
                "ValueScout 13 Jul 2027".to_string(),
                vec![30, 10, 20]
            ))
        );
        assert_eq!(
            report,
            Ok(FmShortlistReport {
                name: "ValueScout 13 Jul 2027 (2)".to_string(),
                players: 2,
                left_out: 1,
            })
        );
    }

    #[test]
    fn a_ranking_longer_than_one_list_takes_is_cut_from_its_end() {
        let recommended = (1..=MAX_SHORTLIST_PLAYERS as i64 + 5).collect::<Vec<_>>();
        let mut sent = Vec::new();

        let report = send_to_fm(
            &context(),
            "ValueScout",
            &recommended,
            |_, _, _, players| {
                sent = players.to_vec();
                Ok(result("created", Some("ValueScout"), players.len()))
            },
        )
        .expect("report");

        assert_eq!(sent.len(), MAX_SHORTLIST_PLAYERS);
        assert_eq!((sent[0], sent[sent.len() - 1]), (1, 3000));
        assert_eq!((report.players, report.left_out), (3000, 5));
    }

    #[test]
    fn nothing_is_sent_without_a_recommendation() {
        let report = send_to_fm(&context(), "ValueScout", &[], |_, _, _, _| {
            panic!("nothing to send")
        });

        assert_eq!(
            report,
            Err("There are no recommended signings to send".to_string())
        );
    }

    #[test]
    fn every_other_outcome_is_an_error_that_says_what_is_in_fm() {
        let outcome = |result: ShortlistResult| {
            send_to_fm(&context(), "ValueScout", &[10, 20], |_, _, _, _| Ok(result))
                .expect_err("not a created list")
        };

        let staff = outcome(result("staff-shortlist", None, 0));
        assert!(staff.contains("Open Scouting > Shortlist in FM, then send again."));
        assert!(!staff.contains("still in FM"));
        let left = outcome(ShortlistResult {
            stray_list_left: true,
            ..result("staff-shortlist", None, 0)
        });
        assert!(left.ends_with("The empty staff shortlist is still in FM; delete it there."));
        assert!(outcome(result("name-taken", None, 0))
            .starts_with("FM already has too many shortlists named ValueScout."));
        assert_eq!(
            outcome(result("not-confirmed", Some("ValueScout"), 1)),
            "FM holds 1 of the 2 players on ValueScout. Check the shortlist in FM."
        );
        assert!(outcome(result("not-confirmed", None, 0))
            .starts_with("FM did not select the new shortlist"));
        assert!(outcome(result("no-players", None, 0)).contains("Load Data, then send again."));
        assert!(outcome(result("anything-else", None, 0))
            .starts_with("FM did not report what it made of the shortlist."));
    }

    #[test]
    fn a_bridge_error_is_passed_on() {
        let report = send_to_fm(&context(), "ValueScout", &[10], |_, _, _, _| {
            Err("timed out waiting for FM to make the shortlist".to_string())
        });

        assert_eq!(
            report,
            Err("timed out waiting for FM to make the shortlist".to_string())
        );
    }
}
