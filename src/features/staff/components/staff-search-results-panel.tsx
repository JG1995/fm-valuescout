import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { DatabaseZap, SearchX, UsersRound } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { NationalityCell } from "@/components/player-table/nationality-cell";
import {
  ConfigurableColumnsControl,
  type ConfigurableTableColumn,
  ConfigurableTableHeader,
} from "@/components/player-table/player-table-header";
import {
  formatTableDynamicCell as dynamicCell,
  TABLE_NUMERIC_CELL_CLASS as NUM_CELL,
  TableScoreContent,
  TABLE_TEXT_CELL_CLASS as TEXT_CELL,
} from "@/components/player-table/table-cells";
import type { TableGroupInput } from "@/components/player-table/table-groups";
import { TablePendingStatus } from "@/components/player-table/table-pending-status";
import { TableToolbar } from "@/components/player-table/table-toolbar";
import {
  type ConfigurableTableIdentity,
  type ConfigurableTableRenderHeader,
  ConfigurableVirtualizedTable,
} from "@/components/player-table/virtualized-player-table";
import { EmptyState } from "@/components/ui/empty-state/empty-state";
import { selectClasses } from "@/components/ui/field/field-styles";
import { Panel } from "@/components/ui/panel/panel";
import { TableSkeleton } from "@/components/ui/skeleton/skeleton";
import { Switch } from "@/components/ui/switch/switch";
import {
  isIdentityColumnId,
  usePlayerTableStore,
  withoutIdentityColumnIds,
} from "@/stores/use-player-table-store";
import { formatCount, formatMissable, formatMoney } from "@/utils/format";
import { boostMyStaffCurrentAbility } from "../api/boost-my-staff-current-ability";
import { isSupersededError, type StaffTableId } from "../api/fetch-staff";
import { staffKeys } from "../api/staff-keys";
import {
  STAFF_PAGE_SIZE,
  staffMyStaffQueryOptions,
  staffSearchQueryOptions,
} from "../api/staff-query-options";
import type { StaffFilterRule } from "../types/staff-filter-rule";
import type { StaffSortDir, StaffSortField } from "../types/staff-sort";
import type { StaffPage, StaffSummary } from "../types/staff-summary";
import { completeStaffFilterRules } from "../utils/staff-filter-registry";
import {
  defaultDirForStaffSortField,
  getStaffMetric,
  getStaffShortlistMetric,
  STAFF_BASIC_METRIC_IDS,
  STAFF_METRICS,
  STAFF_SHORTLIST_METRICS,
} from "../utils/staff-metrics";
import { staffShortlistPresentation } from "../utils/staff-shortlist-presentation";
import { MyStaffBoostOutcome, MyStaffCaBoost } from "./my-staff-ca-boost";
import { StaffFilterBar } from "./staff-filter-bar";

export type StaffWorkspaceScope = "search" | "my-staff";
type StaffLayoutId = "staff-search" | "my-staff" | "staff-shortlist";

function ShortlistSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange?: (next: boolean) => void;
}) {
  if (!onChange) return null;
  return <Switch label="Shortlist" checked={checked} onChange={onChange} />;
}

function nextSort(
  currentBy: StaffSortField,
  currentDir: StaffSortDir,
  clicked: StaffSortField,
) {
  if (clicked === currentBy) {
    return {
      sortBy: currentBy,
      sortDir: currentDir === "asc" ? "desc" : "asc",
    } as const;
  }
  return {
    sortBy: clicked,
    sortDir: defaultDirForStaffSortField(clicked),
  } as const;
}

function basicCell(
  staff: StaffSummary | undefined,
  fieldId: string,
): { text: string; title?: string; numeric: boolean } {
  if (!staff) {
    return {
      text: "…",
      numeric: fieldId !== "name" && fieldId !== "nationality",
    };
  }
  switch (fieldId) {
    case "name": {
      const text = String(formatMissable(staff.name));
      return { text, title: text !== "—" ? text : undefined, numeric: false };
    }
    case "age": {
      const text = String(formatMissable(staff.age));
      return { text, title: text !== "—" ? text : undefined, numeric: true };
    }
    case "birth_year":
      return { text: String(formatMissable(staff.birthYear)), numeric: true };
    case "birth_day_of_year":
      return {
        text: String(formatMissable(staff.birthDayOfYear)),
        numeric: true,
      };
    case "nationality": {
      const text = String(formatMissable(staff.nationalities.join(", ")));
      return { text, title: text !== "—" ? text : undefined, numeric: false };
    }
    case "club":
    case "division": {
      const value = fieldId === "club" ? staff.club : staff.division;
      const text = String(formatMissable(value));
      return { text, title: text !== "—" ? text : undefined, numeric: false };
    }
    case "ca":
      return { text: String(staff.ca), numeric: true };
    case "pa":
      return { text: String(staff.pa), numeric: true };
    case "wage":
      return {
        text:
          staff.weeklyWageGbp === null ? "—" : formatMoney(staff.weeklyWageGbp),
        numeric: true,
      };
    case "contract_year":
      return {
        text: String(formatMissable(staff.contractExpiryYear)),
        numeric: true,
      };
    case "contract_day":
      return {
        text: String(formatMissable(staff.contractExpiryDayOfYear)),
        numeric: true,
      };
    case "nation_uid":
      return { text: String(formatMissable(staff.nationUid)), numeric: true };
    case "gender":
      return { text: staff.gender || "—", numeric: false };
    case "job_id":
      return { text: String(formatMissable(staff.jobId)), numeric: true };
    default:
      return { text: "—", numeric: false };
  }
}

