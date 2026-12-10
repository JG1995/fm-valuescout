use std::collections::BTreeMap;

use super::tactic::{base_position, TacticLane};
use crate::features::moneyball::comparison::{ComparisonGroup, PositionFamily};
use crate::features::moneyball::league_strength::shifted;
use crate::features::moneyball::role_catalog::definition_for_attribute_role;
use crate::features::moneyball::role_score::{mean_percentile_score, score_role};
use crate::features::scoring::combine::combine_role_scores;

/// A player's percentile of a statistic within a comparison group.
pub(crate) trait GroupPercentiles {
    fn percentile(&self, group: ComparisonGroup, key: &str) -> Option<u8>;
}

impl<F: Fn(ComparisonGroup, &str) -> Option<u8>> GroupPercentiles for F {
    fn percentile(&self, group: ComparisonGroup, key: &str) -> Option<u8> {
        self(group, key)
    }
}

pub(super) fn phase_fit_score(
    score: Option<u8>,
    player_foot: &str,
    positions: &BTreeMap<String, Option<i64>>,
    position: &str,
    preferred_foot: &str,
    foot_preference: &str,
) -> Option<u8> {
    let score = score?;
    let familiarity = suitable_familiarity(positions, position)?;
    let foot_penalty = foot_penalty(player_foot, preferred_foot, foot_preference)?;
    Some(adjust_score(
        score,
        foot_penalty + familiarity_penalty(familiarity),
    ))
}

pub(crate) fn lane_fit_score(
    score: Option<u8>,
    player_foot: &str,
    positions: &BTreeMap<String, Option<i64>>,
    lane: &TacticLane,
) -> Option<u8> {
    let ip_familiarity = suitable_familiarity(positions, &lane.ip_position)?;
    let oop_familiarity = suitable_familiarity(positions, &lane.oop_position)?;
    let score = score?;
    let foot_penalty = foot_penalty(player_foot, &lane.preferred_foot, &lane.foot_preference)?;
    Some(adjust_score(
        score,
        foot_penalty + familiarity_penalty(ip_familiarity) + familiarity_penalty(oop_familiarity),
    ))
}

/// Whether Optimize holds a player's position familiarity against him.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PositionRule {
    /// He can fill only the lanes whose positions he can play, and loses points for a
    /// position he is less familiar with.
    Familiarity,
    /// He can fill any lane on his role scores and preferred foot alone, except that
    /// goalkeepers and outfield players never trade places.
    AnyPosition,
}

impl PositionRule {
    /// The player's fit score in the lane, or `None` when he cannot fill it.
    pub(super) fn lane_score(
        self,
        score: Option<u8>,
        player_foot: &str,
        positions: &BTreeMap<String, Option<i64>>,
        lane: &TacticLane,
    ) -> Option<u8> {
        match self {
            Self::Familiarity => lane_fit_score(score, player_foot, positions, lane),
            Self::AnyPosition => {
                let goalkeeper = suitable_familiarity(positions, "GK").is_some();
                if goalkeeper != is_goalkeeper_lane(lane) {
                    return None;
                }
                let foot_penalty =
                    foot_penalty(player_foot, &lane.preferred_foot, &lane.foot_preference)?;
                Some(adjust_score(score?, foot_penalty))
            }
        }
    }

    /// The player's fit score in the lane now and at his potential, from his current IP and
    /// OOP role scores and then his potential ones, or `None` when he cannot fill it. A lane
    /// without a potential score promises no growth: his potential there is his score now.
    pub(crate) fn lane_outlook(
        self,
        [ip_now, oop_now, ip_potential, oop_potential]: [Option<u8>; 4],
        player_foot: &str,
        positions: &BTreeMap<String, Option<i64>>,
        lane: &TacticLane,
    ) -> Option<(u8, u8)> {
        let fit = |ip_score, oop_score| {
            self.lane_score(
                combine_role_scores(ip_score, oop_score, lane.ip_weight),
                player_foot,
                positions,
                lane,
            )
        };
        let current = fit(ip_now, oop_now)?;
        Some((current, fit(ip_potential, oop_potential).unwrap_or(current)))
    }
}

