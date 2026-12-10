use super::squad::{get_expiring_contracts, get_prospects};
use super::test_support::{open_with_players, player, Fixture, HOME_CLUB, OTHER_CLUB};

fn set_contract_end(fixture: &Fixture, uid: i64, year: i64, day_of_year: i64) {
    fixture.set_player_column(uid, "contract_expiry_year", year);
    fixture.set_player_column(uid, "contract_expiry_day_of_year", day_of_year);
}

#[test]
fn lists_the_clubs_own_contracts_that_end_within_a_year_soonest_first() {
    let fixture = open_with_players(&[
        player(1, "Ends Next Summer", HOME_CLUB, "GK"),
        player(2, "Ends This Winter", HOME_CLUB, "GK"),
        player(3, "Ends Later", HOME_CLUB, "GK"),
        player(4, "Loanee", HOME_CLUB, "GK"),
        player(5, "Rival", OTHER_CLUB, "GK"),
        player(6, "No Contract Data", HOME_CLUB, "GK"),
    ]);
    // The golden snapshot's in-game date is 2026-08-14.
    set_contract_end(&fixture, 1, 2027, 181);
    set_contract_end(&fixture, 2, 2026, 365);
    set_contract_end(&fixture, 3, 2028, 182);
    set_contract_end(&fixture, 4, 2026, 365);
    fixture.set_player_column(4, "on_loan", 1);
    fixture.set_player_column(4, "parent_club", OTHER_CLUB);
    fixture.set_player_column(4, "parent_club_uid", 2000);
    set_contract_end(&fixture, 5, 2026, 365);
    fixture.set_player_column(6, "contract_expiry_year", None::<i64>);

    let contracts = get_expiring_contracts(&fixture.conn, fixture.save_id)
        .expect("read contracts")
        .expect("contracts for a managed club");

    assert_eq!(contracts.window_months, Some(12));
    assert_eq!(contracts.total, 2);
    assert_eq!(
        contracts
            .players
            .iter()
            .map(|player| (
                player.uid,
                player.expiry_date.as_str(),
                player.days_remaining
            ))
            .collect::<Vec<_>>(),
        [(2, "2026-12-31", Some(139)), (1, "2027-06-30", Some(320))]
    );

    fixture
        .conn
        .execute("UPDATE snapshots SET game_date = NULL", [])
        .expect("clear game date");
    let undated = get_expiring_contracts(&fixture.conn, fixture.save_id)
        .expect("read contracts")
        .expect("contracts for a managed club");

    assert_eq!(undated.window_months, None);
    assert_eq!(
        undated
            .players
            .iter()
            .map(|player| (player.uid, player.days_remaining))
            .collect::<Vec<_>>(),
        [(2, None), (1, None), (3, None)]
    );
}

#[test]
fn contracts_include_the_players_the_club_has_loaned_out_and_mark_them() {
    let fixture = open_with_players(&[
        player(1, "At Home", HOME_CLUB, "GK"),
        player(2, "Out On Loan", OTHER_CLUB, "GK"),
    ]);
    set_contract_end(&fixture, 1, 2026, 365);
    set_contract_end(&fixture, 2, 2027, 100);
    fixture.set_player_column(2, "parent_club", HOME_CLUB);
    fixture.set_player_column(2, "parent_club_uid", 1000);
    fixture.set_player_column(2, "on_loan", 1);

    let contracts = get_expiring_contracts(&fixture.conn, fixture.save_id)
        .expect("read contracts")
        .expect("contracts for a managed club");

    assert_eq!(
        contracts
            .players
            .iter()
            .map(|player| (player.uid, player.loaned_out))
            .collect::<Vec<_>>(),
        [(1, false), (2, true)]
    );
}