export const STAFF_CONFIGURABLE_METRICS = STAFF_METRICS.filter(
  (metric) => !isIdentityColumnId(metric.id),
);

export const STAFF_SHORTLIST_CONFIGURABLE_METRICS =
  STAFF_SHORTLIST_METRICS.filter((metric) => !isIdentityColumnId(metric.id));

function StaffIdentityCell({
  name,
  club,
  division,
}: {
  name: string | undefined;
  club: string | null | undefined;
  division: string | null | undefined;
}) {
  const context =
    name === undefined
      ? null
      : [club, division]
          .filter((value): value is string => value !== null && value !== "")
          .join(" · ");
  return (
    <div className="flex h-table-row-height-two-line items-center gap-2 px-2">
      <span
        aria-hidden="true"
        className="h-7 w-7 shrink-0 rounded-sm bg-surface-container-high"
      />
      <span className="min-w-0 flex-1">
        <span
          className="block truncate text-body-sm text-on-surface"
          title={name}
        >
          {name ?? "…"}
        </span>
        {context ? (
          <span className="flex min-w-0 items-center gap-1 text-[12px] leading-4 text-on-surface-variant">
            <span
              aria-hidden="true"
              className="h-3 w-3 shrink-0 rounded-[2px] bg-surface-container-high"
            />
            <span className="block truncate">{context}</span>
          </span>
        ) : null}
      </span>
    </div>
  );
}

export const STAFF_TABLE_GROUPS: TableGroupInput = {
  groups: [
    { id: "profile", label: "Profile" },
    { id: "ability", label: "Ability" },
    { id: "attributes", label: "Attributes" },
    { id: "role-fit", label: "Role Fit" },
    { id: "contract", label: "Contract" },
  ],
  groupForColumn: (columnId) => {
    switch (getStaffMetric(columnId)?.category) {
      case "identity":
        return "profile";
      case "ability-reputation":
        return "ability";
      case "staff-attributes":
        return "attributes";
      case "current-role-scores":
        return "role-fit";
      case "club-contract":
        return "contract";
      default:
        return "other";
    }
  },
};

export const STAFF_SHORTLIST_TABLE_GROUPS: TableGroupInput = {
  groups: [
    ...STAFF_TABLE_GROUPS.groups,
    { id: "recruitment", label: "Recruitment" },
  ],
  groupForColumn: (columnId) => {
    switch (getStaffShortlistMetric(columnId)?.category) {
      case "identity":
        return "profile";
      case "ability-reputation":
        return "ability";
      case "staff-attributes":
        return "attributes";
      case "current-role-scores":
        return "role-fit";
      case "club-contract":
        return "contract";
      case "shortlist":
        return "recruitment";
      default:
        return "other";
    }
  },
};

export function staffTableColumnForMetric(
  metricId: string,
  isShortlist: boolean,
  width: number | undefined,
): ConfigurableTableColumn | undefined {
  const metric = isShortlist
    ? getStaffShortlistMetric(metricId)
    : getStaffMetric(metricId);
  if (!metric) {
    return undefined;
  }
  // Compact leaf header: visible `Nat.` keeps the full `Nationality` as
  // the accessible name (sort, menu, disclosure). Catalog labels stay
  // untouched so filters and pickers keep their full names.
  return {
    id: metric.id,
    label: metric.id === "nationality" ? "Nat." : metric.label,
    accessibleLabel: metric.id === "nationality" ? "Nationality" : undefined,
    align: metric.align,
    width: width ?? metric.defaultWidth,
  };
}

export type StaffResultsQueryParams = {
  sortBy: StaffSortField;
  sortDir: StaffSortDir;
  filters: StaffFilterRule[];
  filterCombine: "and" | "or";
  requestedFields: string[];
  shortlistOnly: boolean;
  preferredJob?: string;
  unemployedOnly: boolean;
};

function staffResultsPageOptions(
  scope: StaffWorkspaceScope,
  params: StaffResultsQueryParams,
  offset: number,
  limit: number,
  tableId?: StaffTableId,
) {
  // `shortlistOnly` doubles as the shortlist flag: it is only read on the
  // search scope, where it equals `isShortlist`.
  return scope === "my-staff"
    ? staffMyStaffQueryOptions(
        offset,
        limit,
        params.sortBy,
        params.sortDir,
        params.requestedFields,
      )
    : staffSearchQueryOptions(
        offset,
        limit,
        params.sortBy,
        params.sortDir,
        params.filters,
        params.filterCombine,
        params.requestedFields,
        params.shortlistOnly,
        params.preferredJob,
        params.unemployedOnly,
        null,
        tableId,
      );
}