pub(super) fn is_goalkeeper_lane(lane: &TacticLane) -> bool {
    base_position(&lane.ip_position) == "GK"
}

pub(crate) fn tactic_adjusted_score(
    ip_score: Option<u8>,
    oop_score: Option<u8>,
    ip_weight: f64,
    player_foot: &str,
    positions: &BTreeMap<String, Option<i64>>,
    lane: &TacticLane,
) -> Option<u8> {
    let blended = combine_role_scores(ip_score, oop_score, ip_weight)?;
    lane_fit_score(Some(blended), player_foot, positions, lane)
}

/// A slot's Moneyball role score from a player's percentiles: the Moneyball definitions of
/// the slot's IP and OOP roles, each ranked within its own family, blended by the slot's IP
/// weight and adjusted for fit. No score when either role has no Moneyball definition at its
/// position.
pub(crate) fn moneyball_roles_lane_score(
    percentiles: &impl GroupPercentiles,
    player_foot: &str,
    positions: &BTreeMap<String, Option<i64>>,
    lane: &TacticLane,
    league_shift: i16,
) -> Option<u8> {
    if !plays_lane(positions, lane) {
        return None;
    }
    let role_score = |role_id: &str, position: &str| {
        definition_for_attribute_role(role_id, base_position(position)).map(|definition| {
            let group =
                ComparisonGroup::family(PositionFamily::from_id(&definition.position_family)?);
            score_role(definition, &|key: &str| percentiles.percentile(group, key))
                .map(|role| shifted(role.score, league_shift))
        })
    };
    let ip_score = role_score(&lane.ip_role_id, &lane.ip_position)?;
    let oop_score = role_score(&lane.oop_role_id, &lane.oop_position)?;
    tactic_adjusted_score(
        ip_score,
        oop_score,
        lane.ip_weight,
        player_foot,
        positions,
        lane,
    )
}

/// A slot's custom Moneyball score: the equal-weight mean of its chosen metrics' percentiles
/// within the slot's group, moved by the player's league shift and adjusted for fit without
/// the IP/OOP blend.
pub(crate) fn custom_metrics_lane_score(
    percentiles: &impl GroupPercentiles,
    player_foot: &str,
    positions: &BTreeMap<String, Option<i64>>,
    lane: &TacticLane,
    league_shift: i16,
) -> Option<u8> {
    if !plays_lane(positions, lane) {
        return None;
    }
    let group = slot_group(lane)?;
    lane_fit_score(
        mean_percentile_score(&lane.custom_metric_keys, &|key: &str| {
            percentiles.percentile(group, key)
        })
        .map(|score| shifted(score, league_shift)),
        player_foot,
        positions,
        lane,
    )
}

/// The statistics a slot's Moneyball score reads: its chosen metrics (`custom_metrics_lane_score`)
/// or, when it has none, those of its roles' Moneyball definitions (`moneyball_roles_lane_score`).
pub(crate) fn lane_statistic_keys(lane: &TacticLane) -> Vec<String> {
    if !lane.custom_metric_keys.is_empty() {
        return lane.custom_metric_keys.clone();
    }
    [
        (lane.ip_role_id.as_str(), lane.ip_position.as_str()),
        (lane.oop_role_id.as_str(), lane.oop_position.as_str()),
    ]
    .into_iter()
    .filter_map(|(role_id, position)| {
        definition_for_attribute_role(role_id, base_position(position))
    })
    .flat_map(|definition| definition.metrics.iter().map(|metric| metric.key.clone()))
    .collect()
}