#[test]
fn contracts_and_prospects_leave_out_a_namesake_clubs_players() {
    let fixture = open_with_players(&[
        player(1, "Home Keeper", HOME_CLUB, "GK"),
        player(2, "Namesake Keeper", HOME_CLUB, "GK"),
    ]);
    fixture.set_player_column(2, "current_club_uid", 3000);
    for uid in [1, 2] {
        set_contract_end(&fixture, uid, 2026, 365);
        fixture.set_player_column(uid, "age", 19);
        fixture.set_slot_score(uid, "goalkeeper", 50);
        fixture.set_potential_slot_score(uid, "goalkeeper", 80);
    }
    let listed = |fixture: &Fixture| {
        let contracts = get_expiring_contracts(&fixture.conn, fixture.save_id)
            .expect("read contracts")
            .expect("contracts for a managed club");
        let prospects = get_prospects(&fixture.conn, fixture.save_id)
            .expect("read prospects")
            .expect("prospects for a managed club");
        (
            contracts
                .players
                .iter()
                .map(|player| player.uid)
                .collect::<Vec<_>>(),
            prospects
                .players
                .iter()
                .map(|prospect| prospect.uid)
                .collect::<Vec<_>>(),
        )
    };

    assert_eq!(listed(&fixture), (vec![1], vec![1]));

    // A club chosen before UIDs were recorded matches by name.
    fixture
        .conn
        .execute("UPDATE managed_club_settings SET club_uid = NULL", [])
        .expect("forget club UID");
    assert_eq!(listed(&fixture), (vec![1, 2], vec![1, 2]));
}

fn choose_development_slot(fixture: &Fixture, uid: i64, lane_id: &str) {
    fixture
        .conn
        .execute(
            "INSERT INTO planner_development_slots (save_id, player_uid, lane_id)
             VALUES (?1, ?2, ?3)",
            rusqlite::params![fixture.save_id, uid, lane_id],
        )
        .expect("choose development slot");
}

fn listed_prospects(fixture: &Fixture) -> Vec<(i64, String, u8, u8)> {
    get_prospects(&fixture.conn, fixture.save_id)
        .expect("read prospects")
        .expect("prospects for a managed club")
        .players
        .into_iter()
        .map(|prospect| {
            (
                prospect.uid,
                prospect.lane.lane_id,
                prospect.current_score,
                prospect.potential_score,
            )
        })
        .collect()
}

#[test]
fn ranks_developing_players_by_potential_in_their_development_slot() {
    let fixture = open_with_players(&[
        player(1, "Young Left Back", HOME_CLUB, "DL"),
        player(2, "Young Keeper", HOME_CLUB, "GK"),
        player(3, "Older Keeper", HOME_CLUB, "GK"),
        player(4, "Finished Centre Back", HOME_CLUB, "DC"),
        player(5, "Rival Youngster", OTHER_CLUB, "DL"),
    ]);
    // The save counts players aged 23 or younger as developing.
    for (uid, age, lane_id, current, potential) in [
        (1, 19, "left_back", 50, 80),
        (2, 23, "goalkeeper", 60, 70),
        (3, 24, "goalkeeper", 40, 90),
        (4, 18, "left_centre_back", 70, 70),
        (5, 17, "left_back", 30, 95),
    ] {
        fixture.set_player_column(uid, "age", age);
        fixture.set_slot_score(uid, lane_id, current);
        fixture.set_potential_slot_score(uid, lane_id, potential);
    }
    let prospects = get_prospects(&fixture.conn, fixture.save_id)
        .expect("read prospects")
        .expect("prospects for a managed club");
    assert_eq!(prospects.max_age, 23);
    assert_eq!(
        listed_prospects(&fixture),
        [
            (1, "left_back".to_string(), 50, 80),
            (2, "goalkeeper".to_string(), 60, 70)
        ]
    );

    fixture
        .conn
        .execute(
            "UPDATE saves SET development_max_age = 22 WHERE id = ?1",
            [fixture.save_id],
        )
        .expect("lower the development age limit");
    assert_eq!(
        listed_prospects(&fixture),
        [(1, "left_back".to_string(), 50, 80)]
    );
}

#[test]
fn a_prospect_shows_the_development_slot_chosen_for_him() {
    let fixture = open_with_players(&[player(1, "Young Left Back", HOME_CLUB, "DL")]);
    fixture.set_player_column(1, "age", 19);
    fixture.set_slot_score(1, "left_back", 50);
    fixture.set_potential_slot_score(1, "left_back", 80);
    // He cannot play defensive midfield yet, so the slot scores his roles alone.
    fixture.set_slot_score(1, "defensive_midfielder", 40);
    fixture.set_potential_slot_score(1, "defensive_midfielder", 70);
    choose_development_slot(&fixture, 1, "defensive_midfielder");

    assert_eq!(
        listed_prospects(&fixture),
        [(1, "defensive_midfielder".to_string(), 40, 70)]
    );
}

