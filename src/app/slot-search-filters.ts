import type { TacticLane } from "@/features/planner/types/tactic";
import { basePosition } from "@/features/planner/utils/tactic-editor";
import {
  createFilterRuleId,
  type FilterRule,
} from "@/features/search/types/filter-rule";
import {
  type MoneyballComparison,
  parseMoneyballComparison,
} from "@/features/search/types/search-view";
import { recruitmentFilterToRule } from "@/features/search/utils/recruitment-filters";
import { positionFamilyOf } from "@/utils/position-families";

/**
 * The lowest rating at a slot's position that lets the slot score a player.
 * Mirrors `suitable_familiarity` in `src-tauri/src/features/planner/fit.rs`.
 */
const SLOT_POSITION_FAMILIARITY = 12;

/**
 * A tactic slot as Search filters: the players its positions let it score,
 * then its recruitment filters, with percentiles ranked among its two position
 * families, as the Dashboard does.
 */
export function slotSearchFilters(lane: TacticLane): {
  rules: FilterRule[];
  /** Whether the slot has recruitment filters beyond its positions. */
  recruits: boolean;
  comparison: MoneyballComparison;
} {
  const recruitmentRules = lane.recruitmentFilters.flatMap(
    (filter) => recruitmentFilterToRule(filter, createFilterRuleId()) ?? [],
  );
  const positions = [
    ...new Set([basePosition(lane.ipPosition), basePosition(lane.oopPosition)]),
  ];
  const families = positions.map(positionFamilyOf);
  return {
    rules: [
      ...positions.map(
        (position): FilterRule => ({
          id: createFilterRuleId(),
          field: `pos.${position}`,
          op: "gte",
          value: { type: "integer", value: SLOT_POSITION_FAMILIARITY },
        }),
      ),
      ...recruitmentRules,
    ],
    recruits: recruitmentRules.length > 0,
    comparison: families.includes(null)
      ? "own"
      : parseMoneyballComparison([...new Set(families)].join("+")),
  };
}