function staffLayoutId(
  scope: StaffWorkspaceScope,
  isShortlist: boolean,
): StaffLayoutId {
  return scope === "my-staff"
    ? "my-staff"
    : isShortlist
      ? "staff-shortlist"
      : "staff-search";
}

function staffFixedColumnIds(isShortlist: boolean, preferredJob?: string) {
  const shortlistPresentation = isShortlist
    ? staffShortlistPresentation(preferredJob)
    : undefined;
  return shortlistPresentation
    ? withoutIdentityColumnIds(shortlistPresentation.columnIds)
    : undefined;
}

function staffColumns(
  columnIds: string[],
  widths: Record<string, number | undefined>,
  isShortlist: boolean,
) {
  return columnIds.flatMap((id) => {
    const column = staffTableColumnForMetric(id, isShortlist, widths[id]);
    return column ? [column] : [];
  });
}

function staffRequestedFields(columns: ConfigurableTableColumn[]) {
  return columns
    .filter(
      (column) =>
        !STAFF_BASIC_METRIC_IDS.includes(column.id) &&
        !["preferred_job", "coaching_qualifications"].includes(column.id),
    )
    .map((column) => column.id)
    .sort();
}

/**
 * The first page the panel requests when it mounts with these props, with
 * the columns of the stored table layout, so a route loader can warm exactly
 * the page the table reads.
 */
export function staffResultsFirstPageOptions(
  scope: StaffWorkspaceScope,
  params: Omit<StaffResultsQueryParams, "requestedFields">,
) {
  const isShortlist = scope === "search" && params.shortlistOnly;
  const layout =
    usePlayerTableStore.getState().layouts[staffLayoutId(scope, isShortlist)];
  const columns = staffColumns(
    staffFixedColumnIds(isShortlist, params.preferredJob) ?? layout.columnIds,
    layout.widths,
    isShortlist,
  );
  return staffResultsPageOptions(
    scope,
    { ...params, requestedFields: staffRequestedFields(columns) },
    0,
    STAFF_PAGE_SIZE,
  );
}