#[test]
fn the_youth_xi_keeps_a_developing_player_in_his_development_slot() {
    let fixture = open_with_players(&[player(1, "Young Left Back", HOME_CLUB, "DL")]);
    fixture.set_player_column(1, "age", 19);
    fixture.set_slot_score(1, "left_back", 50);
    fixture.set_potential_slot_score(1, "left_back", 80);
    fixture.set_slot_score(1, "defensive_midfielder", 40);
    fixture.set_potential_slot_score(1, "defensive_midfielder", 70);
    choose_development_slot(&fixture, 1, "defensive_midfielder");

    let prospects = get_prospects(&fixture.conn, fixture.save_id)
        .expect("read prospects")
        .expect("prospects for a managed club");

    assert_eq!(
        prospects
            .youth_xi
            .iter()
            .filter_map(|slot| {
                let player = slot.player.as_ref()?;
                Some((
                    player.uid,
                    slot.lane.lane_id.as_str(),
                    player.current_score,
                    player.potential_score,
                ))
            })
            .collect::<Vec<_>>(),
        [(1, "defensive_midfielder", 40, 70)]
    );
}

#[test]
fn the_youth_xi_gives_each_slot_a_distinct_young_player_by_potential() {
    let fixture = open_with_players(&[
        player(1, "Young Left Back", HOME_CLUB, "DL"),
        player(2, "Young Keeper", HOME_CLUB, "GK"),
        player(3, "Raw Keeper", HOME_CLUB, "GK"),
        player(4, "Older Keeper", HOME_CLUB, "GK"),
        player(5, "Finished Centre Back", HOME_CLUB, "DC"),
        player(6, "Rival Youngster", OTHER_CLUB, "DL"),
    ]);
    for (uid, age, lane_id, current, potential) in [
        (1, 19, "left_back", 50, 80),
        (2, 21, "goalkeeper", 60, 70),
        (3, 17, "goalkeeper", 30, 85),
        (4, 22, "goalkeeper", 40, 90),
        (5, 18, "left_centre_back", 70, 70),
        (6, 17, "left_back", 30, 95),
    ] {
        fixture.set_player_column(uid, "age", age);
        fixture.set_slot_score(uid, lane_id, current);
        fixture.set_potential_slot_score(uid, lane_id, potential);
    }

    let prospects = get_prospects(&fixture.conn, fixture.save_id)
        .expect("read prospects")
        .expect("prospects for a managed club");

    assert_eq!(prospects.youth_xi.len(), 11);
    let mut placed = prospects
        .youth_xi
        .iter()
        .filter_map(|slot| {
            let player = slot.player.as_ref()?;
            Some((
                player.uid,
                slot.lane.lane_id.as_str(),
                player.current_score,
                player.potential_score,
            ))
        })
        .collect::<Vec<_>>();
    placed.sort();
    // The raw keeper's potential outranks the better keeper of today, and a player with no
    // room to grow still takes the one centre-back slot he fits best.
    assert_eq!(placed[0], (1, "left_back", 50, 80));
    assert_eq!(placed[1], (3, "goalkeeper", 30, 85));
    assert_eq!((placed[2].0, placed[2].2, placed[2].3), (5, 70, 70));
    assert!(placed[2].1.ends_with("centre_back"));
    assert_eq!(placed.len(), 3);
}

#[test]
fn a_young_player_without_a_potential_score_takes_his_score_now_in_the_youth_xi() {
    let fixture = open_with_players(&[player(1, "Settled Keeper", HOME_CLUB, "GK")]);
    // Past the development age limit, so he has no development slot to fall back on.
    fixture
        .conn
        .execute(
            "UPDATE saves SET development_max_age = 18 WHERE id = ?1",
            [fixture.save_id],
        )
        .expect("lower the development age limit");
    fixture.set_player_column(1, "age", 20);
    fixture.set_slot_score(1, "goalkeeper", 60);

    let prospects = get_prospects(&fixture.conn, fixture.save_id)
        .expect("read prospects")
        .expect("prospects for a managed club");

    // A slot without a potential score promises no growth, as the Planner and Future
    // signings score it.
    let keeper = prospects
        .youth_xi
        .iter()
        .find(|slot| slot.lane.lane_id == "goalkeeper")
        .and_then(|slot| slot.player.as_ref())
        .map(|player| (player.uid, player.current_score, player.potential_score));
    assert_eq!(keeper, Some((1, 60, 60)));
}
