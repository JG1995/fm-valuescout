import type { QueryKey } from "@tanstack/react-query";
import type { StaffAssignmentContext } from "../types/staff-assignment";
import type { StaffFilterRule } from "../types/staff-filter-rule";
import type { StaffSortDir, StaffSortField } from "../types/staff-sort";

export const staffKeys = {
  all: ["staff"] as const,
  detail: (uid: number) => [...staffKeys.all, "detail", uid] as const,
  assignmentTargets: (contextKey: string) =>
    [...staffKeys.all, "assignment-targets", contextKey] as const,
  // One slot: the last optimizer result, which names its own context key.
  assignmentResult: () => [...staffKeys.all, "assignment-result"] as const,
  fmChanges: (contextKey: string) =>
    [...staffKeys.all, "fm-changes", contextKey] as const,
  list: (
    scope: "search" | "my-staff",
    offset: number,
    limit: number,
    sort: StaffSortField,
    dir: StaffSortDir,
    filters: StaffFilterRule[],
    combine: "and" | "or",
    requestedFields: string[],
    preferredJob?: string,
    unemployedOnly?: boolean,
    shortlistOnly?: boolean,
    context: StaffAssignmentContext | null = null,
  ) =>
    [
      ...staffKeys.all,
      "list",
      scope,
      offset,
      limit,
      sort,
      dir,
      filters,
      combine,
      requestedFields,
      preferredJob,
      unemployedOnly,
      shortlistOnly,
      context,
    ] as const satisfies QueryKey,
} as const;
