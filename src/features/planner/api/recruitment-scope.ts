import { queryOptions } from "@tanstack/react-query";
import { invokeCommand } from "@/lib/tauri-client";
import type { RecruitmentFilter } from "../types/tactic";

export type RecruitmentScopeContext = { saveId: number; contextToken: string };

export const recruitmentScopeKeys = {
  // Under Planner's root, so a save switch or Load Data that refreshes Planner
  // refreshes the scope too.
  all: ["planner", "recruitment-scope"] as const,
  scope: ({ saveId, contextToken }: RecruitmentScopeContext) =>
    [...recruitmentScopeKeys.all, { saveId, contextToken }] as const,
};

/** The save's recruitment scope, in a slot's recruitment filter form. */
export function recruitmentScopeQueryOptions(context: RecruitmentScopeContext) {
  return queryOptions({
    queryKey: recruitmentScopeKeys.scope(context),
    queryFn: () =>
      invokeCommand<RecruitmentFilter[]>("get_recruitment_scope", {
        saveId: context.saveId,
        contextToken: context.contextToken,
      }),
  });
}

export function saveRecruitmentScope(
  context: RecruitmentScopeContext,
  filters: readonly RecruitmentFilter[],
) {
  return invokeCommand<void>("save_recruitment_scope", {
    saveId: context.saveId,
    contextToken: context.contextToken,
    filters,
  });
}
