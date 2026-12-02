import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { UsersRound } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { NationalityCell } from "@/components/player-table/nationality-cell";
import {
  ConfigurableColumnsControl,
  type PlayerTableColumn,
  PlayerTableHeader,
} from "@/components/player-table/player-table-header";
import {
  formatPlayerDynamicCell as formatDynamicCell,
  formatPlayerBasicCell,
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
  VirtualizedPlayerTable,
} from "@/components/player-table/virtualized-player-table";
import { Button } from "@/components/ui/button/button";
import { EmptyState } from "@/components/ui/empty-state/empty-state";
import { Panel } from "@/components/ui/panel/panel";
import { Skeleton, TableSkeleton } from "@/components/ui/skeleton/skeleton";
import {
  isIdentityColumnId,
  usePlayerTableStore,
} from "@/stores/use-player-table-store";
import { cn } from "@/utils/cn";
import { formatCount } from "@/utils/format";
import { getPlayerMetric } from "@/utils/player-metrics";
import { SUGGESTED_TRAINING_COLUMN_ID } from "@/utils/suggested-training";
import type { SquadPlayerPageContext } from "../api/squad-keys";
import {
  SQUAD_PAGE_SIZE,
  squadPlayersQueryOptions,
} from "../api/squad-players-query-options";
import type { SquadPlayer } from "../types/squad-player";
import type { SquadSortDir, SquadSortField } from "../types/squad-sort";
import {
  defaultDirForSquadSortField,
  SQUAD_SORT_FIELDS,
} from "../types/squad-sort";
import {
  getSquadTableMetric,
  SQUAD_HEADER_METRICS,
  squadRequestedFields,
} from "../utils/squad-columns";

type BasicSquadSortField = (typeof SQUAD_SORT_FIELDS)[number];
type TableColumn = PlayerTableColumn;

type SquadOverviewPanelProps = {
  actions?: ReactNode;
  identityGraphics?: (player: SquadPlayer | undefined) => {
    portrait?: ReactNode;
    crest?: ReactNode;
  };
  feedback?: ReactNode;
  feedbackRef?: RefObject<HTMLDivElement | null>;
  sortBy: SquadSortField;
  sortDir: SquadSortDir;
  onSortChange: (sortBy: SquadSortField, sortDir: SquadSortDir) => void;
  pageContext: SquadPlayerPageContext;
};

function SquadFeedbackSlot({
  feedback,
  feedbackRef,
}: Pick<SquadOverviewPanelProps, "feedback" | "feedbackRef">) {
  return (
    <div
      ref={feedbackRef}
      data-testid="squad-boost-feedback"
      tabIndex={-1}
      className="flex min-h-6 shrink-0 items-center px-4 text-body-sm break-words focus:outline-2 focus:outline-offset-[-2px] focus:outline-primary"
    >
      <div className="min-w-0 max-w-full">{feedback}</div>
    </div>
  );
}

/** Holds the "N players · sorted by" line's height while the first page loads. */
function SquadSummarySkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex h-[1lh] animate-enter-late items-center"
    >
      <Skeleton className="h-3 w-56" />
    </div>
  );
}

function nextSort(
  currentBy: SquadSortField,
  currentDir: SquadSortDir,
  clicked: SquadSortField,
) {
  if (clicked === currentBy) {
    return {
      sortBy: currentBy,
      sortDir: currentDir === "asc" ? ("desc" as const) : ("asc" as const),
    };
  }
  return {
    sortBy: clicked,
    sortDir: defaultDirForSquadSortField(clicked),
  };
}