/// The peers a slot's custom metrics and recruitment filters rank a player among: the
/// families of its two positions. `None` for a position without a family (the sweeper).
pub(crate) fn slot_group(lane: &TacticLane) -> Option<ComparisonGroup> {
    ComparisonGroup::slot(
        base_position(&lane.ip_position),
        base_position(&lane.oop_position),
    )
}

/// Whether the player can play both of the lane's positions, without which he has no score
/// there. The Moneyball lane scores ask first, because most players cannot play most lanes
/// and scoring a role from percentiles is the costly part.
pub(super) fn plays_lane(positions: &BTreeMap<String, Option<i64>>, lane: &TacticLane) -> bool {
    suitable_familiarity(positions, &lane.ip_position).is_some()
        && suitable_familiarity(positions, &lane.oop_position).is_some()
}

/// How a player's positions suit a lane.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum PositionFit {
    /// Accomplished in the lane's position in both phases.
    Suited,
    /// Playable, but marked down for a position he is less familiar with.
    Unfamiliar,
    /// Cannot play one of the lane's positions, so Optimize places him there only under
    /// [`PositionRule::AnyPosition`].
    Unsuited,
}

impl PositionFit {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Suited => "suited",
            Self::Unfamiliar => "unfamiliar",
            Self::Unsuited => "unsuited",
        }
    }
}

/// How a player's preferred foot suits a lane.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum FootFit {
    Matches,
    /// Marked down for the wrong foot.
    Mismatch,
    /// The lane takes only its preferred foot, so Optimize never places him there.
    Excluded,
}

impl FootFit {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Matches => "matches",
            Self::Mismatch => "mismatch",
            Self::Excluded => "excluded",
        }
    }
}

pub(super) fn lane_position_fit(
    positions: &BTreeMap<String, Option<i64>>,
    lane: &TacticLane,
) -> PositionFit {
    match (
        suitable_familiarity(positions, &lane.ip_position),
        suitable_familiarity(positions, &lane.oop_position),
    ) {
        (Some(ip), Some(oop)) if familiarity_penalty(ip) + familiarity_penalty(oop) == 0 => {
            PositionFit::Suited
        }
        (Some(_), Some(_)) => PositionFit::Unfamiliar,
        _ => PositionFit::Unsuited,
    }
}

pub(super) fn lane_foot_fit(player_foot: &str, lane: &TacticLane) -> FootFit {
    match foot_penalty(player_foot, &lane.preferred_foot, &lane.foot_preference) {
        Some(0) => FootFit::Matches,
        Some(_) => FootFit::Mismatch,
        None => FootFit::Excluded,
    }
}

pub(super) fn foot_matches(player_foot: &str, preferred_foot: &str) -> bool {
    match preferred_foot {
        "any" => true,
        "left" => matches!(player_foot, "left" | "either"),
        "right" => matches!(player_foot, "right" | "either"),
        "both" => player_foot == "either",
        _ => false,
    }
}

/// The familiarity from which a position costs a player nothing.
pub(crate) const FULL_FAMILIARITY: i64 = 15;

/// The player's familiarity with a placement's position, however low.
pub(super) fn position_familiarity(
    positions: &BTreeMap<String, Option<i64>>,
    position: &str,
) -> Option<i64> {
    positions.get(base_position(position)).copied().flatten()
}

fn suitable_familiarity(positions: &BTreeMap<String, Option<i64>>, position: &str) -> Option<i64> {
    position_familiarity(positions, position).filter(|familiarity| *familiarity >= 12)
}

fn foot_penalty(player_foot: &str, preferred_foot: &str, foot_preference: &str) -> Option<u8> {
    if foot_matches(player_foot, preferred_foot) {
        Some(0)
    } else if foot_preference == "strict" {
        None
    } else {
        Some(5)
    }
}

fn familiarity_penalty(familiarity: i64) -> u8 {
    u8::from(familiarity < FULL_FAMILIARITY) * 5
}

fn adjust_score(score: u8, penalty: u8) -> u8 {
    score.saturating_sub(penalty)
}