function StaffSearchTable({
  total,
  sortBy,
  sortDir,
  columns,
  identity,
  pageQueryOptions,
  firstPageQueryOptions,
  isReplacementActive = false,
  unresolvedFieldIds,
  caption,
  testId,
  onSortChange,
  onAddColumn,
  onRemoveColumn,
  onMoveColumn,
  onResizeColumn,
  onRowActivate,
  shortlist,
  configurable,
}: {
  total: number;
  sortBy: StaffSortField;
  sortDir: StaffSortDir;
  columns: ConfigurableTableColumn[];
  identity: ConfigurableTableIdentity<StaffSummary>;
  pageQueryOptions: (
    offset: number,
    limit: number,
  ) => ReturnType<typeof staffSearchQueryOptions>;
  firstPageQueryOptions?: ReturnType<typeof staffSearchQueryOptions>;
  isReplacementActive?: boolean;
  unresolvedFieldIds?: ReadonlySet<string>;
  caption: string;
  testId: string;
  onSortChange: (sort: StaffSortField, dir: StaffSortDir) => void;
  onAddColumn: (id: string) => void;
  onRemoveColumn: (id: string) => void;
  onMoveColumn: (id: string, target: number) => void;
  onResizeColumn: (id: string, width: number) => void;
  onRowActivate?: (staff: StaffSummary) => void;
  shortlist: boolean;
  configurable: boolean;
}) {
  // Stable inputs keep the memoized header and rows from re-rendering on
  // scroll; each hook lists every value its output reads.
  const handleHeaderSort = useCallback(
    (metricId: StaffSortField) => {
      const next = nextSort(sortBy, sortDir, metricId);
      onSortChange(next.sortBy, next.sortDir);
    },
    [onSortChange, sortBy, sortDir],
  );
  const renderHeader = useCallback<ConfigurableTableRenderHeader<StaffSummary>>(
    ({ identity, columns: tableColumns, fixedColumns }) => (
      <ConfigurableTableHeader
        columns={tableColumns}
        configurable={configurable}
        fixedColumns={fixedColumns}
        groups={shortlist ? STAFF_SHORTLIST_TABLE_GROUPS : STAFF_TABLE_GROUPS}
        identity={identity}
        sortable
        metrics={
          shortlist
            ? STAFF_SHORTLIST_CONFIGURABLE_METRICS
            : STAFF_CONFIGURABLE_METRICS
        }
        sortBy={sortBy}
        sortDir={sortDir}
        onSortChange={handleHeaderSort}
        onAddColumn={onAddColumn}
        onRemoveColumn={onRemoveColumn}
        onMoveColumn={onMoveColumn}
        onResizeColumn={onResizeColumn}
      />
    ),
    [
      configurable,
      handleHeaderSort,
      onAddColumn,
      onMoveColumn,
      onRemoveColumn,
      onResizeColumn,
      shortlist,
      sortBy,
      sortDir,
    ],
  );
  const renderCells = useCallback(
    (staff: StaffSummary | undefined) =>
      columns.map((column) => {
        // Dynamic fields the replacement query has not delivered yet
        // render as loading, never as truthful-missing.
        const unresolvedDynamic =
          staff !== undefined && (unresolvedFieldIds?.has(column.id) ?? false);
        if (!STAFF_BASIC_METRIC_IDS.includes(column.id)) {
          if (
            column.id === "preferred_job" ||
            column.id === "coaching_qualifications"
          ) {
            const value =
              column.id === "preferred_job"
                ? staff?.shortlist?.preferredJob
                : staff?.shortlist?.coachingQualifications;
            return (
              <td key={column.id} className={`${TEXT_CELL} text-on-surface`}>
                {value || (staff === undefined ? "…" : "—")}
              </td>
            );
          }
          if (column.id.startsWith("role.")) {
            const score = staff?.dynamicValues?.[column.id];
            return (
              <td key={column.id} className={NUM_CELL}>
                <TableScoreContent
                  score={score}
                  roleName={`${column.label} role score`}
                  isLoading={staff === undefined || unresolvedDynamic}
                />
              </td>
            );
          }
          const text = unresolvedDynamic ? "…" : dynamicCell(staff, column.id);
          return (
            <td
              key={column.id}
              className={
                column.align === "right"
                  ? NUM_CELL
                  : `${TEXT_CELL} text-on-surface`
              }
              title={text !== "—" && text !== "…" ? text : undefined}
            >
              {text}
            </td>
          );
        }
        if (column.id === "nationality" && staff) {
          return (
            <td
              key={column.id}
              className="h-table-row-height-two-line px-2 align-middle text-on-surface"
            >
              <NationalityCell nationalities={staff.nationalities} />
            </td>
          );
        }
        const cell = basicCell(staff, column.id);
        return (
          <td
            key={column.id}
            className={
              cell.numeric
                ? NUM_CELL
                : `${TEXT_CELL} ${column.id === "division" ? "text-on-surface-variant" : "text-on-surface"}`
            }
            title={cell.title}
          >
            {cell.text}
          </td>
        );
      }),
    [columns, unresolvedFieldIds],
  );

  return (
    <ConfigurableVirtualizedTable<
      StaffPage,
      StaffSummary,
      ReturnType<typeof staffKeys.list>
    >
      caption={caption}
      columnCount={columns.length}
      columns={columns}
      getPageRows={(page) => page.staff}
      getRowKey={(staff) => staff.uid}
      identity={identity}
      onRowActivate={onRowActivate}
      renderHeader={renderHeader}
      pageQueryOptions={pageQueryOptions}
      firstPageQueryOptions={firstPageQueryOptions}
      isReplacementActive={isReplacementActive}
      pageSize={STAFF_PAGE_SIZE}
      renderCells={renderCells}
      testId={testId}
      total={total}
    />
  );
}