export function tableColumnForMetric(
  metricId: string,
  width: number | undefined,
): TableColumn | undefined {
  const metric = getSquadTableMetric(metricId) ?? getPlayerMetric(metricId);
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

export const SQUAD_CONFIGURABLE_METRICS = SQUAD_HEADER_METRICS.filter(
  (metric) => !isIdentityColumnId(metric.id),
);

function SquadIdentityCell({
  name,
  club,
  division,
  loanedOut,
  portrait,
  crest,
}: {
  name: string | undefined;
  club: string | null | undefined;
  division: string | null | undefined;
  loanedOut: boolean | undefined;
  portrait?: ReactNode;
  crest?: ReactNode;
}) {
  const clubContext =
    name === undefined
      ? null
      : [club, division]
          .filter((value): value is string => value !== null && value !== "")
          .join(" · ");
  const context =
    loanedOut && clubContext ? `On loan at ${clubContext}` : clubContext;
  return (
    <div className="flex h-table-row-height-two-line items-center gap-2 px-2">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm bg-surface-container-high">
        {portrait}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className="block truncate text-body-sm text-on-surface"
          title={name}
        >
          {name ?? "…"}
        </span>
        {name !== undefined ? (
          <span className="flex min-w-0 items-center gap-1 text-[11px] leading-4 text-on-surface-variant">
            <span className="flex h-3 w-3 shrink-0 items-center justify-center rounded-[2px] bg-surface-container-high">
              {crest}
            </span>
            {context ? (
              <span
                className={cn("block truncate", loanedOut && "text-info")}
                title={context}
              >
                {context}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
    </div>
  );
}

/**
 * Players the club has loaned out stay listed with a steel tint, as FM's own Squad lists them.
 * The sticky player cell is opaque, so it mixes the same tint into its own surface.
 */
function loanedOutRowClassName(player: SquadPlayer) {
  return player.loanedOut
    ? "bg-info/10 [&>td:first-child]:bg-[color-mix(in_oklab,var(--color-info)_10%,var(--color-surface-container))]"
    : undefined;
}

export const SQUAD_TABLE_GROUPS: TableGroupInput = {
  groups: [
    { id: "profile", label: "Profile" },
    { id: "ability", label: "Ability" },
    { id: "market", label: "Market" },
    { id: "development", label: "Development" },
    { id: "role-fit", label: "Role Fit" },
  ],
  groupForColumn: (columnId) => {
    if (columnId === SUGGESTED_TRAINING_COLUMN_ID) {
      return "development";
    }
    if (
      columnId.startsWith("role.") ||
      columnId.startsWith("potential_role.") ||
      columnId === "club_dna"
    ) {
      return "role-fit";
    }
    switch (
      (getSquadTableMetric(columnId) ?? getPlayerMetric(columnId))?.category
    ) {
      case "identity":
        return "profile";
      case "ability-reputation":
      case "visible-attributes":
      case "hidden-attributes":
      case "personality":
        return "ability";
      case "club-contract":
        return "market";
      case "position-suitability":
      case "current-role-scores":
      case "potential-role-scores":
        return "role-fit";
      default:
        return "other";
    }
  },
};

function SquadOverviewTable({
  total,
  sortBy,
  sortDir,
  columns,
  identity,
  requestedFields,
  onSortChange,
  onAddColumn,
  onRemoveColumn,
  onMoveColumn,
  onResizeColumn,
  pageContext,
  firstPageQueryOptions,
  isReplacementActive,
  unresolvedFieldIds,
}: {
  total: number;
  sortBy: SquadSortField;
  sortDir: SquadSortDir;
  columns: TableColumn[];
  identity: ConfigurableTableIdentity<SquadPlayer>;
  requestedFields: string[];
  onSortChange: SquadOverviewPanelProps["onSortChange"];
  onAddColumn: (metricId: string) => void;
  onRemoveColumn: (metricId: string) => void;
  onMoveColumn: (metricId: string, targetIndex: number) => void;
  onResizeColumn: (metricId: string, width: number) => void;
  pageContext: SquadPlayerPageContext;
  firstPageQueryOptions: ReturnType<typeof squadPlayersQueryOptions>;
  isReplacementActive: boolean;
  unresolvedFieldIds: ReadonlySet<string>;
}) {
  const navigate = useNavigate();
  // Stable inputs keep the memoized header and rows from re-rendering on
  // scroll; each hook lists every value its output reads.
  const handleHeaderSort = useCallback(
    (metricId: SquadSortField) => {
      const next = nextSort(sortBy, sortDir, metricId);
      onSortChange(next.sortBy, next.sortDir);
    },
    [onSortChange, sortBy, sortDir],
  );
  const renderHeader = useCallback<ConfigurableTableRenderHeader<SquadPlayer>>(
    ({ identity, columns: tableColumns, fixedColumns }) => (
      <PlayerTableHeader
        columns={tableColumns}
        fixedColumns={fixedColumns}
        groups={SQUAD_TABLE_GROUPS}
        identity={identity}
        metrics={SQUAD_CONFIGURABLE_METRICS}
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
      handleHeaderSort,
      onAddColumn,
      onMoveColumn,
      onRemoveColumn,
      onResizeColumn,
      sortBy,
      sortDir,
    ],
  );
  const pageQueryOptions = useCallback(
    (offset: number, limit: number) =>
      squadPlayersQueryOptions(
        offset,
        limit,
        sortBy,
        sortDir,
        requestedFields,
        pageContext,
      ),
    [pageContext, requestedFields, sortBy, sortDir],
  );
  const handlePlayerActivate = useCallback(
    (player: SquadPlayer) => {
      void navigate({
        to: "/players/$uid",
        params: { uid: String(player.uid) },
        search: {},
      });
    },
    [navigate],
  );
  const renderCells = useCallback(
    (row: SquadPlayer | undefined) =>
      columns.map((column) => {
        // Fields the replacement query has not delivered yet render as
        // loading, never as truthful-missing.
        const player = unresolvedFieldIds.has(column.id) ? undefined : row;
        if (column.id === SUGGESTED_TRAINING_COLUMN_ID) {
          if (player === undefined) {
            return (
              <td key={column.id} className={`${TEXT_CELL} text-on-surface`}>
                …
              </td>
            );
          }
          const suggestion = player.suggestedTraining;
          return (
            <td
              key={column.id}
              className={`${TEXT_CELL} text-on-surface`}
              aria-label={suggestion ?? "No suggested training"}
            >
              {suggestion ?? "—"}
            </td>
          );
        }
        if (!(SQUAD_SORT_FIELDS as readonly string[]).includes(column.id)) {
          if (
            column.id === "club_dna" ||
            column.id.startsWith("role.") ||
            column.id.startsWith("potential_role.")
          ) {
            const score = player?.dynamicValues?.[column.id];
            return (
              <td key={column.id} className={NUM_CELL}>
                <TableScoreContent
                  score={score}
                  roleName={column.label}
                  isLoading={player === undefined}
                />
              </td>
            );
          }
          const text = formatDynamicCell(player, column.id);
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
        if (column.id === "nationality" && player) {
          return (
            <td
              key={column.id}
              className="h-table-row-height-two-line px-2 align-middle text-on-surface"
            >
              <NationalityCell nationalities={player.nationalities} />
            </td>
          );
        }
        const cell = formatPlayerBasicCell(
          player,
          column.id as BasicSquadSortField,
        );
        return (
          <td
            key={column.id}
            className={
              cell.numeric
                ? NUM_CELL
                : `${TEXT_CELL} ${column.id === "age" || column.id === "division" ? "text-on-surface-variant" : "text-on-surface"}`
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
    <VirtualizedPlayerTable
      caption="Squad overview"
      columnCount={columns.length}
      columns={columns}
      identity={identity}
      renderHeader={renderHeader}
      firstPageQueryOptions={firstPageQueryOptions}
      isReplacementActive={isReplacementActive}
      pageQueryOptions={pageQueryOptions}
      pageSize={SQUAD_PAGE_SIZE}
      renderCells={renderCells}
      getRowClassName={loanedOutRowClassName}
      testId="squad-overview-scroller"
      total={total}
      onPlayerActivate={handlePlayerActivate}
    />
  );
}

export function SquadOverviewPanel({
  actions,
  feedback,
  feedbackRef,
  sortBy,
  sortDir,
  onSortChange,
  pageContext,
  identityGraphics,
}: SquadOverviewPanelProps) {
  const layout = usePlayerTableStore((state) => state.layouts.squad);
  const addColumns = usePlayerTableStore((state) => state.addColumns);
  const removeStoredColumn = usePlayerTableStore((state) => state.removeColumn);
  const moveStoredColumn = usePlayerTableStore((state) => state.moveColumn);
  const setColumnWidth = usePlayerTableStore((state) => state.setColumnWidth);
  const replaceLayout = usePlayerTableStore((state) => state.replaceLayout);
  const identityWidth = usePlayerTableStore(
    (state) => state.layouts.squad.identityWidth,
  );
  const setIdentityWidth = usePlayerTableStore(
    (state) => state.setIdentityWidth,
  );
  const identity = useMemo<ConfigurableTableIdentity<SquadPlayer>>(
    () => ({
      id: "identity",
      label: "Player",
      width: identityWidth,
      onResize: (width) => setIdentityWidth("squad", width),
      renderCell: (player) => (
        <SquadIdentityCell
          name={player?.name}
          club={player?.club}
          division={player?.division}
          loanedOut={player?.loanedOut}
          portrait={identityGraphics?.(player)?.portrait}
          crest={identityGraphics?.(player)?.crest}
        />
      ),
    }),
    [identityGraphics, identityWidth, setIdentityWidth],
  );
  const columns = useMemo<TableColumn[]>(
    () =>
      layout.columnIds.flatMap((metricId) => {
        const column = tableColumnForMetric(metricId, layout.widths[metricId]);
        return column ? [column] : [];
      }),
    [layout],
  );
  const requestedFields = useMemo(
    () => squadRequestedFields(layout.columnIds),
    [layout.columnIds],
  );
  const requested = useMemo(
    () => ({ sortBy, sortDir, requestedFields, pageContext }),
    [pageContext, requestedFields, sortBy, sortDir],
  );
  const [committed, setCommitted] = useState(requested);
  const committedOptions = squadPlayersQueryOptions(
    0,
    SQUAD_PAGE_SIZE,
    committed.sortBy,
    committed.sortDir,
    committed.requestedFields,
    committed.pageContext,
  );
  const requestedOptions = squadPlayersQueryOptions(
    0,
    SQUAD_PAGE_SIZE,
    requested.sortBy,
    requested.sortDir,
    requested.requestedFields,
    requested.pageContext,
  );
  const committedQuery = useQuery(committedOptions);
  const requestedQuery = useQuery(requestedOptions);
  const queryClient = useQueryClient();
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
  const requestMatchesCommitted =
    JSON.stringify(committedOptions.queryKey) ===
    JSON.stringify(requestedOptions.queryKey);
  // The committed rows stay rendered, inactive, for every change inside the
  // same page context; a context change clears them.
  const isRetainedReplacement =
    !requestMatchesCommitted &&
    JSON.stringify(committed.pageContext) ===
      JSON.stringify(requested.pageContext);
  const replacementKind = !isRetainedReplacement
    ? null
    : committed.sortBy !== requested.sortBy ||
        committed.sortDir !== requested.sortDir
      ? "sort"
      : "columns";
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
  const isReplacementActive = !requestMatchesCommitted;
  const replacementFeedback =
    replacementKind === null ? null : requestedQuery.isError ? (
      <div
        className="flex shrink-0 items-center justify-between gap-3 px-4 pb-3 text-body-sm text-error"
        role="alert"
      >
        <span>
          {replacementKind === "sort"
            ? "Could not sort squad."
            : "Could not load squad columns."}{" "}
          {requestedQuery.error.message}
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
        {replacementKind === "columns"
          ? "Loading columns…"
          : requested.sortBy.startsWith("potential_role.")
            ? "Calculating and sorting…"
            : "Sorting…"}
      </TablePendingStatus>
    );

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

  const addColumn = useCallback(
    (metricId: string) => addColumns("squad", [metricId]),
    [addColumns],
  );
  const removeColumn = useCallback(
    (metricId: string) => {
      const remainingColumns = columns.filter(
        (column) => column.id !== metricId,
      );
      if (remainingColumns.length === columns.length) {
        return;
      }
      removeStoredColumn("squad", metricId);
      if (requested.sortBy !== metricId) {
        return;
      }
      const nextColumn =
        remainingColumns.find((column) => column.id === "ca") ??
        remainingColumns[0];
      if (!nextColumn) {
        return;
      }
      onSortChange(nextColumn.id, defaultDirForSquadSortField(nextColumn.id));
    },
    [columns, onSortChange, removeStoredColumn, requested.sortBy],
  );
  const resetColumns = useCallback(() => {
    // An empty list is the store's request for the default layout.
    replaceLayout("squad", []);
    const defaultColumnIds =
      usePlayerTableStore.getState().layouts.squad.columnIds;
    // The sort stays on a visible column, as when its column is removed.
    if (!defaultColumnIds.includes(requested.sortBy)) {
      onSortChange("ca", defaultDirForSquadSortField("ca"));
    }
  }, [onSortChange, replaceLayout, requested.sortBy]);
  const moveColumn = useCallback(
    (metricId: string, targetIndex: number) =>
      moveStoredColumn("squad", metricId, targetIndex),
    [moveStoredColumn],
  );
  const resizeColumn = useCallback(
    (metricId: string, width: number) =>
      setColumnWidth("squad", metricId, width),
    [setColumnWidth],
  );

  const dirLabel = committed.sortDir === "asc" ? "ascending" : "descending";
  const sortMetric = getPlayerMetric(committed.sortBy);
  const sortLabel = sortMetric ? sortMetric.label : committed.sortBy;
  const columnsControl = (
    <ConfigurableColumnsControl
      groups={SQUAD_TABLE_GROUPS}
      metrics={SQUAD_CONFIGURABLE_METRICS}
      visibleColumnIds={layout.columnIds}
      onAddColumn={addColumn}
      onRemoveColumn={removeColumn}
      onResetColumns={resetColumns}
    />
  );
  // Squad offers no filter surface: the shared toolbar hosts only the
  // count/sort summary and the grouped Columns control. Boosts, uploads,
  // and squad actions stay in the feature-owned Panel actions above.
  const renderToolbar = (summary?: ReactNode) => (
    <TableToolbar
      toolbarLabel="Squad results toolbar"
      summary={summary}
      columnsControl={columnsControl}
    />
  );
  const page =
    requestMatchesCommitted || isRetainedReplacement
      ? committedQuery.data
      : undefined;
  if (!page && requestedQuery.isError) {
    return (
      <Panel actions={actions} flush>
        <SquadFeedbackSlot feedback={feedback} feedbackRef={feedbackRef} />
        {renderToolbar()}
        <EmptyState
          icon={UsersRound}
          title="Could not load squad"
          action={
            <Button
              variant="secondary"
              className="mt-2"
              onClick={() => void requestedQuery.refetch()}
            >
              Retry
            </Button>
          }
        >
          {requestedQuery.error.message}
        </EmptyState>
      </Panel>
    );
  }

  if (!page) {
    // The full-height table's box, so the rows replace the placeholder in place.
    return (
      <Panel
        actions={actions}
        flush
        className="flex min-h-0 flex-1 flex-col"
        contentClassName="flex min-h-0 flex-1 flex-col"
      >
        <SquadFeedbackSlot feedback={feedback} feedbackRef={feedbackRef} />
        {renderToolbar(<SquadSummarySkeleton />)}
        <TableSkeleton label="Loading squad overview…" />
      </Panel>
    );
  }

  if (page.total === 0) {
    return (
      <Panel actions={actions} flush>
        <SquadFeedbackSlot feedback={feedback} feedbackRef={feedbackRef} />
        {renderToolbar(
          <p className="text-body-md text-on-surface-variant">
            <span className="text-on-surface">{formatCount(page.total)}</span>{" "}
            players · sorted by {sortLabel} ({dirLabel})
          </p>,
        )}
        {replacementFeedback}
        <EmptyState icon={UsersRound} title="No players at your managed club" />
      </Panel>
    );
  }

  return (
    <Panel
      actions={actions}
      flush
      className="flex min-h-0 flex-1 flex-col"
      contentClassName="flex min-h-0 flex-1 flex-col"
    >
      <SquadFeedbackSlot feedback={feedback} feedbackRef={feedbackRef} />
      {renderToolbar(
        <p className="text-body-md text-on-surface-variant">
          <span className="text-on-surface">{formatCount(page.total)}</span>{" "}
          {page.total === 1 ? "player" : "players"} · sorted by {sortLabel} (
          {dirLabel})
        </p>,
      )}
      {replacementFeedback}
      <div className="flex min-h-0 flex-1 animate-enter flex-col">
        <SquadOverviewTable
          total={page.total}
          sortBy={committed.sortBy}
          sortDir={committed.sortDir}
          columns={columns}
          identity={identity}
          requestedFields={committed.requestedFields}
          pageContext={committed.pageContext}
          firstPageQueryOptions={committedOptions}
          isReplacementActive={isReplacementActive}
          unresolvedFieldIds={unresolvedFieldIds}
          onSortChange={onSortChange}
          onAddColumn={addColumn}
          onRemoveColumn={removeColumn}
          onMoveColumn={moveColumn}
          onResizeColumn={resizeColumn}
        />
      </div>
    </Panel>
  );
}
