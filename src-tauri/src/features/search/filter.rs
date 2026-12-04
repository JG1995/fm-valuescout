use std::collections::BTreeMap;

use rusqlite::types::Value;

use crate::features::moneyball::{is_moneyball_statistic_key, is_save_unavailable_statistic_key};
use crate::features::player_metrics::compact::{
    player_current_column, player_potential_column, PLAYER_METRICS_ALIAS,
};
use crate::features::player_metrics::resolver::{
    attribute_key, catalog_role_id, hidden_attribute_key, moneyball_context_column,
    moneyball_context_sql, moneyball_statistic_sql, parse_moneyball_role_id, personality_key,
    ClubDnaSqlBindings, POSITION_KEYS,
};

use super::realistic_signing;

/// Maximum filter rules accepted at the trust boundary.
pub const MAX_FILTER_RULES: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CombineMode {
    And,
    Or,
}

impl CombineMode {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "and" => Ok(Self::And),
            "or" => Ok(Self::Or),
            _ => Err(format!("unknown filter combine mode: {value}")),
        }
    }

    fn sql_keyword(self) -> &'static str {
        match self {
            Self::And => "AND",
            Self::Or => "OR",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct FilterRule {
    pub field: String,
    pub op: String,
    pub value: FilterValue,
}

#[derive(Debug, Clone, PartialEq)]
pub enum FilterValue {
    Text(String),
    Integer(i64),
    Real(f64),
    Bool(bool),
    /// `[min, max]` for `between`, or the choices for `in` / `not_in`.
    List(Vec<FilterValue>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct FilterAst {
    pub combine: CombineMode,
    pub rules: Vec<FilterRule>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CompiledFilter {
    pub sql: String,
    pub params: Vec<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum FieldKind {
    String {
        column: &'static str,
        case_insensitive: bool,
    },
    Integer {
        column: &'static str,
        nullable: bool,
    },
    Boolean {
        column: &'static str,
    },
    Enum {
        column: &'static str,
        allowed: &'static [&'static str],
    },
    /// Integer in a JSON object column (`attributes_json`, etc.).
    JsonInteger {
        column: &'static str,
        key: String,
    },
    /// String list JSON array (`nationalities_json`) — any element may match.
    StringList {
        column: &'static str,
    },
    /// Positive position familiarity / exact key match against `positions_json`.
    PositionPresence,
    /// Integer score from the one compact `player_role_metrics` row for a catalog `role_id`.
    RoleScore {
        role_id: String,
    },
    /// Cached projected score for a catalog `role_id`.
    PotentialRoleScore {
        role_id: String,
    },
    ClubDnaScore,
    MoneyballReal {
        key: String,
    },
    MoneyballRoleScore,
    MoneyballInteger {
        column: &'static str,
    },
    /// Whether the managed club could sign the player; see `realistic_signing`.
    RealisticSigning,
}

/// Unique potential role ids from an AST, in first-seen order.
pub fn potential_role_ids_from_ast(ast: &FilterAst) -> Result<Vec<String>, String> {
    let mut role_ids = Vec::new();
    for rule in &ast.rules {
        let Some(role_id) = rule.field.strip_prefix("potential_role.") else {
            continue;
        };
        let role_id = catalog_role_id(role_id)?;
        if !role_ids.iter().any(|existing| existing == role_id) {
            role_ids.push(role_id.to_string());
        }
    }
    Ok(role_ids)
}

/// Unique current role ids from an AST, in first-seen order.
pub fn current_role_ids_from_ast(ast: &FilterAst) -> Result<Vec<String>, String> {
    let mut role_ids = Vec::new();
    for rule in &ast.rules {
        let Some(role_id) = rule.field.strip_prefix("role.") else {
            continue;
        };
        let role_id = catalog_role_id(role_id)?;
        if !role_ids.iter().any(|existing| existing == role_id) {
            role_ids.push(role_id.to_string());
        }
    }
    Ok(role_ids)
}

pub fn moneyball_role_ids_from_ast(ast: &FilterAst) -> Result<Vec<String>, String> {
    let mut role_ids = Vec::new();
    for rule in &ast.rules {
        let Some(role_id) = parse_moneyball_role_id(&rule.field, true)? else {
            continue;
        };
        if !role_ids.iter().any(|existing| existing == &role_id) {
            role_ids.push(role_id);
        }
    }
    Ok(role_ids)
}

/// The statistic key of a rule that compares a Moneyball statistic's 0–100
/// percentile within the table's comparison rather than its raw value.
fn moneyball_percentile_key(rule: &FilterRule) -> Option<String> {
    if !matches!(rule.op.as_str(), "pct_gte" | "pct_lte" | "pct_between") {
        return None;
    }
    match resolve_field(&rule.field) {
        Ok(FieldKind::MoneyballReal { key }) => Some(key),
        _ => None,
    }
}

pub fn moneyball_percentile_keys_from_ast(ast: &FilterAst) -> Vec<String> {
    let mut keys = Vec::new();
    for key in ast.rules.iter().filter_map(moneyball_percentile_key) {
        if !keys.contains(&key) {
            keys.push(key);
        }
    }
    keys
}

/// Role and percentile rules depend on the scored comparison cohort, so they
/// run in Rust after that cohort is loaded instead of compiling to SQL.
fn is_post_cohort_rule(rule: &FilterRule) -> Result<bool, String> {
    Ok(parse_moneyball_role_id(&rule.field, true)?.is_some()
        || moneyball_percentile_key(rule).is_some())
}

pub fn has_post_cohort_rules(ast: &FilterAst) -> bool {
    ast.rules.iter().any(|rule| {
        rule.field.starts_with("moneyball_role.") || moneyball_percentile_key(rule).is_some()
    })
}

pub fn without_post_cohort_rules(ast: &FilterAst) -> Result<Option<FilterAst>, String> {
    let mut rules = Vec::with_capacity(ast.rules.len());
    for rule in &ast.rules {
        if is_post_cohort_rule(rule)? {
            continue;
        }
        rules.push(rule.clone());
    }
    Ok((!rules.is_empty()).then_some(FilterAst {
        combine: ast.combine,
        rules,
    }))
}

pub fn post_cohort_rules_match(
    ast: &FilterAst,
    scores: &BTreeMap<String, Option<u8>>,
    percentiles: &BTreeMap<String, Option<u8>>,
) -> Result<bool, String> {
    let mut matches = Vec::new();
    for rule in &ast.rules {
        if let Some(key) = moneyball_percentile_key(rule) {
            let op = rule.op.trim_start_matches("pct_");
            let percentile = percentiles.get(&key).copied().flatten().map(f64::from);
            matches.push(number_matches(percentile, op, &rule.value, value_as_real)?);
            continue;
        }
        let Some(role_id) = parse_moneyball_role_id(&rule.field, true)? else {
            continue;
        };
        let score = scores.get(&role_id).copied().flatten().map(f64::from);
        matches.push(number_matches(
            score,
            &rule.op,
            &rule.value,
            |value| match value {
                FilterValue::Integer(number) => Ok(*number as f64),
                _ => Err("expected integer filter value".to_string()),
            },
        )?);
    }

    Ok(match ast.combine {
        CombineMode::And => matches.into_iter().all(|matches_rule| matches_rule),
        CombineMode::Or => matches.into_iter().any(|matches_rule| matches_rule),
    })
}

/// Whether a post-cohort score passes a numeric operator. The operator and
/// value are validated first, so a missing score never hides a bad rule.
fn number_matches(
    actual: Option<f64>,
    op: &str,
    value: &FilterValue,
    parse: impl Fn(&FilterValue) -> Result<f64, String>,
) -> Result<bool, String> {
    let (low, high) = if op == "between" {
        let (low, high) = range_bounds(value)?;
        (parse(low)?, parse(high)?)
    } else {
        let target = parse(value)?;
        (target, target)
    };
    let test: fn(f64, f64, f64) -> bool = match op {
        "gt" => |actual, target, _| actual > target,
        "gte" => |actual, target, _| actual >= target,
        "lt" => |actual, target, _| actual < target,
        "lte" => |actual, target, _| actual <= target,
        "eq" => |actual, target, _| actual == target,
        "neq" => |actual, target, _| actual != target,
        "between" => |actual, low, high| (low..=high).contains(&actual),
        _ => return Err(format!("invalid numeric filter operator: {op}")),
    };
    Ok(actual.is_some_and(|actual| test(actual, low, high)))
}

fn range_bounds(value: &FilterValue) -> Result<(&FilterValue, &FilterValue), String> {
    match value {
        FilterValue::List(bounds) => match bounds.as_slice() {
            [low, high] => Ok((low, high)),
            _ => Err("between needs exactly two bounds".to_string()),
        },
        _ => Err("between needs a [min, max] value".to_string()),
    }
}

fn resolve_position_suitability(field: &str) -> Result<Option<FieldKind>, String> {
    let Some(key) = field.strip_prefix("pos.") else {
        return Ok(None);
    };
    let Some(canonical) = POSITION_KEYS
        .iter()
        .copied()
        .find(|candidate| *candidate == key)
    else {
        return Err(format!("unknown position key: {key}"));
    };
    Ok(Some(FieldKind::JsonInteger {
        column: "positions_json",
        key: canonical.to_string(),
    }))
}

/// Whether a rule reads the season statistics row aliased `moneyball`.
fn reads_season_stats(rule: &FilterRule) -> bool {
    rule.field.starts_with("moneyball.")
}

/// Whether any of the AST's SQL rules reads the season statistics row aliased `moneyball`.
pub fn ast_reads_season_stats(ast: &FilterAst) -> bool {
    ast.rules.iter().any(reads_season_stats)
}

fn resolve_field(field: &str) -> Result<FieldKind, String> {
    match field {
        "name" => Ok(FieldKind::String {
            column: "name",
            case_insensitive: true,
        }),
        "club" => Ok(FieldKind::String {
            column: "current_club",
            case_insensitive: true,
        }),
        "division" => Ok(FieldKind::String {
            column: "division",
            case_insensitive: true,
        }),
        "parent_club" => Ok(FieldKind::String {
            column: "parent_club",
            case_insensitive: true,
        }),
        "age" => Ok(FieldKind::Integer {
            column: "age",
            nullable: true,
        }),
        "ca" => Ok(FieldKind::Integer {
            column: "ca",
            nullable: false,
        }),
        "pa" => Ok(FieldKind::Integer {
            column: "pa",
            nullable: false,
        }),
        "height" => Ok(FieldKind::Integer {
            column: "height_cm",
            nullable: true,
        }),
        "wage" => Ok(FieldKind::Integer {
            column: "weekly_wage_gbp",
            nullable: true,
        }),
        "value" => Ok(FieldKind::Integer {
            column: "market_value_gbp",
            nullable: true,
        }),
        "reputation" => Ok(FieldKind::Integer {
            column: "reputation_current",
            nullable: true,
        }),
        "world_reputation" => Ok(FieldKind::Integer {
            column: "reputation_world",
            nullable: true,
        }),
        "birth_year" => Ok(FieldKind::Integer {
            column: "birth_year",
            nullable: false,
        }),
        "contract_year" => Ok(FieldKind::Integer {
            column: "contract_expiry_year",
            nullable: true,
        }),
        "transfer_listed" => Ok(FieldKind::Boolean {
            column: "transfer_listed",
        }),
        "loan_listed" => Ok(FieldKind::Boolean {
            column: "loan_listed",
        }),
        "not_for_sale" => Ok(FieldKind::Boolean {
            column: "not_for_sale",
        }),
        "set_for_release" => Ok(FieldKind::Boolean {
            column: "set_for_release",
        }),
        "on_loan" => Ok(FieldKind::Boolean { column: "on_loan" }),
        "preferred_foot" => Ok(FieldKind::Enum {
            column: "preferred_foot",
            allowed: &["left", "right", "either"],
        }),
        "team_level" => Ok(FieldKind::Enum {
            column: "team_level",
            allowed: &["senior", "reserve", "youth"],
        }),
        "nationality" => Ok(FieldKind::StringList {
            column: "nationalities_json",
        }),
        "position" => Ok(FieldKind::PositionPresence),
        "club_dna" => Ok(FieldKind::ClubDnaScore),
        "realistic_signing" => Ok(FieldKind::RealisticSigning),
        _ => {
            if let Some(key) = attribute_key(field)? {
                return Ok(FieldKind::JsonInteger {
                    column: "attributes_json",
                    key: key.to_string(),
                });
            }
            if let Some(key) = hidden_attribute_key(field)? {
                return Ok(FieldKind::JsonInteger {
                    column: "hidden_attributes_json",
                    key: key.to_string(),
                });
            }
            if let Some(key) = personality_key(field)? {
                return Ok(FieldKind::JsonInteger {
                    column: "personality_json",
                    key: key.to_string(),
                });
            }
            if let Some(kind) = resolve_position_suitability(field)? {
                return Ok(kind);
            }
            if let Some(kind) = resolve_potential_role_score(field)? {
                return Ok(kind);
            }
            if let Some(kind) = resolve_role_score(field)? {
                return Ok(kind);
            }
            if parse_moneyball_role_id(field, true)?.is_some() {
                return Ok(FieldKind::MoneyballRoleScore);
            }
            if let Some(column) = moneyball_context_column(field) {
                return Ok(FieldKind::MoneyballInteger { column });
            }
            if let Some(key) = field.strip_prefix("moneyball.") {
                if !is_moneyball_statistic_key(key) {
                    return Err(format!("unknown Moneyball metric: {key}"));
                }
                return Ok(FieldKind::MoneyballReal {
                    key: key.to_string(),
                });
            }
            Err(format!("unknown filter field: {field}"))
        }
    }
}

fn resolve_role_score(field: &str) -> Result<Option<FieldKind>, String> {
    let Some(role_id) = field.strip_prefix("role.") else {
        return Ok(None);
    };
    Ok(Some(FieldKind::RoleScore {
        role_id: catalog_role_id(role_id)?.to_string(),
    }))
}

fn resolve_potential_role_score(field: &str) -> Result<Option<FieldKind>, String> {
    let Some(role_id) = field.strip_prefix("potential_role.") else {
        return Ok(None);
    };
    Ok(Some(FieldKind::PotentialRoleScore {
        role_id: catalog_role_id(role_id)?.to_string(),
    }))
}

/// The most rules one tactic slot's recruitment filters hold.
pub const MAX_SLOT_FILTER_RULES: usize = 10;

/// A slot recruitment rule on a Moneyball statistic's 0–100 percentile among the slot's
/// position peers. It runs in Rust once those peers are ranked.
#[derive(Debug, Clone, PartialEq)]
pub struct SlotPercentileRule {
    pub key: String,
    /// `gte`, `lte`, or `between`.
    op: String,
    value: FilterValue,
}

impl SlotPercentileRule {
    /// A player without a percentile, such as one without season statistics, never matches.
    pub fn matches(&self, percentile: Option<u8>) -> bool {
        number_matches(
            percentile.map(f64::from),
            &self.op,
            &self.value,
            value_as_real,
        )
        .unwrap_or(false)
    }
}

/// One slot's recruitment filters, split by where each rule runs. All of them must match.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct SlotFilterPlan {
    /// The other rules, as SQL over `players`, the compact role metrics row
    /// (`PLAYER_METRICS_ALIAS`), and the season statistics row (`moneyball`).
    pub sql: Option<CompiledFilter>,
    pub percentile_rules: Vec<SlotPercentileRule>,
    /// Whether `sql` reads `PLAYER_METRICS_ALIAS`.
    pub uses_role_scores: bool,
    /// Whether `sql` reads `moneyball`.
    pub uses_season_stats: bool,
}

/// The fields a tactic slot's recruitment filters accept: General Search's fields except the
/// ones that need a query identity or a scored cohort, plus Moneyball playing time and
/// statistics.
fn resolve_slot_field(field: &str) -> Result<FieldKind, String> {
    if let Some(column) = moneyball_context_column(field) {
        return Ok(FieldKind::MoneyballInteger { column });
    }
    if let Some(key) = field.strip_prefix("moneyball.") {
        if !is_moneyball_statistic_key(key) || is_save_unavailable_statistic_key(key) {
            return Err(format!("unknown Moneyball metric: {key}"));
        }
        return Ok(FieldKind::MoneyballReal {
            key: key.to_string(),
        });
    }
    match resolve_field(field)? {
        FieldKind::ClubDnaScore
        | FieldKind::RealisticSigning
        | FieldKind::PotentialRoleScore { .. }
        | FieldKind::MoneyballRoleScore => Err(format!("{field} cannot filter a tactic slot")),
        kind => Ok(kind),
    }
}

/// Validates and compiles one slot's recruitment filters. SQL placeholders start at
/// `start_index`.
pub fn compile_slot_filters(
    rules: &[FilterRule],
    start_index: usize,
) -> Result<SlotFilterPlan, String> {
    if rules.len() > MAX_SLOT_FILTER_RULES {
        return Err(format!(
            "a slot can have at most {MAX_SLOT_FILTER_RULES} recruitment filters"
        ));
    }
    let mut plan = SlotFilterPlan::default();
    let mut clauses = Vec::new();
    let mut params = Vec::new();
    let mut next_index = start_index;
    for rule in rules {
        let kind = resolve_slot_field(&rule.field)?;
        if let Some(op) = rule.op.strip_prefix("pct_") {
            let FieldKind::MoneyballReal { key } = kind else {
                return Err(format!("{} has no percentile", rule.field));
            };
            validate_percentile_bounds(op, &rule.value)?;
            plan.percentile_rules.push(SlotPercentileRule {
                key,
                op: op.to_string(),
                value: rule.value.clone(),
            });
            continue;
        }
        plan.uses_role_scores |= matches!(kind, FieldKind::RoleScore { .. });
        plan.uses_season_stats |= matches!(
            kind,
            FieldKind::MoneyballReal { .. } | FieldKind::MoneyballInteger { .. }
        );
        let (clause, rule_params) =
            compile_rule(kind, &rule.op, &rule.value, &mut next_index, None)?;
        clauses.push(clause);
        params.extend(rule_params);
    }
    if !clauses.is_empty() {
        plan.sql = Some(CompiledFilter {
            sql: format!("({})", clauses.join(" AND ")),
            params,
        });
    }
    Ok(plan)
}

fn validate_percentile_bounds(op: &str, value: &FilterValue) -> Result<(), String> {
    let (low, high) = if op == "between" {
        let (low, high) = range_bounds(value)?;
        (value_as_real(low)?, value_as_real(high)?)
    } else if matches!(op, "gte" | "lte") {
        let bound = value_as_real(value)?;
        (bound, bound)
    } else {
        return Err(format!("invalid percentile filter operator: pct_{op}"));
    };
    if !(0.0..=100.0).contains(&low) || !(0.0..=100.0).contains(&high) || low > high {
        return Err("a percentile filter needs bounds from 0 to 100, lowest first".to_string());
    }
    Ok(())
}

pub fn filter_value_from_json(value: serde_json::Value) -> Result<FilterValue, String> {
    match value {
        serde_json::Value::String(text) => Ok(FilterValue::Text(text)),
        serde_json::Value::Number(number) => number
            .as_i64()
            .map(FilterValue::Integer)
            .or_else(|| {
                number
                    .as_f64()
                    .filter(|value| value.is_finite())
                    .map(FilterValue::Real)
            })
            .ok_or_else(|| "filter value number out of range".to_string()),
        serde_json::Value::Bool(value) => Ok(FilterValue::Bool(value)),
        serde_json::Value::Array(items) => items
            .into_iter()
            .map(|item| match item {
                serde_json::Value::Array(_) => Err("filter lists cannot be nested".to_string()),
                item => filter_value_from_json(item),
            })
            .collect::<Result<Vec<_>, _>>()
            .map(FilterValue::List),
        serde_json::Value::Null => Err("filter value cannot be null".to_string()),
        serde_json::Value::Object(_) => {
            Err("filter value must be a string, number, boolean, or list".to_string())
        }
    }
}

pub fn parse_filter_ast(
    rules: Vec<FilterRule>,
    combine: Option<&str>,
) -> Result<FilterAst, String> {
    if rules.len() > MAX_FILTER_RULES {
        return Err(format!(
            "filter rule count exceeds maximum of {}",
            MAX_FILTER_RULES
        ));
    }

    let combine = match combine {
        None => CombineMode::And,
        Some(value) => CombineMode::parse(value)?,
    };

    Ok(FilterAst { combine, rules })
}

/// Compiles the AST's rules to SQL over `players`, the compact role metrics row
/// (`PLAYER_METRICS_ALIAS`), and the season statistics row (`moneyball`).
pub fn compile_filters(ast: &FilterAst, start_index: usize) -> Result<CompiledFilter, String> {
    compile_filters_internal(ast, start_index, None)
}

pub fn compile_filters_with_club_dna(
    ast: &FilterAst,
    start_index: usize,
    club_dna_bindings: ClubDnaSqlBindings,
) -> Result<CompiledFilter, String> {
    compile_filters_internal(ast, start_index, Some(club_dna_bindings))
}

fn compile_filters_internal(
    ast: &FilterAst,
    start_index: usize,
    club_dna_bindings: Option<ClubDnaSqlBindings>,
) -> Result<CompiledFilter, String> {
    if ast.rules.is_empty() {
        return Ok(CompiledFilter {
            sql: String::new(),
            params: Vec::new(),
        });
    }

    let mut clauses = Vec::with_capacity(ast.rules.len());
    let mut params = Vec::new();
    let mut next_index = start_index;

    for rule in &ast.rules {
        let field_kind = resolve_field(&rule.field)?;
        let (clause, rule_params) = compile_rule(
            field_kind,
            &rule.op,
            &rule.value,
            &mut next_index,
            club_dna_bindings,
        )?;
        clauses.push(clause);
        params.extend(rule_params);
    }

    let joined = clauses.join(&format!(" {} ", ast.combine.sql_keyword()));
    Ok(CompiledFilter {
        sql: format!("({joined})"),
        params,
    })
}

fn compile_rule(
    field: FieldKind,
    op: &str,
    value: &FilterValue,
    next_index: &mut usize,
    club_dna_bindings: Option<ClubDnaSqlBindings>,
) -> Result<(String, Vec<Value>), String> {
    match field {
        FieldKind::String {
            column,
            case_insensitive,
        } => compile_string_rule(column, case_insensitive, op, value, next_index),
        FieldKind::Integer { column, nullable } => {
            compile_integer_rule(column, nullable, op, value, next_index)
        }
        FieldKind::Boolean { column } => compile_boolean_rule(column, op, value, next_index),
        FieldKind::Enum { column, allowed } => {
            compile_enum_rule(column, allowed, op, value, next_index)
        }
        FieldKind::JsonInteger { column, key } => {
            compile_json_integer_rule(column, &key, op, value, next_index)
        }
        FieldKind::StringList { column } => compile_string_list_rule(column, op, value, next_index),
        FieldKind::PositionPresence => compile_position_presence_rule(op, value),
        FieldKind::RoleScore { role_id } => {
            compile_role_score_rule(&role_id, op, value, next_index)
        }
        FieldKind::PotentialRoleScore { role_id } => {
            compile_potential_role_score_rule(&role_id, op, value, next_index)
        }
        FieldKind::ClubDnaScore => compile_club_dna_score_rule(
            op,
            value,
            next_index,
            club_dna_bindings
                .ok_or_else(|| "Club DNA query identity is unavailable".to_string())?,
        ),
        FieldKind::MoneyballReal { key } => {
            compile_moneyball_real_rule(&key, op, value, next_index)
        }
        FieldKind::MoneyballRoleScore => Err(
            "Moneyball role filters must be evaluated after the comparison cohort is scored"
                .to_string(),
        ),
        FieldKind::MoneyballInteger { column } => compare_number(
            &moneyball_context_sql(column),
            op,
            value,
            next_index,
            integer_param,
        ),
        FieldKind::RealisticSigning => compile_realistic_signing_rule(op, value),
    }
}

/// `{expr} {op} ?n` for a numeric operator, or `{expr} BETWEEN ?n AND ?m`.
/// `param` binds each bound as an integer or real SQL value.
fn compare_number(
    expr: &str,
    op: &str,
    value: &FilterValue,
    next_index: &mut usize,
    param: fn(&FilterValue) -> Result<Value, String>,
) -> Result<(String, Vec<Value>), String> {
    if op == "between" {
        let (low, high) = range_bounds(value)?;
        let params = vec![param(low)?, param(high)?];
        let low = next_placeholder(next_index);
        let high = next_placeholder(next_index);
        return Ok((format!("{expr} BETWEEN {low} AND {high}"), params));
    }
    let compare = match op {
        "gt" => ">",
        "gte" => ">=",
        "lt" => "<",
        "lte" => "<=",
        "eq" => "=",
        "neq" => "!=",
        _ => return Err(format!("invalid numeric filter operator: {op}")),
    };
    let bound = param(value)?;
    let placeholder = next_placeholder(next_index);
    Ok((format!("{expr} {compare} {placeholder}"), vec![bound]))
}

fn integer_param(value: &FilterValue) -> Result<Value, String> {
    value_as_integer(value).map(Value::Integer)
}

fn real_param(value: &FilterValue) -> Result<Value, String> {
    value_as_real(value).map(Value::Real)
}

fn compile_role_score_rule(
    role_id: &str,
    op: &str,
    value: &FilterValue,
    next_index: &mut usize,
) -> Result<(String, Vec<Value>), String> {
    let column = player_current_column(role_id)?;
    let expr = format!("{PLAYER_METRICS_ALIAS}.{column}");
    let (compare, params) = compare_number(&expr, op, value, next_index, integer_param)?;
    Ok((format!("({compare} AND {expr} IS NOT NULL)"), params))
}

fn compile_club_dna_score_rule(
    op: &str,
    value: &FilterValue,
    next_index: &mut usize,
    bindings: ClubDnaSqlBindings,
) -> Result<(String, Vec<Value>), String> {
    let (compare, params) = compare_number("cds.score", op, value, next_index, integer_param)?;
    let clause = format!(
        "EXISTS (SELECT 1 FROM club_dna_scores cds WHERE cds.snapshot_id = players.snapshot_id AND cds.uid = players.uid AND cds.definition_version = ?{} AND cds.score_model_version = ?{} AND cds.score IS NOT NULL AND {compare})",
        bindings.definition_version, bindings.score_model_version,
    );
    Ok((clause, params))
}

fn compile_potential_role_score_rule(
    role_id: &str,
    op: &str,
    value: &FilterValue,
    next_index: &mut usize,
) -> Result<(String, Vec<Value>), String> {
    let column = player_potential_column(role_id)?;
    let expr = format!("{PLAYER_METRICS_ALIAS}.{column}");
    let (compare, params) = compare_number(&expr, op, value, next_index, integer_param)?;
    Ok((format!("({compare} AND {expr} IS NOT NULL)"), params))
}

fn json_extract_expr(column: &str, key: &str) -> String {
    // Key is validated alphanumeric — safe to embed in the JSON path literal.
    format!("json_extract({column}, '$.{key}')")
}

fn compile_json_integer_rule(
    column: &str,
    key: &str,
    op: &str,
    value: &FilterValue,
    next_index: &mut usize,
) -> Result<(String, Vec<Value>), String> {
    let extract = json_extract_expr(column, key);
    let (compare, params) = compare_number(&extract, op, value, next_index, integer_param)?;
    Ok((format!("({compare} AND {extract} IS NOT NULL)"), params))
}

fn compile_moneyball_real_rule(
    key: &str,
    op: &str,
    value: &FilterValue,
    next_index: &mut usize,
) -> Result<(String, Vec<Value>), String> {
    let extract = moneyball_statistic_sql(key);
    let (compare, params) = compare_number(&extract, op, value, next_index, real_param)?;
    Ok((format!("({compare} AND {extract} IS NOT NULL)"), params))
}

fn compile_string_list_rule(
    column: &str,
    op: &str,
    value: &FilterValue,
    next_index: &mut usize,
) -> Result<(String, Vec<Value>), String> {
    if matches!(op, "in" | "not_in") {
        let choices = value_as_text_list(value)?;
        let placeholders = choices
            .iter()
            .map(|_| next_placeholder(next_index))
            .collect::<Vec<_>>()
            .join(", ");
        let negation = if op == "in" { "" } else { "NOT " };
        return Ok((
            format!(
                "{negation}EXISTS (SELECT 1 FROM json_each({column}) AS n WHERE typeof(n.value) = 'text' AND n.value COLLATE NOCASE IN ({placeholders}))"
            ),
            choices.into_iter().map(Value::Text).collect(),
        ));
    }
    let text = value_as_text(value)?;
    let placeholder = next_placeholder(next_index);

    let (exists_op, bound) = match op {
        "contains" => (
            format!(
                "EXISTS (SELECT 1 FROM json_each({column}) AS n WHERE typeof(n.value) = 'text' AND n.value LIKE {placeholder} ESCAPE '\\' COLLATE NOCASE)"
            ),
            Value::Text(format!("%{}%", escape_like(&text))),
        ),
        "not_contains" => (
            format!(
                "NOT EXISTS (SELECT 1 FROM json_each({column}) AS n WHERE typeof(n.value) = 'text' AND n.value LIKE {placeholder} ESCAPE '\\' COLLATE NOCASE)"
            ),
            Value::Text(format!("%{}%", escape_like(&text))),
        ),
        "is" => (
            format!(
                "EXISTS (SELECT 1 FROM json_each({column}) AS n WHERE typeof(n.value) = 'text' AND n.value = {placeholder} COLLATE NOCASE)"
            ),
            Value::Text(text),
        ),
        "is_not" => (
            format!(
                "NOT EXISTS (SELECT 1 FROM json_each({column}) AS n WHERE typeof(n.value) = 'text' AND n.value = {placeholder} COLLATE NOCASE)"
            ),
            Value::Text(text),
        ),
        _ => return Err(format!("invalid string filter operator: {op}")),
    };

    Ok((exists_op, vec![bound]))
}

fn compile_position_presence_rule(
    op: &str,
    value: &FilterValue,
) -> Result<(String, Vec<Value>), String> {
    // Position filters are exact key matches — never substring LIKE (MC must not match AMC).
    // FM rates every position from 1, so only familiarity 15+ counts; lower, null, and
    // missing values do not.
    let present = |text: &str| -> Result<String, String> {
        let Some(canonical) = POSITION_KEYS
            .iter()
            .copied()
            .find(|candidate| candidate.eq_ignore_ascii_case(text))
        else {
            return Err(format!("unknown position key: {text}"));
        };
        let extract = json_extract_expr("positions_json", canonical);
        Ok(format!(
            "COALESCE(json_type(positions_json, '$.{canonical}') = 'integer' AND {extract} >= 15, 0)"
        ))
    };
    let clause = match op {
        "is" | "contains" => present(&value_as_text(value)?)?,
        "is_not" | "not_contains" => format!("NOT ({})", present(&value_as_text(value)?)?),
        "in" | "not_in" => {
            let any = value_as_text_list(value)?
                .iter()
                .map(|text| present(text))
                .collect::<Result<Vec<_>, _>>()?
                .join(" OR ");
            if op == "in" {
                format!("({any})")
            } else {
                format!("NOT ({any})")
            }
        }
        _ => return Err(format!("invalid string filter operator: {op}")),
    };
    Ok((clause, Vec::new()))
}

fn compile_string_rule(
    column: &str,
    case_insensitive: bool,
    op: &str,
    value: &FilterValue,
    next_index: &mut usize,
) -> Result<(String, Vec<Value>), String> {
    let text = value_as_text(value)?;
    let placeholder = next_placeholder(next_index);

    let clause = match op {
        "contains" => {
            if case_insensitive {
                format!("{column} LIKE {placeholder} ESCAPE '\\' COLLATE NOCASE")
            } else {
                format!("{column} LIKE {placeholder} ESCAPE '\\'")
            }
        }
        "not_contains" => {
            if case_insensitive {
                format!("({column} NOT LIKE {placeholder} ESCAPE '\\' COLLATE NOCASE AND {column} IS NOT NULL)")
            } else {
                format!("({column} NOT LIKE {placeholder} ESCAPE '\\' AND {column} IS NOT NULL)")
            }
        }
        "is" => {
            if case_insensitive {
                format!("({column} = {placeholder} COLLATE NOCASE AND {column} IS NOT NULL)")
            } else {
                format!("({column} = {placeholder} AND {column} IS NOT NULL)")
            }
        }
        "is_not" => {
            if case_insensitive {
                format!("({column} != {placeholder} COLLATE NOCASE AND {column} IS NOT NULL)")
            } else {
                format!("({column} != {placeholder} AND {column} IS NOT NULL)")
            }
        }
        _ => return Err(format!("invalid string filter operator: {op}")),
    };

    let bound = match op {
        "contains" | "not_contains" => Value::Text(format!("%{}%", escape_like(&text))),
        _ => Value::Text(text),
    };

    Ok((clause, vec![bound]))
}

fn compile_integer_rule(
    column: &str,
    nullable: bool,
    op: &str,
    value: &FilterValue,
    next_index: &mut usize,
) -> Result<(String, Vec<Value>), String> {
    let (compare, params) = compare_number(column, op, value, next_index, integer_param)?;
    let clause = if nullable {
        format!("({compare} AND {column} IS NOT NULL)")
    } else {
        compare
    };
    Ok((clause, params))
}

fn compile_boolean_rule(
    column: &str,
    op: &str,
    value: &FilterValue,
    next_index: &mut usize,
) -> Result<(String, Vec<Value>), String> {
    let bool_value = value_as_bool(value)?;
    let placeholder = next_placeholder(next_index);
    let stored = if bool_value { 1 } else { 0 };

    let clause = match op {
        "is" => format!("({column} = {placeholder} AND {column} IS NOT NULL)"),
        "is_not" => format!("({column} != {placeholder} AND {column} IS NOT NULL)"),
        _ => return Err(format!("invalid boolean filter operator: {op}")),
    };

    Ok((clause, vec![Value::Integer(stored)]))
}

/// Binds nothing: the rule reads the managed club from the statement's snapshot parameter.
fn compile_realistic_signing_rule(
    op: &str,
    value: &FilterValue,
) -> Result<(String, Vec<Value>), String> {
    let wanted = match op {
        "is" => value_as_bool(value)?,
        "is_not" => !value_as_bool(value)?,
        _ => return Err(format!("invalid boolean filter operator: {op}")),
    };
    Ok((realistic_signing::clause(wanted), Vec::new()))
}

fn compile_enum_rule(
    column: &str,
    allowed: &[&str],
    op: &str,
    value: &FilterValue,
    next_index: &mut usize,
) -> Result<(String, Vec<Value>), String> {
    let texts = match op {
        "is" | "is_not" => vec![value_as_text(value)?],
        "in" | "not_in" => value_as_text_list(value)?,
        _ => return Err(format!("invalid enum filter operator: {op}")),
    };
    if let Some(text) = texts
        .iter()
        .find(|text| !allowed.iter().any(|candidate| candidate == text))
    {
        return Err(format!("invalid value for {column}: {text}"));
    }

    let placeholders = texts
        .iter()
        .map(|_| next_placeholder(next_index))
        .collect::<Vec<_>>();
    let clause = match op {
        "is" => format!("({column} = {} AND {column} IS NOT NULL)", placeholders[0]),
        "is_not" => format!("({column} != {} AND {column} IS NOT NULL)", placeholders[0]),
        "in" => format!(
            "({column} IN ({}) AND {column} IS NOT NULL)",
            placeholders.join(", ")
        ),
        _ => format!(
            "({column} NOT IN ({}) AND {column} IS NOT NULL)",
            placeholders.join(", ")
        ),
    };

    Ok((clause, texts.into_iter().map(Value::Text).collect()))
}

fn next_placeholder(next_index: &mut usize) -> String {
    let placeholder = format!("?{}", *next_index);
    *next_index += 1;
    placeholder
}

fn value_as_text(value: &FilterValue) -> Result<String, String> {
    match value {
        FilterValue::Text(text) => Ok(text.clone()),
        _ => Err("filter value must be a string".to_string()),
    }
}

/// The non-empty choices of an `in` / `not_in` rule.
fn value_as_text_list(value: &FilterValue) -> Result<Vec<String>, String> {
    let FilterValue::List(items) = value else {
        return Err("filter value must be a list of choices".to_string());
    };
    if items.is_empty() {
        return Err("filter value must list at least one choice".to_string());
    }
    items.iter().map(value_as_text).collect()
}

fn value_as_integer(value: &FilterValue) -> Result<i64, String> {
    match value {
        FilterValue::Integer(number) => Ok(*number),
        FilterValue::Text(text) => text
            .parse::<i64>()
            .map_err(|_| format!("filter value must be an integer: {text}")),
        _ => Err("filter value must be an integer".to_string()),
    }
}

fn value_as_real(value: &FilterValue) -> Result<f64, String> {
    match value {
        FilterValue::Integer(number) => Ok(*number as f64),
        FilterValue::Real(number) if number.is_finite() => Ok(*number),
        FilterValue::Text(text) => text
            .parse::<f64>()
            .ok()
            .filter(|number| number.is_finite())
            .ok_or_else(|| format!("filter value must be a real number: {text}")),
        _ => Err("filter value must be a real number".to_string()),
    }
}

fn value_as_bool(value: &FilterValue) -> Result<bool, String> {
    match value {
        FilterValue::Bool(value) => Ok(*value),
        FilterValue::Text(text) => match text.to_ascii_lowercase().as_str() {
            "true" | "yes" | "1" => Ok(true),
            "false" | "no" | "0" => Ok(false),
            _ => Err(format!("filter value must be a boolean: {text}")),
        },
        FilterValue::Integer(number) => match *number {
            0 => Ok(false),
            1 => Ok(true),
            _ => Err(format!("filter value must be a boolean: {number}")),
        },
        FilterValue::Real(number) => Err(format!("filter value must be a boolean: {number}")),
        FilterValue::List(_) => Err("filter value must be a boolean".to_string()),
    }
}

pub(crate) fn escape_like(input: &str) -> String {
    let mut escaped = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '\\' | '%' | '_' => {
                escaped.push('\\');
                escaped.push(ch);
            }
            _ => escaped.push(ch),
        }
    }
    escaped
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use serde_json::json;

    fn rule(field: &str, op: &str, value: FilterValue) -> FilterRule {
        FilterRule {
            field: field.to_string(),
            op: op.to_string(),
            value,
        }
    }

    #[test]
    fn rejects_more_than_max_filter_rules() {
        let rules = (0..=MAX_FILTER_RULES)
            .map(|i| rule("ca", "gt", FilterValue::Integer(i as i64)))
            .collect::<Vec<_>>();

        let error = parse_filter_ast(rules, None).expect_err("cap");
        assert!(error.contains("filter rule count exceeds maximum"));
    }

    #[test]
    fn parses_json_arrays_as_list_values() {
        assert_eq!(
            filter_value_from_json(json!([18, 23])),
            Ok(FilterValue::List(vec![
                FilterValue::Integer(18),
                FilterValue::Integer(23)
            ]))
        );
        assert!(filter_value_from_json(json!([[1]])).is_err());
    }

    #[test]
    fn compiles_inclusive_and_range_numeric_operators() {
        let compile = |field: &str, op: &str, value: FilterValue| {
            let ast = parse_filter_ast(vec![rule(field, op, value)], None).expect("parse");
            compile_filters(&ast, 1).expect("compile")
        };

        let ca = compile("ca", "gte", FilterValue::Integer(140));
        assert_eq!(ca.sql, "(ca >= ?1)");
        assert_eq!(ca.params, vec![Value::Integer(140)]);

        let age = compile(
            "age",
            "between",
            FilterValue::List(vec![FilterValue::Integer(18), FilterValue::Integer(23)]),
        );
        assert_eq!(age.sql, "((age BETWEEN ?1 AND ?2 AND age IS NOT NULL))");
        assert_eq!(age.params, vec![Value::Integer(18), Value::Integer(23)]);

        let pace = compile("attr.Pace", "lte", FilterValue::Integer(12));
        assert!(pace
            .sql
            .contains("json_extract(attributes_json, '$.Pace') <= ?1"));

        let xa = compile(
            "moneyball.xa_per_90",
            "between",
            FilterValue::List(vec![FilterValue::Real(0.2), FilterValue::Real(0.4)]),
        );
        assert!(xa.sql.contains("BETWEEN ?1 AND ?2"));
        assert_eq!(xa.params, vec![Value::Real(0.2), Value::Real(0.4)]);

        let one_bound = parse_filter_ast(
            vec![rule(
                "ca",
                "between",
                FilterValue::List(vec![FilterValue::Integer(1)]),
            )],
            None,
        )
        .expect("parse");
        assert!(compile_filters(&one_bound, 1).is_err());
    }

    #[test]
    fn compiles_any_of_choices_for_enums_and_positions() {
        let texts = |values: &[&str]| {
            FilterValue::List(
                values
                    .iter()
                    .map(|value| FilterValue::Text((*value).to_string()))
                    .collect(),
            )
        };
        let compile = |field: &str, op: &str, value: FilterValue| {
            let ast = parse_filter_ast(vec![rule(field, op, value)], None).expect("parse");
            compile_filters(&ast, 1)
        };

        let foot = compile("preferred_foot", "in", texts(&["left", "either"])).expect("foot");
        assert!(foot.sql.contains("preferred_foot IN (?1, ?2)"));
        assert_eq!(
            foot.params,
            vec![Value::Text("left".into()), Value::Text("either".into())]
        );
        let level = compile("team_level", "not_in", texts(&["youth"])).expect("level");
        assert!(level.sql.contains("team_level NOT IN (?1)"));

        let positions = compile("position", "in", texts(&["DR", "DL"])).expect("positions");
        assert!(positions.sql.contains("'$.DR'") && positions.sql.contains("'$.DL'"));
        assert!(positions.sql.contains(" OR "));

        assert!(compile("position", "in", texts(&[])).is_err());
        assert!(compile("preferred_foot", "in", texts(&["both"])).is_err());
    }

    #[test]
    fn matches_percentile_ranges_and_inclusive_role_bounds() {
        let role = "moneyball_role.wbl_wbr_wing_back_ip";
        let scores = BTreeMap::from([("wbl_wbr_wing_back_ip".to_string(), Some(70))]);
        let percentiles = BTreeMap::from([("goals".to_string(), Some(85))]);
        let range = |low: i64, high: i64| {
            FilterValue::List(vec![FilterValue::Integer(low), FilterValue::Integer(high)])
        };
        let matches = |field: &str, op: &str, value: FilterValue| {
            let ast = parse_filter_ast(vec![rule(field, op, value)], None).expect("parse");
            post_cohort_rules_match(&ast, &scores, &percentiles).expect("match")
        };

        assert!(matches("moneyball.goals", "pct_between", range(80, 90)));
        assert!(!matches("moneyball.goals", "pct_between", range(86, 90)));
        assert!(matches(role, "gte", FilterValue::Integer(70)));
        assert!(!matches(role, "between", range(71, 80)));
        assert_eq!(
            moneyball_percentile_keys_from_ast(
                &parse_filter_ast(
                    vec![rule("moneyball.goals", "pct_between", range(80, 90))],
                    None
                )
                .expect("parse")
            ),
            vec!["goals".to_string()]
        );
    }

    #[test]
    fn accepts_fractional_filter_values() {
        assert!(filter_value_from_json(json!(0.75)).is_ok());
    }

    #[test]
    fn compiles_statistic_filters_that_only_a_qualified_sample_passes() {
        let ast = parse_filter_ast(
            vec![rule("moneyball.np-xg", "lte", FilterValue::Real(0.75))],
            None,
        )
        .expect("parse filter");

        let compiled = compile_filters(&ast, 2).expect("compile filter");
        assert_eq!(
            compiled.sql,
            format!(
                "(({0} <= ?2 AND {0} IS NOT NULL))",
                moneyball_statistic_sql("np-xg")
            )
        );
        assert!(compiled.sql.contains("moneyball.minutes >= 450"));
        assert_eq!(compiled.params, vec![Value::Real(0.75)]);
        assert!(ast_reads_season_stats(&ast));
    }

    #[test]
    fn compiles_playing_time_filters_with_a_missing_row_as_zero() {
        let ast = parse_filter_ast(
            vec![rule("moneyball.minutes", "lte", FilterValue::Integer(900))],
            None,
        )
        .expect("parse filter");

        let compiled = compile_filters(&ast, 2).expect("compile filter");
        assert_eq!(compiled.sql, "(COALESCE(moneyball.minutes, 0) <= ?2)");
        assert_eq!(compiled.params, vec![Value::Integer(900)]);
    }

    #[test]
    fn compiles_player_and_season_fields_in_one_filter() {
        let ast = parse_filter_ast(
            vec![
                rule("attr.Acceleration", "gte", FilterValue::Integer(14)),
                rule("role.target_forward_ip", "gte", FilterValue::Integer(70)),
                rule("moneyball.xg_per_90", "gte", FilterValue::Real(0.3)),
                rule("ca", "gte", FilterValue::Integer(120)),
            ],
            None,
        )
        .expect("parse filter");

        let compiled = compile_filters(&ast, 2).expect("compile filter");
        assert!(compiled.sql.contains("attributes_json"));
        assert!(compiled.sql.contains(PLAYER_METRICS_ALIAS));
        assert!(compiled.sql.contains("moneyball.xg_per_90"));
        assert!(ast_reads_season_stats(&ast));
        let players_only =
            parse_filter_ast(vec![rule("ca", "gte", FilterValue::Integer(120))], None)
                .expect("parse filter");
        assert!(!ast_reads_season_stats(&players_only));
    }

    #[test]
    fn rejects_unknown_field() {
        let ast = parse_filter_ast(
            vec![rule(
                "ca; DROP TABLE players",
                "eq",
                FilterValue::Integer(100),
            )],
            None,
        )
        .expect("parse ast");

        let error = compile_filters(&ast, 2).expect_err("unknown field");
        assert!(error.contains("unknown filter field"));
    }

    #[test]
    fn rejects_invalid_operator_for_string_field() {
        let ast = parse_filter_ast(
            vec![rule("name", "gt", FilterValue::Text("10".to_string()))],
            None,
        )
        .expect("parse ast");

        let error = compile_filters(&ast, 2).expect_err("invalid op");
        assert!(error.contains("invalid string filter operator"));
    }

    #[test]
    fn compiles_string_contains_with_parameter() {
        let ast = parse_filter_ast(
            vec![rule(
                "name",
                "contains",
                FilterValue::Text("son".to_string()),
            )],
            None,
        )
        .expect("parse ast");

        let compiled = compile_filters(&ast, 2).expect("compile");
        assert!(compiled.sql.contains("name LIKE ?2 ESCAPE"));
        assert_eq!(compiled.params, vec![Value::Text("%son%".to_string())]);
    }

    #[test]
    fn compiles_integer_gt_with_null_guard() {
        let ast = parse_filter_ast(vec![rule("age", "gt", FilterValue::Integer(25))], None)
            .expect("parse ast");

        let compiled = compile_filters(&ast, 2).expect("compile");
        assert!(compiled.sql.contains("age > ?2 AND age IS NOT NULL"));
        assert_eq!(compiled.params, vec![Value::Integer(25)]);
    }

    #[test]
    fn compiles_boolean_is_not_with_null_guard() {
        let ast = parse_filter_ast(
            vec![rule("transfer_listed", "is_not", FilterValue::Bool(true))],
            None,
        )
        .expect("parse ast");

        let compiled = compile_filters(&ast, 2).expect("compile");
        assert!(compiled
            .sql
            .contains("transfer_listed != ?2 AND transfer_listed IS NOT NULL"));
    }

    #[test]
    fn compiles_boolean_is_yes() {
        let ast = parse_filter_ast(
            vec![rule("transfer_listed", "is", FilterValue::Bool(true))],
            None,
        )
        .expect("parse ast");

        let compiled = compile_filters(&ast, 2).expect("compile");
        assert!(compiled
            .sql
            .contains("transfer_listed = ?2 AND transfer_listed IS NOT NULL"));
        assert_eq!(compiled.params, vec![Value::Integer(1)]);
    }

    #[test]
    fn compiles_enum_is_with_allowed_value() {
        let ast = parse_filter_ast(
            vec![rule(
                "preferred_foot",
                "is",
                FilterValue::Text("right".to_string()),
            )],
            None,
        )
        .expect("parse ast");

        let compiled = compile_filters(&ast, 2).expect("compile");
        assert!(compiled.sql.contains("preferred_foot = ?2"));
        assert_eq!(compiled.params, vec![Value::Text("right".to_string())]);
    }

    #[test]
    fn accepts_dump_team_level_values() {
        for value in ["senior", "reserve", "youth"] {
            let ast = parse_filter_ast(
                vec![rule(
                    "team_level",
                    "is",
                    FilterValue::Text(value.to_string()),
                )],
                None,
            )
            .expect("parse ast");
            compile_filters(&ast, 2)
                .unwrap_or_else(|error| panic!("expected team_level {value} to compile: {error}"));
        }
    }

    #[test]
    fn rejects_invalid_enum_value() {
        let ast = parse_filter_ast(
            vec![rule(
                "team_level",
                "is",
                FilterValue::Text("veteran".to_string()),
            )],
            None,
        )
        .expect("parse ast");

        let error = compile_filters(&ast, 2).expect_err("invalid enum");
        assert!(error.contains("invalid value for team_level"));
    }

    #[test]
    fn combines_rules_with_and() {
        let ast = parse_filter_ast(
            vec![
                rule("ca", "gt", FilterValue::Integer(100)),
                rule("name", "contains", FilterValue::Text("a".to_string())),
            ],
            Some("and"),
        )
        .expect("parse ast");

        let compiled = compile_filters(&ast, 2).expect("compile");
        assert!(compiled.sql.contains(" AND "));
        assert_eq!(compiled.params.len(), 2);
    }

    #[test]
    fn combines_rules_with_or() {
        let ast = parse_filter_ast(
            vec![
                rule("ca", "eq", FilterValue::Integer(100)),
                rule("ca", "eq", FilterValue::Integer(200)),
            ],
            Some("or"),
        )
        .expect("parse ast");

        let compiled = compile_filters(&ast, 2).expect("compile");
        assert!(compiled.sql.contains(" OR "));
    }

    #[test]
    fn escapes_like_wildcards_in_contains() {
        let ast = parse_filter_ast(
            vec![rule(
                "name",
                "contains",
                FilterValue::Text("100%_".to_string()),
            )],
            None,
        )
        .expect("parse ast");

        let compiled = compile_filters(&ast, 2).expect("compile");
        assert_eq!(
            compiled.params,
            vec![Value::Text("%100\\%\\_%".to_string())]
        );
    }

    #[test]
    fn compiles_attribute_integer_via_json_extract() {
        let ast = parse_filter_ast(
            vec![rule("attr.Acceleration", "gt", FilterValue::Integer(12))],
            None,
        )
        .expect("parse ast");

        let compiled = compile_filters(&ast, 2).expect("compile");
        assert!(
            compiled
                .sql
                .contains("json_extract(attributes_json, '$.Acceleration')"),
            "expected attributes_json extract, got {}",
            compiled.sql
        );
        assert!(compiled.sql.contains("IS NOT NULL"));
        assert_eq!(compiled.params, vec![Value::Integer(12)]);
    }

    #[test]
    fn compiles_hidden_and_personality_attribute_fields() {
        let hidden = compile_filters(
            &parse_filter_ast(
                vec![rule("hidden.Consistency", "eq", FilterValue::Integer(10))],
                None,
            )
            .expect("parse"),
            2,
        )
        .expect("compile hidden");
        assert!(hidden
            .sql
            .contains("json_extract(hidden_attributes_json, '$.Consistency')"));

        let personality = compile_filters(
            &parse_filter_ast(
                vec![rule("personality.Ambition", "lt", FilterValue::Integer(15))],
                None,
            )
            .expect("parse"),
            2,
        )
        .expect("compile personality");
        assert!(personality
            .sql
            .contains("json_extract(personality_json, '$.Ambition')"));
    }

    #[test]
    fn rejects_attribute_field_with_unsafe_key() {
        let ast = parse_filter_ast(
            vec![rule(
                "attr.Acceleration'; DROP TABLE players--",
                "gt",
                FilterValue::Integer(1),
            )],
            None,
        )
        .expect("parse ast");

        let error = compile_filters(&ast, 2).expect_err("unsafe key");
        assert!(error.contains("unknown player metric"));
    }

    #[test]
    fn rejects_well_formed_unknown_json_metric_keys() {
        for field in [
            "attr.NotARealMetric",
            "hidden.NotARealMetric",
            "personality.NotARealMetric",
        ] {
            let ast = parse_filter_ast(vec![rule(field, "gt", FilterValue::Integer(1))], None)
                .expect("parse ast");

            assert!(
                compile_filters(&ast, 2).is_err(),
                "expected {field} to fail"
            );
        }
    }

    #[test]
    fn compiles_nationality_contains_via_json_each() {
        let ast = parse_filter_ast(
            vec![rule(
                "nationality",
                "contains",
                FilterValue::Text("ENG".to_string()),
            )],
            None,
        )
        .expect("parse ast");

        let compiled = compile_filters(&ast, 2).expect("compile");
        assert!(
            compiled.sql.contains("json_each(nationalities_json)"),
            "expected json_each on nationalities, got {}",
            compiled.sql
        );
        assert!(compiled.sql.contains("EXISTS"));
        assert_eq!(compiled.params, vec![Value::Text("%ENG%".to_string())]);
    }

    #[test]
    fn compiles_position_presence_and_suitability() {
        let presence = compile_filters(
            &parse_filter_ast(
                vec![rule("position", "is", FilterValue::Text("MC".to_string()))],
                None,
            )
            .expect("parse"),
            2,
        )
        .expect("compile presence");
        assert!(
            presence
                .sql
                .contains("json_extract(positions_json, '$.MC')")
                && presence.sql.contains(">= 15")
                && presence.sql.contains("COALESCE"),
            "expected positions presence SQL, got {}",
            presence.sql
        );

        let suitability = compile_filters(
            &parse_filter_ast(vec![rule("pos.MC", "gt", FilterValue::Integer(15))], None)
                .expect("parse"),
            2,
        )
        .expect("compile suitability");
        assert!(
            suitability
                .sql
                .contains("json_extract(positions_json, '$.MC')"),
            "expected position suitability extract, got {}",
            suitability.sql
        );
        assert!(suitability.sql.contains("IS NOT NULL"));
        assert_eq!(suitability.params, vec![Value::Integer(15)]);
    }

    #[test]
    fn rejects_unknown_position_key() {
        let ast = parse_filter_ast(vec![rule("pos.XYZ", "gt", FilterValue::Integer(10))], None)
            .expect("parse ast");

        let error = compile_filters(&ast, 2).expect_err("unknown pos");
        assert!(error.contains("unknown") || error.contains("invalid"));
    }

    #[test]
    fn compiles_role_score_filter_via_the_compact_metrics_join() {
        let ast = parse_filter_ast(
            vec![rule(
                "role.deep_lying_playmaker_ip",
                "gt",
                FilterValue::Integer(70),
            )],
            None,
        )
        .expect("parse ast");

        let compiled = compile_filters(&ast, 2).expect("compile role score");
        assert_eq!(
            compiled.sql,
            "((player_metrics.deep_lying_playmaker_ip > ?2 AND player_metrics.deep_lying_playmaker_ip IS NOT NULL))"
        );
        assert_eq!(compiled.params, vec![Value::Integer(70)]);
        assert_eq!(
            current_role_ids_from_ast(&ast).expect("extract roles"),
            ["deep_lying_playmaker_ip"]
        );
    }

    #[test]
    fn compiles_club_dna_filters_with_a_bound_exact_identity() {
        for (op, expected) in [("gt", ">"), ("lt", "<"), ("eq", "="), ("neq", "!=")] {
            let ast = parse_filter_ast(vec![rule("club_dna", op, FilterValue::Integer(70))], None)
                .expect("parse Club DNA filter");
            let compiled = compile_filters_with_club_dna(&ast, 4, ClubDnaSqlBindings::new(2, 3))
                .expect("compile Club DNA filter");

            assert!(compiled.sql.contains("club_dna_scores"));
            assert!(compiled.sql.contains("cds.definition_version = ?2"));
            assert!(compiled.sql.contains("cds.score_model_version = ?3"));
            assert!(compiled.sql.contains("cds.score IS NOT NULL"));
            assert!(compiled.sql.contains(&format!("cds.score {expected} ?4")));
            assert_eq!(compiled.params, vec![Value::Integer(70)]);
        }
    }

    #[test]
    fn compiles_potential_role_score_filter_via_the_compact_metrics_join() {
        let ast = parse_filter_ast(
            vec![rule(
                "potential_role.goalkeeper_ip",
                "gt",
                FilterValue::Integer(70),
            )],
            None,
        )
        .expect("parse ast");

        let compiled = compile_filters(&ast, 2).expect("compile");
        assert_eq!(
            compiled.sql,
            "((player_metrics.potential_goalkeeper_ip > ?2 AND player_metrics.potential_goalkeeper_ip IS NOT NULL))"
        );
        assert_eq!(compiled.params, vec![Value::Integer(70)]);
        assert_eq!(
            potential_role_ids_from_ast(&ast).expect("extract roles"),
            ["goalkeeper_ip"]
        );
    }

    #[test]
    fn compiles_new_generic_oop_role_filters_via_the_compact_metrics_join() {
        let ast = parse_filter_ast(
            vec![rule("role.goalkeeper_oop", "gt", FilterValue::Integer(70))],
            None,
        )
        .expect("parse ast");

        let compiled = compile_filters(&ast, 2).expect("compile new OOP role score");
        assert_eq!(
            compiled.sql,
            "((player_metrics.goalkeeper_oop > ?2 AND player_metrics.goalkeeper_oop IS NOT NULL))"
        );
        assert_eq!(
            current_role_ids_from_ast(&ast).expect("extract roles"),
            ["goalkeeper_oop"]
        );

        let ast = parse_filter_ast(
            vec![rule(
                "potential_role.goalkeeper_oop",
                "gt",
                FilterValue::Integer(70),
            )],
            None,
        )
        .expect("parse ast");

        let compiled = compile_filters(&ast, 2).expect("compile new OOP potential role");
        assert_eq!(
            compiled.sql,
            "((player_metrics.potential_goalkeeper_oop > ?2 AND player_metrics.potential_goalkeeper_oop IS NOT NULL))"
        );
        assert_eq!(
            potential_role_ids_from_ast(&ast).expect("extract roles"),
            ["goalkeeper_oop"]
        );
    }

    #[test]
    fn rejects_unknown_potential_role_id() {
        let ast = parse_filter_ast(
            vec![rule(
                "potential_role.not_a_role",
                "gt",
                FilterValue::Integer(70),
            )],
            None,
        )
        .expect("parse ast");

        assert!(potential_role_ids_from_ast(&ast).is_err());
        assert!(compile_filters(&ast, 2).is_err());
    }

    #[test]
    fn rejects_unknown_role_id() {
        let ast = parse_filter_ast(
            vec![rule("role.not_a_real_role", "gt", FilterValue::Integer(50))],
            None,
        )
        .expect("parse ast");

        let error = compile_filters(&ast, 2).expect_err("unknown role");
        assert!(error.contains("unknown") || error.contains("invalid"));
    }

    #[test]
    fn partitions_moneyball_role_and_percentile_rules_from_sql_rules() {
        let ast = parse_filter_ast(
            vec![
                rule(
                    "moneyball_role.mc_central_midfielder_ip",
                    "gt",
                    FilterValue::Integer(70),
                ),
                rule("moneyball.goals", "pct_gte", FilterValue::Integer(90)),
                rule("moneyball.minutes", "gt", FilterValue::Integer(10)),
            ],
            Some("and"),
        )
        .expect("parse role filter");

        assert_eq!(
            moneyball_role_ids_from_ast(&ast).expect("role ids"),
            ["mc_central_midfielder_ip"]
        );
        assert_eq!(moneyball_percentile_keys_from_ast(&ast), ["goals"]);
        let sql_rules = without_post_cohort_rules(&ast)
            .expect("partition post-cohort rules")
            .expect("SQL rule");
        assert_eq!(sql_rules.rules.len(), 1);
        assert_eq!(sql_rules.rules[0].field, "moneyball.minutes");
        assert!(compile_filters(&sql_rules, 2).is_ok());
    }

    #[test]
    fn percentile_operators_never_compile_to_sql() {
        // Playing-time context has no percentile, so its rule stays a rejected SQL rule.
        for field in ["moneyball.goals", "moneyball.minutes"] {
            let ast =
                parse_filter_ast(vec![rule(field, "pct_gte", FilterValue::Integer(90))], None)
                    .expect("parse ast");
            assert!(
                compile_filters(&ast, 2).is_err(),
                "expected {field} percentile rule to be rejected in SQL"
            );
        }
    }

    #[test]
    fn role_rule_matching_keeps_null_unavailable_for_neq() {
        let ast = parse_filter_ast(
            vec![rule(
                "moneyball_role.mc_central_midfielder_ip",
                "neq",
                FilterValue::Integer(70),
            )],
            None,
        )
        .expect("parse role filter");

        assert!(!post_cohort_rules_match(
            &ast,
            &BTreeMap::from([("mc_central_midfielder_ip".to_string(), None)]),
            &BTreeMap::new()
        )
        .expect("match null score"));
        assert!(post_cohort_rules_match(
            &ast,
            &BTreeMap::from([("mc_central_midfielder_ip".to_string(), Some(69))]),
            &BTreeMap::new()
        )
        .expect("match score"));
    }

    #[test]
    fn rejects_tactic_fields_as_filters() {
        for field in [
            "tactic_current.goalkeeper",
            "tactic_moneyball.goalkeeper",
            "tactic_current.not_a_lane",
        ] {
            let ast = parse_filter_ast(vec![rule(field, "gt", FilterValue::Integer(70))], None)
                .expect("parse ast");
            assert!(
                compile_filters(&ast, 2).is_err(),
                "expected {field} to be rejected"
            );
        }
    }

    #[test]
    fn slot_filters_split_percentile_rules_from_sql_rules() {
        let plan = compile_slot_filters(
            &[
                rule(
                    "preferred_foot",
                    "in",
                    FilterValue::List(vec![FilterValue::Text("right".into())]),
                ),
                rule("height", "gte", FilterValue::Integer(183)),
                rule("role.centre_back_ip", "gte", FilterValue::Integer(60)),
                rule("moneyball.minutes", "gte", FilterValue::Integer(900)),
                rule(
                    "moneyball.progressive_passes",
                    "pct_gte",
                    FilterValue::Integer(25),
                ),
                rule(
                    "moneyball.dribbles_made",
                    "pct_between",
                    FilterValue::List(vec![FilterValue::Integer(50), FilterValue::Integer(100)]),
                ),
            ],
            3,
        )
        .expect("compile slot filters");

        let sql = plan.sql.expect("SQL rules");
        assert!(sql.sql.contains("preferred_foot IN (?3)"), "{}", sql.sql);
        assert!(sql.sql.contains("height_cm >= ?4"), "{}", sql.sql);
        assert!(
            sql.sql.contains("COALESCE(moneyball.minutes, 0) >= ?6"),
            "{}",
            sql.sql
        );
        assert_eq!(sql.params.len(), 4);
        assert!(plan.uses_role_scores);
        assert!(plan.uses_season_stats);
        let keys = plan
            .percentile_rules
            .iter()
            .map(|rule| rule.key.as_str())
            .collect::<Vec<_>>();
        assert_eq!(keys, ["progressive_passes", "dribbles_made"]);
        assert!(plan.percentile_rules[0].matches(Some(25)));
        assert!(!plan.percentile_rules[0].matches(Some(24)));
        assert!(!plan.percentile_rules[0].matches(None));
        assert!(plan.percentile_rules[1].matches(Some(100)));
        assert!(!plan.percentile_rules[1].matches(Some(49)));
    }

    #[test]
    fn slot_filters_without_rules_compile_to_nothing() {
        assert_eq!(compile_slot_filters(&[], 1), Ok(SlotFilterPlan::default()));
    }

    #[test]
    fn slot_filters_reject_fields_and_bounds_they_cannot_evaluate() {
        let invalid = [
            rule("club_dna", "gte", FilterValue::Integer(50)),
            rule("realistic_signing", "is", FilterValue::Bool(true)),
            rule(
                "potential_role.centre_back_ip",
                "gte",
                FilterValue::Integer(50),
            ),
            rule(
                "moneyball_role.ball_playing_defender",
                "gte",
                FilterValue::Integer(50),
            ),
            rule(
                "moneyball.goals_from_outside_the_box",
                "gte",
                FilterValue::Integer(1),
            ),
            rule("moneyball.not_a_metric", "gte", FilterValue::Integer(1)),
            rule("height", "pct_gte", FilterValue::Integer(50)),
            rule(
                "moneyball.progressive_passes",
                "pct_gte",
                FilterValue::Integer(101),
            ),
            rule(
                "moneyball.progressive_passes",
                "pct_eq",
                FilterValue::Integer(50),
            ),
            rule(
                "moneyball.progressive_passes",
                "pct_between",
                FilterValue::List(vec![FilterValue::Integer(60), FilterValue::Integer(40)]),
            ),
            rule("height", "contains", FilterValue::Text("1".into())),
        ];
        for invalid in invalid {
            assert!(
                compile_slot_filters(std::slice::from_ref(&invalid), 1).is_err(),
                "{invalid:?} is rejected"
            );
        }
        let eleven =
            vec![rule("height", "gte", FilterValue::Integer(170)); MAX_SLOT_FILTER_RULES + 1];
        assert!(compile_slot_filters(&eleven, 1).is_err());
    }
}