export function StaffSearchResultsPanel({
  activeSnapshotId,
  scope = "search",
  sortBy,
  sortDir,
  filters,
  filterCombine,
  preferredJob,
  preferredJobOptions,
  unemployedOnly = false,
  shortlistOnly = false,
  onSortChange,
  onRulesChange,
  onApplyFilters,
  onShortlistOnlyChange,
  onPreferredJobChange,
  onUnemployedOnlyChange,
  onBoostSuccess,
  onRowActivate,
  actionsHost,
}: {
  activeSnapshotId: number | null;
  scope?: StaffWorkspaceScope;
  sortBy: StaffSortField;
  sortDir: StaffSortDir;
  filters: StaffFilterRule[];
  filterCombine: "and" | "or";
  preferredJob?: string;
  preferredJobOptions?: string[];
  unemployedOnly?: boolean;
  shortlistOnly?: boolean;
  onSortChange: (sort: StaffSortField, dir: StaffSortDir) => void;
  onRulesChange?: (rules: StaffFilterRule[]) => void;
  onApplyFilters?: (rules: StaffFilterRule[], combine: "and" | "or") => void;
  onShortlistOnlyChange?: (shortlistOnly: boolean) => void;
  onPreferredJobChange?: (preferredJob: string) => void;
  onUnemployedOnlyChange?: (unemployedOnly: boolean) => void;
  onBoostSuccess?: () => Promise<void>;
  onRowActivate?: (staff: StaffSummary) => void;
  /**
   * Where My Staff's once-a-season boost goes: the page header, so the table
   * keeps the row a panel action would take.
   */
  actionsHost?: HTMLElement | null;
}) {
  const isShortlist = scope === "search" && shortlistOnly;
  const fixedColumnIds = useMemo(
    () => staffFixedColumnIds(isShortlist, preferredJob),
    [isShortlist, preferredJob],
  );
  const layoutId = staffLayoutId(scope, isShortlist);
  const layout = usePlayerTableStore((state) => state.layouts[layoutId]);
  const addColumns = usePlayerTableStore((state) => state.addColumns);
  const removeColumn = usePlayerTableStore((state) => state.removeColumn);
  const moveColumn = usePlayerTableStore((state) => state.moveColumn);
  const setColumnWidth = usePlayerTableStore((state) => state.setColumnWidth);
  const replaceLayout = usePlayerTableStore((state) => state.replaceLayout);
  const identityWidth = usePlayerTableStore(
    (state) => state.layouts[layoutId].identityWidth,
  );
  const setIdentityWidth = usePlayerTableStore(
    (state) => state.setIdentityWidth,
  );
  const identity = useMemo<ConfigurableTableIdentity<StaffSummary>>(
    () => ({
      id: "identity",
      label: "Staff",
      width: identityWidth,
      onResize: (width) => setIdentityWidth(layoutId, width),
      renderCell: (staff) => (
        <StaffIdentityCell
          name={staff?.name ?? undefined}
          club={staff?.club}
          division={staff?.division}
        />
      ),
    }),
    [identityWidth, layoutId, setIdentityWidth],
  );
  const queryClient = useQueryClient();
  const boost = useMutation({
    mutationFn: ({
      onProgress,
    }: {
      snapshotId: number;
      onProgress: Parameters<typeof boostMyStaffCurrentAbility>[0];
    }) => boostMyStaffCurrentAbility(onProgress),
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: staffKeys.all }),
        onBoostSuccess?.(),
      ]);
    },
  });
  const boostContextIsCurrent =
    boost.variables?.snapshotId === activeSnapshotId;
  const boostOutcomeRef = useRef<HTMLDivElement>(null);
  const columns = useMemo(
    () =>
      staffColumns(
        fixedColumnIds ?? layout.columnIds,
        layout.widths,
        isShortlist,
      ),
    [fixedColumnIds, isShortlist, layout],
  );
  const requestedFields = useMemo(
    () => staffRequestedFields(columns),
    [columns],
  );
  const requested: StaffResultsQueryParams = useMemo(
    () => ({
      sortBy,
      sortDir,
      filters,
      filterCombine,
      requestedFields,
      shortlistOnly,
      preferredJob,
      unemployedOnly,
    }),
    [
      filterCombine,
      filters,
      preferredJob,
      requestedFields,
      shortlistOnly,
      sortBy,
      sortDir,
      unemployedOnly,
    ],
  );
  // Query replacement mirrors Search: the URL stays the source of truth
  // while only a fetched page commits, so sort replacement keeps the
  // committed rows and the toolbar mounted instead of suspending them.
  const [committed, setCommitted] = useState(requested);
  const committedOptions = staffResultsPageOptions(
    scope,
    committed,
    0,
    STAFF_PAGE_SIZE,
  );
  // Only Staff Search's requested first page names its table, so only a newer
  // user request can stop an older one in Rust.
  const namedRequestOptions = staffResultsPageOptions(
    scope,
    requested,
    0,
    STAFF_PAGE_SIZE,
    scope === "search" ? "staff-search" : undefined,
  );
  const requestMatchesCommitted =
    JSON.stringify(committedOptions.queryKey) ===
    JSON.stringify(namedRequestOptions.queryKey);
  // A shared key shares one Query whose options the last observer sets, so a
  // request matching the committed page must not name the table: a refetch
  // of the committed page could otherwise be superseded.
  const requestedOptions = requestMatchesCommitted
    ? committedOptions
    : namedRequestOptions;
  const committedQuery = useQuery(committedOptions);
  const requestedQuery = useQuery(requestedOptions);
  const requestedKey = JSON.stringify(requestedOptions.queryKey);
  const requestedDataUpdateCount =
    queryClient.getQueryState(requestedOptions.queryKey)?.dataUpdateCount ?? 0;
  const requestedVersion = useRef({
    key: requestedKey,
    dataUpdateCount: requestedDataUpdateCount,
  });
  if (requestedVersion.current.key !== requestedKey) {
    requestedVersion.current = {
      key: requestedKey,
      dataUpdateCount: requestedDataUpdateCount,
    };
  }
  // Staff keeps the committed rows rendered, inactive, for sort, filter,
  // and column changes until the requested page commits. The Shortlist
  // switch changes the layout and adds shortlist-only columns that other
  // rows cannot fill, so it clears like a view change. Unresolved dynamic
  // cells render as loading placeholders, never as truthful-missing.
  const isRetainedReplacement =
    !requestMatchesCommitted &&
    committed.shortlistOnly === requested.shortlistOnly;
  const replacementKind = !isRetainedReplacement
    ? null
    : JSON.stringify([
          committed.filters,
          committed.filterCombine,
          committed.preferredJob,
          committed.unemployedOnly,
        ]) !==
        JSON.stringify([
          requested.filters,
          requested.filterCombine,
          requested.preferredJob,
          requested.unemployedOnly,
        ])
      ? "filter"
      : committed.sortBy !== requested.sortBy ||
          committed.sortDir !== requested.sortDir
        ? "sort"
        : "columns";
  const isReplacementActive = !requestMatchesCommitted;
  // A newer request stopped this one in Rust; it is pending again, never failed.
  const isRequestedSuperseded =
    requestedQuery.isError && isSupersededError(requestedQuery.error);
  const requestedError =
    requestedQuery.isError && !isRequestedSuperseded
      ? requestedQuery.error
      : null;
  const unresolvedFieldIds = useMemo(
    () =>
      new Set(
        isRetainedReplacement
          ? requested.requestedFields.filter(
              (field) => !committed.requestedFields.includes(field),
            )
          : [],
      ),
    [
      committed.requestedFields,
      isRetainedReplacement,
      requested.requestedFields,
    ],
  );
  const replacementFeedback =
    replacementKind === null ? null : requestedError ? (
      <div
        className="flex shrink-0 items-center justify-between gap-3 px-4 pb-3 text-body-sm text-error"
        role="alert"
      >
        <span>
          {replacementKind === "filter"
            ? "Could not filter staff."
            : replacementKind === "sort"
              ? "Could not sort staff."
              : "Could not load staff columns."}{" "}
          {requestedError.message}
        </span>
        <button
          type="button"
          className="h-8 shrink-0 rounded-md border border-outline px-3 text-label-md text-on-surface transition-colors duration-150 ease-out hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          onClick={() => void requestedQuery.refetch()}
        >
          Retry
        </button>
      </div>
    ) : (
      <TablePendingStatus>
        {replacementKind === "filter"
          ? "Filtering…"
          : replacementKind === "sort"
            ? "Sorting…"
            : "Loading columns…"}
      </TablePendingStatus>
    );

  // The user came back to a query whose request was superseded while it ran.
  useEffect(() => {
    if (isRequestedSuperseded && !requestedQuery.isFetching) {
      void requestedQuery.refetch();
    }
  }, [
    isRequestedSuperseded,
    requestedQuery.isFetching,
    requestedQuery.refetch,
  ]);

  useEffect(() => {
    if (
      requestedQuery.isSuccess &&
      !requestedQuery.isFetching &&
      (!requestedQuery.isStale ||
        requestedDataUpdateCount > requestedVersion.current.dataUpdateCount) &&
      !requestMatchesCommitted
    ) {
      setCommitted(requested);
    }
  }, [
    requestMatchesCommitted,
    requested,
    requestedDataUpdateCount,
    requestedQuery.isFetching,
    requestedQuery.isStale,
    requestedQuery.isSuccess,
  ]);

  const listKey = useMemo(
    () =>
      JSON.stringify([
        scope,
        committed.shortlistOnly,
        committed.preferredJob ?? "",
        committed.unemployedOnly,
        committed.filterCombine,
        committed.filters,
      ]),
    [committed, scope],
  );
  const page =
    requestMatchesCommitted || isRetainedReplacement
      ? committedQuery.data
      : undefined;
  const removeStoredColumn = useCallback(
    (metricId: string) => {
      if (isShortlist && fixedColumnIds) return;
      if (!columns.some((column) => column.id === metricId)) return;
      removeColumn(layoutId, metricId);
      if (sortBy === metricId) {
        const next = columns.find((column) => column.id !== metricId);
        if (next) {
          onSortChange(next.id, defaultDirForStaffSortField(next.id));
        }
      }
    },
    [
      columns,
      fixedColumnIds,
      isShortlist,
      layoutId,
      onSortChange,
      removeColumn,
      sortBy,
    ],
  );
  const addStoredColumn = useCallback(
    (id: string) => {
      if (!fixedColumnIds) addColumns(layoutId, [id]);
    },
    [addColumns, fixedColumnIds, layoutId],
  );
  const resetStoredColumns = useCallback(() => {
    if (fixedColumnIds) return;
    // An empty list is the store's request for the default layout.
    replaceLayout(layoutId, []);
    const defaultColumnIds =
      usePlayerTableStore.getState().layouts[layoutId].columnIds;
    // The sort stays on a visible column, as when its column is removed.
    if (!defaultColumnIds.includes(sortBy)) {
      onSortChange("ca", defaultDirForStaffSortField("ca"));
    }
  }, [fixedColumnIds, layoutId, onSortChange, replaceLayout, sortBy]);
  const moveStoredColumn = useCallback(
    (id: string, target: number) => {
      if (!fixedColumnIds) moveColumn(layoutId, id, target);
    },
    [fixedColumnIds, layoutId, moveColumn],
  );
  const resizeStoredColumn = useCallback(
    (id: string, width: number) => {
      if (!fixedColumnIds) setColumnWidth(layoutId, id, width);
    },
    [fixedColumnIds, layoutId, setColumnWidth],
  );
  const pageQueryOptions = useCallback(
    (offset: number, limit: number) =>
      staffResultsPageOptions(scope, committed, offset, limit),
    [committed, scope],
  );
  const columnsControl = (
    <ConfigurableColumnsControl
      groups={isShortlist ? STAFF_SHORTLIST_TABLE_GROUPS : STAFF_TABLE_GROUPS}
      metrics={
        isShortlist
          ? STAFF_SHORTLIST_CONFIGURABLE_METRICS
          : STAFF_CONFIGURABLE_METRICS
      }
      visibleColumnIds={fixedColumnIds ?? layout.columnIds}
      configurable={!fixedColumnIds}
      onAddColumn={addStoredColumn}
      onRemoveColumn={removeStoredColumn}
      onResetColumns={resetStoredColumns}
    />
  );
  // Dataset toggles owned by the toolbar dataset slot: the Shortlist and
  // Only unemployed switches are always offered on Staff Search, while
  // Preferred Job, which only the shortlist holds, appears only while
  // shortlisting. Page actions (Upload, Configure, Optimize) and the My
  // Staff boost stay outside the toolbar.
  const datasetToggles =
    scope === "search" ? (
      <>
        <ShortlistSwitch
          checked={shortlistOnly === true}
          onChange={onShortlistOnlyChange}
        />
        {isShortlist ? (
          // Set apart from the Shortlist switch's label before it.
          <label className="ml-2 flex items-center gap-2 text-body-md text-on-surface">
            Preferred Job
            <select
              className={selectClasses}
              value={preferredJob ?? ""}
              onChange={(event) => onPreferredJobChange?.(event.target.value)}
            >
              <option value="">All jobs</option>
              {(preferredJobOptions ?? []).map((job) => (
                <option key={job} value={job}>
                  {job}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Switch
          label="Only unemployed"
          // Without Preferred Job it follows the Shortlist switch's label.
          className={isShortlist ? undefined : "ml-2"}
          checked={unemployedOnly === true}
          onChange={(next) => onUnemployedOnlyChange?.(next)}
        />
      </>
    ) : null;
  // My Staff offers no filter surface and passes no filter callbacks:
  // summary plus grouped Columns only. Staff Search and both Staff
  // Shortlist paths share the filter toolbar.
  const renderToolbar = (summary?: ReactNode) =>
    scope !== "my-staff" && onRulesChange && onApplyFilters ? (
      <StaffFilterBar
        key="staff-dataset-toolbar"
        rules={filters}
        combine={filterCombine}
        onRulesChange={onRulesChange}
        onApply={onApplyFilters}
        summary={summary}
        columnsControl={columnsControl}
        datasetToggles={datasetToggles}
      />
    ) : (
      <TableToolbar
        key="staff-dataset-toolbar"
        toolbarLabel="Staff results toolbar"
        summary={summary}
        columnsControl={columnsControl}
        datasetToggles={datasetToggles}
      />
    );

  if (!page) {
    return (
      <Panel
        flush
        className="flex min-h-0 flex-1 flex-col"
        contentClassName="flex min-h-0 flex-1 flex-col"
      >
        {renderToolbar()}
        {requestedError ? (
          <EmptyState
            icon={SearchX}
            title="Could not load staff"
            action={
              <button
                type="button"
                onClick={() => void requestedQuery.refetch()}
              >
                Retry
              </button>
            }
          >
            {requestedError.message}
          </EmptyState>
        ) : (
          <TableSkeleton label="Loading staff results…" />
        )}
      </Panel>
    );
  }

  if (page.state === "no_current_snapshot") {
    return (
      <Panel flush>
        <EmptyState icon={DatabaseZap} title="No data loaded for this save">
          Use Load Data to read it from Football Manager.
        </EmptyState>
      </Panel>
    );
  }
  if (page.state === "no_managed_club") {
    return (
      <Panel flush>
        <EmptyState
          icon={UsersRound}
          title="Choose your managed club"
          action={
            <Link
              to="/my-club"
              hash="managed-club"
              className="inline-flex h-8 items-center rounded-md border border-outline px-4 text-label-lg text-on-surface transition-colors duration-150 ease-out hover:bg-surface-container-high"
            >
              Open Managed Club
            </Link>
          }
        >
          Choose your managed club before reviewing your staff.
        </EmptyState>
      </Panel>
    );
  }
  if (page.state === "no_shortlist") {
    return (
      <Panel
        flush
        className="flex min-h-0 flex-1 flex-col"
        contentClassName="flex min-h-0 flex-1 flex-col"
      >
        {renderToolbar()}
        <EmptyState icon={UsersRound} title="No staff shortlisted">
          Shortlist staff in FM, save the game, then use Load Data.
        </EmptyState>
      </Panel>
    );
  }
  const sortMetric = isShortlist
    ? getStaffShortlistMetric(committed.sortBy)
    : getStaffMetric(committed.sortBy);
  // Nationality sorts always use the full name: the catalog label (`Nation`)
  // must not leak into the toolbar when the column is hidden from the layout.
  const sortLabel =
    committed.sortBy === "nationality"
      ? "Nationality"
      : (sortMetric?.label ?? committed.sortBy);
  if (page.total === 0) {
    // The copy describes the committed rows, not a request still loading.
    const hasCommittedFilters =
      completeStaffFilterRules(committed.filters).length > 0;
    const hasShortlistFilter =
      Boolean(committed.preferredJob) ||
      committed.unemployedOnly ||
      hasCommittedFilters;
    return (
      <Panel
        flush
        className="flex min-h-0 flex-1 flex-col"
        contentClassName="flex min-h-0 flex-1 flex-col"
      >
        {renderToolbar(
          <p className="text-body-md text-on-surface-variant">
            <span className="text-on-surface">{formatCount(page.total)}</span>{" "}
            staff · sorted by {sortLabel} (
            {committed.sortDir === "asc" ? "ascending" : "descending"})
          </p>,
        )}
        {replacementFeedback}
        <EmptyState
          icon={scope === "my-staff" || isShortlist ? UsersRound : SearchX}
          title={
            scope === "my-staff"
              ? "No staff at your managed club"
              : isShortlist
                ? hasShortlistFilter
                  ? "No shortlist staff match these filters"
                  : "No shortlisted staff in this snapshot"
                : hasCommittedFilters
                  ? "No staff match these filters"
                  : "No staff in snapshot"
          }
        >
          {scope === "my-staff"
            ? null
            : isShortlist
              ? hasShortlistFilter
                ? "Clear filters to see more staff."
                : "Use Load Data to read the shortlist again."
              : hasCommittedFilters
                ? "Clear filters to see more staff."
                : null}
        </EmptyState>
      </Panel>
    );
  }

  const requestedRoleFields = committed.requestedFields.filter((field) =>
    field.startsWith("role."),
  );
  const allScoresUnavailable =
    requestedRoleFields.length > 0 &&
    page.staff.length > 0 &&
    page.staff.every((staff) =>
      requestedRoleFields.every(
        (field) =>
          staff.dynamicValues?.[field] === null ||
          staff.dynamicValues?.[field] === undefined,
      ),
    );
  return (
    <Panel
      flush
      className="flex min-h-0 flex-1 flex-col"
      contentClassName="flex min-h-0 flex-1 flex-col"
    >
      {scope === "my-staff" && actionsHost
        ? createPortal(
            <MyStaffCaBoost
              pending={boostContextIsCurrent && boost.isPending}
              disabled={
                boostContextIsCurrent && boost.data?.recoveryRequired === true
              }
              error={boostContextIsCurrent ? boost.error : null}
              onBoost={(onProgress) =>
                boost.mutateAsync({
                  snapshotId: activeSnapshotId ?? 0,
                  onProgress,
                })
              }
              onOpenConfirmation={boost.reset}
              fallbackFocusTo={() => boostOutcomeRef.current}
            />,
            actionsHost,
          )
        : null}
      <div
        ref={boostOutcomeRef}
        data-testid="staff-boost-outcome"
        tabIndex={-1}
        className={
          scope === "my-staff"
            ? "min-h-6 shrink-0 rounded-sm px-4 text-body-sm break-words focus:outline-2 focus:outline-offset-[-2px] focus:outline-primary"
            : undefined
        }
      >
        {scope === "my-staff" && boostContextIsCurrent && !boost.isPending ? (
          <MyStaffBoostOutcome result={boost.data} error={boost.error} />
        ) : null}
      </div>
      {renderToolbar(
        <p className="text-body-md text-on-surface-variant">
          <span className="text-on-surface">{formatCount(page.total)}</span>{" "}
          staff · sorted by {sortLabel} (
          {committed.sortDir === "asc" ? "ascending" : "descending"})
        </p>,
      )}
      {replacementFeedback}
      {allScoresUnavailable ? (
        <p
          role="status"
          className="shrink-0 px-4 pb-3 text-body-sm text-warning"
        >
          Staff role scores are unavailable for this snapshot. Update the Bridge
          and run Load Data to calculate them.
        </p>
      ) : null}
      {/* The table fades in once when it replaces the loading skeleton; a
          sort or filter remounts only the keyed table inside. */}
      <div className="flex min-h-0 flex-1 animate-enter flex-col">
        <StaffSearchTable
          key={listKey}
          total={page.total}
          sortBy={committed.sortBy}
          sortDir={committed.sortDir}
          columns={columns}
          identity={identity}
          pageQueryOptions={pageQueryOptions}
          firstPageQueryOptions={committedOptions}
          isReplacementActive={isReplacementActive}
          unresolvedFieldIds={unresolvedFieldIds}
          caption={
            scope === "my-staff"
              ? "Staff overview"
              : isShortlist
                ? "Staff Shortlist"
                : "Staff search results"
          }
          testId={`${layoutId}-results-scroller`}
          onSortChange={onSortChange}
          onAddColumn={addStoredColumn}
          onRemoveColumn={removeStoredColumn}
          onMoveColumn={moveStoredColumn}
          onResizeColumn={resizeStoredColumn}
          onRowActivate={onRowActivate}
          shortlist={isShortlist}
          configurable={!fixedColumnIds}
        />
      </div>
    </Panel>
  );
}
