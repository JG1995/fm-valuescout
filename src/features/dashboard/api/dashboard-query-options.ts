import { queryOptions } from "@tanstack/react-query";
import { invokeCommand } from "@/lib/tauri-client";
import type {
  DashboardContext,
  DashboardExpiringContracts,
  DashboardProspects,
  DashboardScoreMode,
  DashboardSignings,
  DashboardSigningsRequest,
} from "../types/dashboard";
import { dashboardKeys } from "./dashboard-keys";

function sameContext(left: unknown, right: DashboardContext) {
  const context = left as Partial<DashboardContext> | undefined;
  return (
    context?.saveId === right.saveId &&
    context.contextToken === right.contextToken &&
    context.snapshotId === right.snapshotId &&
    context.clubName === right.clubName
  );
}

/**
 * The score mode a signings read uses: General for future signings, because
 * only attribute scores have a potential to project.
 */
export function signingsMode(
  mode: DashboardScoreMode,
  future: boolean,
): DashboardScoreMode {
  return future ? "general" : mode;
}

// Shortlists and season stats change on other pages without invalidating
// Planner, so every visit to the dashboard reads again.
const staleTime = 0;

export function dashboardSigningsQueryOptions(
  context: DashboardContext,
  request: DashboardSigningsRequest,
) {
  return queryOptions({
    queryKey: dashboardKeys.signings(context, request),
    queryFn: () =>
      invokeCommand<DashboardSignings | null>("get_dashboard_signings", {
        mode: request.mode,
        shortlistId: request.shortlistId,
        laneId: request.laneId,
        seasonStats: request.seasonStats,
        recruitmentScope: request.recruitmentScope,
        future: request.future,
      }),
    staleTime,
    // A mode, shortlist, slot, season-stats, scope, or Now and Future change keeps the current
    // rows until the replacement arrives. Another save, snapshot, or club never shows them.
    placeholderData: (previousData, previousQuery) =>
      sameContext(previousQuery?.queryKey[3], context)
        ? previousData
        : undefined,
  });
}

/**
 * The signings read before a shortlist or slot is chosen: what the panel
 * requests first, so the route loader warms exactly that read.
 */
export function dashboardFirstSigningsQueryOptions(
  context: DashboardContext,
  request: Omit<DashboardSigningsRequest, "shortlistId" | "laneId">,
) {
  return dashboardSigningsQueryOptions(context, {
    ...request,
    shortlistId: null,
    laneId: null,
  });
}

export function dashboardExpiringContractsQueryOptions(
  context: DashboardContext,
) {
  return queryOptions({
    queryKey: dashboardKeys.expiringContracts(context),
    queryFn: () =>
      invokeCommand<DashboardExpiringContracts | null>(
        "get_dashboard_expiring_contracts",
      ),
    staleTime,
  });
}

export function dashboardProspectsQueryOptions(context: DashboardContext) {
  return queryOptions({
    queryKey: dashboardKeys.prospects(context),
    queryFn: () =>
      invokeCommand<DashboardProspects | null>("get_dashboard_prospects"),
    staleTime,
  });
}
