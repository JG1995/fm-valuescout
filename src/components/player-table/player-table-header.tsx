import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  ChevronDown,
  ChevronUp,
  EllipsisVertical,
  Filter,
  MoveLeft,
  MoveRight,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button/button";
import { fieldClasses } from "@/components/ui/field/field-styles";
import {
  groupsForMetrics,
  MetricPicker,
  type MetricPickerMetric,
} from "@/components/ui/player-metric-picker";
import { Tooltip } from "@/components/ui/tooltip/tooltip";
import {
  PLAYER_METRICS,
  PLAYER_TABLE_MAX_COLUMN_WIDTH,
  PLAYER_TABLE_MIN_COLUMN_WIDTH,
  type PlayerMetricAlignment,
} from "@/utils/player-metrics";
import {
  resolveGroupedMetrics,
  resolveTableGroupRuns,
  type TableGroupInput,
} from "./table-groups";

const KEYBOARD_RESIZE_STEP = 16;

const MENU_ITEM_CLASSES =
  "flex w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-label-md text-on-surface hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-45";

export const IDENTITY_COLUMN_MIN_WIDTH = 240;
export const IDENTITY_COLUMN_DEFAULT_WIDTH = 280;
export const IDENTITY_COLUMN_MAX_WIDTH = 360;

export function clampIdentityWidth(width: number | undefined): number {
  if (!Number.isFinite(width)) {
    return IDENTITY_COLUMN_DEFAULT_WIDTH;
  }
  return Math.min(
    IDENTITY_COLUMN_MAX_WIDTH,
    Math.max(IDENTITY_COLUMN_MIN_WIDTH, width as number),
  );
}

/**
 * Storage-agnostic identity header contract. The shared shell owns the
 * region order, stickiness, and body cells; the header alone renders the
 * identity `<th>` from this object. The caller-owned `renderCell` lives on
 * the shell-level `ConfigurableTableIdentity` extension; the header never
 * touches row data, the store, or table IDs.
 */
export type ConfigurableTableIdentityHeader = {
  id: string;
  label: string;
  width?: number;
  onResize: (width: number) => void;
};

export type ConfigurableTableColumn = {
  id: string;
  label: string;
  align: PlayerMetricAlignment;
  width: number;
  /**
   * Smaller role context shown inline after the compact primary label.
   * Only tactic leaves supply this; other leaves render `label` alone.
   */
  secondaryLabel?: string;
  /**
   * Complete accessible name for the leaf (tactic full definition).
   * Used for the header cell, sort button, menu, and resize handle so the
   * compact primary never costs screen-reader users information.
   */
  accessibleLabel?: string;
};

export type ConfigurableTableFixedColumn = ConfigurableTableColumn;

export type ConfigurableTableMetric = MetricPickerMetric & {
  align: PlayerMetricAlignment;
  defaultWidth: number;
  sortable: boolean;
};

export type ConfigurableTableHeaderProps = {
  columns: readonly ConfigurableTableColumn[];
  fixedColumns?: readonly ConfigurableTableFixedColumn[];
  groups?: TableGroupInput;
  identity?: ConfigurableTableIdentityHeader;
  configurable?: boolean;
  sortable?: boolean;
  metrics: readonly ConfigurableTableMetric[];
  sortBy: string;
  sortDir: "asc" | "desc";
  onSortChange: (metricId: string) => void;
  onAddColumn: (metricId: string) => void;
  onRemoveColumn: (metricId: string) => void;
  onMoveColumn: (metricId: string, targetIndex: number) => void;
  onResizeColumn: (metricId: string, width: number) => void;
  /** Adds Sort ascending / descending to sortable columns' menus. */
  onSortDirection?: (metricId: string, dir: "asc" | "desc") => void;
  /** Adds "Filter by …" to the menus of columns it accepts. */
  onFilterColumn?: (metricId: string) => void;
  canFilterColumn?: (metricId: string) => boolean;
};

export type PlayerTableColumn = ConfigurableTableColumn;
type PlayerTableHeaderProps = Omit<ConfigurableTableHeaderProps, "metrics"> & {
  metrics?: readonly ConfigurableTableMetric[];
};

function ColumnResizeHandle({
  label,
  width,
  onResize,
  minWidth = PLAYER_TABLE_MIN_COLUMN_WIDTH,
  maxWidth = PLAYER_TABLE_MAX_COLUMN_WIDTH,
}: {
  label: string;
  width: number;
  onResize: (width: number) => void;
  minWidth?: number;
  maxWidth?: number;
}) {
  const handleRef = useRef<HTMLHRElement>(null);
  const activePointerRef = useRef<{
    id: number;
    startX: number;
    startWidth: number;
  } | null>(null);
  const releasePointer = () => {
    const activePointer = activePointerRef.current;
    const handle = handleRef.current;
    if (activePointer && handle?.hasPointerCapture?.(activePointer.id)) {
      handle.releasePointerCapture(activePointer.id);
    }
    activePointerRef.current = null;
  };

  useEffect(
    () => () => {
      const activePointer = activePointerRef.current;
      const handle = handleRef.current;
      if (activePointer && handle?.hasPointerCapture?.(activePointer.id)) {
        handle.releasePointerCapture(activePointer.id);
      }
    },
    [],
  );

  return (
    <hr
      ref={handleRef}
      aria-label={`Resize ${label} column`}
      aria-orientation="vertical"
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      aria-valuetext={`${width} pixels`}
      tabIndex={0}
      className="absolute inset-y-0 right-0 z-20 w-2 cursor-col-resize touch-none rounded-sm border-0 hover:bg-primary/40 focus-visible:bg-primary focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
        activePointerRef.current = {
          id: event.pointerId,
          startX: event.clientX,
          startWidth: width,
        };
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => {
        const activePointer = activePointerRef.current;
        if (!activePointer || activePointer.id !== event.pointerId) {
          return;
        }
        onResize(
          activePointer.startWidth + event.clientX - activePointer.startX,
        );
      }}
      onPointerUp={releasePointer}
      onPointerCancel={releasePointer}
      onLostPointerCapture={() => {
        activePointerRef.current = null;
      }}
      onKeyDown={(event) => {
        switch (event.key) {
          case "ArrowLeft":
            event.preventDefault();
            onResize(width - KEYBOARD_RESIZE_STEP);
            break;
          case "ArrowRight":
            event.preventDefault();
            onResize(width + KEYBOARD_RESIZE_STEP);
            break;
          case "Home":
            event.preventDefault();
            onResize(minWidth);
            break;
          case "End":
            event.preventDefault();
            onResize(maxWidth);
            break;
        }
      }}
    />
  );
}

function ConfigurableTableHeaderView({
  columns,
  fixedColumns = [],
  groups,
  identity,
  configurable = true,
  sortable = true,
  metrics,
  sortBy,
  sortDir,
  onSortChange,
  onAddColumn,
  onRemoveColumn,
  onMoveColumn,
  onResizeColumn,
  onSortDirection,
  onFilterColumn,
  canFilterColumn,
}: ConfigurableTableHeaderProps) {
  const [openColumnId, setOpenColumnId] = useState<string | null>(null);
  const [pickingColumnId, setPickingColumnId] = useState<string | null>(null);
  // Tactic full-definition disclosure: keyboard focus or hover on a compact
  // leaf reveals the complete definition beside it. State (not pure CSS)
  // keeps the reveal provable in the contract tests; `title` only
  // supplements and never satisfies the requirement on its own.
  const [revealedColumnId, setRevealedColumnId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef(new Map<string, HTMLButtonElement>());
  // No currently supplied catalog contains `sortable: false`, so listing
  // every not-yet-visible metric keeps all existing Add menus unchanged
  // while letting a valid non-sortable Squad-only entry stay re-addable.
  const availableMetrics = useMemo(
    () =>
      metrics.filter(
        (metric) => !columns.some((column) => column.id === metric.id),
      ),
    [columns, metrics],
  );
  const metricById = useMemo(
    () => new Map(metrics.map((metric) => [metric.id, metric])),
    [metrics],
  );

  useEffect(() => {
    if (!openColumnId) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      const menu = menuRef.current;
      if (menu && !event.composedPath().includes(menu)) {
        setOpenColumnId(null);
        setPickingColumnId(null);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", handlePointerDown, true);
  }, [openColumnId]);

  useEffect(() => {
    if (openColumnId) {
      menuRef.current
        ?.querySelector<HTMLButtonElement>(
          pickingColumnId
            ? "button"
            : 'button[role="menuitem"]:not([disabled])',
        )
        ?.focus();
    }
  }, [openColumnId, pickingColumnId]);

  const closeMenu = () => {
    const columnId = openColumnId;
    setOpenColumnId(null);
    setPickingColumnId(null);
    if (columnId) {
      triggerRefs.current.get(columnId)?.focus();
    }
  };

  const groupRuns = resolveTableGroupRuns(columns, groups);
  const grouped = groupRuns.length > 0;
  const identityWidth = clampIdentityWidth(identity?.width);
  // The sole identity header cell: resize handle only, never a sort
  // affordance, context menu, or remove path. It leads the group row with
  // rowSpan 2 so the grouped + leaf context stays visible beside it.
  const identityHeaderCell = identity ? (
    <th
      key={identity.id}
      scope="col"
      aria-label={identity.label}
      rowSpan={2}
      className="relative sticky left-0 z-20 h-table-header-height bg-surface-container-lowest px-2 text-left"
    >
      <span className="block truncate pr-1 text-label-md tracking-normal text-on-surface-variant">
        {identity.label}
      </span>
      <ColumnResizeHandle
        label={identity.label}
        width={identityWidth}
        minWidth={IDENTITY_COLUMN_MIN_WIDTH}
        maxWidth={IDENTITY_COLUMN_MAX_WIDTH}
        onResize={(width) => identity.onResize(clampIdentityWidth(width))}
      />
    </th>
  ) : null;

  return (
    <thead className="sticky top-0 z-10">
      {grouped ? (
        <tr className="bg-surface-container-lowest">
          {identityHeaderCell}
          {groupRuns.map((run) => (
            <th
              key={`${run.group.id}-${run.startIndex}`}
              scope="colgroup"
              colSpan={run.span}
              className="h-table-header-height px-2 text-center text-label-md text-on-surface-variant uppercase"
            >
              <span className="block truncate">{run.group.label}</span>
            </th>
          ))}
          {fixedColumns.map((column) => (
            <th
              key={column.id}
              scope="col"
              aria-label={column.label}
              rowSpan={2}
              className={`h-table-header-height px-2 ${
                column.align === "right" ? "text-right" : "text-left"
              }`}
            >
              <span className="text-label-md tracking-normal text-on-surface-variant">
                {column.label}
              </span>
            </th>
          ))}
        </tr>
      ) : null}
      <tr className="bg-surface-container-lowest">
        {grouped ? null : identityHeaderCell}
        {columns.map((column) => {
          const active = column.id === sortBy;
          const open = openColumnId === column.id;
          const picking = pickingColumnId === column.id;
          const columnIndex = columns.findIndex(({ id }) => id === column.id);
          // A supplied non-sortable metric (today only the Squad-only
          // Suggested Training entry) keeps no sort affordance at all.
          const columnSortable =
            sortable && metricById.get(column.id)?.sortable !== false;
          const ariaSort = active
            ? sortDir === "asc"
              ? "ascending"
              : "descending"
            : "none";
          const Caret = sortDir === "asc" ? ChevronUp : ChevronDown;
          // Tactic leaves carry the complete definition as their accessible
          // name while showing only the compact primary + role context.
          const accessibleName = column.accessibleLabel ?? column.label;
          const revealed =
            column.accessibleLabel !== undefined &&
            revealedColumnId === column.id;

          return (
            <th
              key={column.id}
              scope="col"
              aria-label={accessibleName}
              aria-sort={columnSortable ? ariaSort : undefined}
              className={`group/header relative h-table-header-height px-2 ${
                column.align === "right" ? "text-right" : "text-left"
              }`}
              onContextMenu={
                configurable
                  ? (event) => {
                      event.preventDefault();
                      setOpenColumnId(column.id);
                      setPickingColumnId(null);
                    }
                  : undefined
              }
              onMouseEnter={
                column.accessibleLabel !== undefined
                  ? () => setRevealedColumnId(column.id)
                  : undefined
              }
              onMouseLeave={
                column.accessibleLabel !== undefined
                  ? () =>
                      setRevealedColumnId((current) =>
                        current === column.id ? null : current,
                      )
                  : undefined
              }
            >
              <div className="flex min-w-0 items-center justify-between gap-1 pr-1">
                <button
                  ref={(element) => {
                    if (element) {
                      triggerRefs.current.set(column.id, element);
                    } else {
                      triggerRefs.current.delete(column.id);
                    }
                  }}
                  type="button"
                  aria-keyshortcuts="Shift+F10"
                  aria-label={column.accessibleLabel}
                  title={
                    columnSortable
                      ? `${accessibleName}: click to sort; right-click or press Shift+F10 for column options`
                      : accessibleName
                  }
                  className={`inline-flex w-full min-w-0 items-center gap-1 truncate text-label-md tracking-normal ${
                    column.align === "right" ? "justify-end" : "justify-start"
                  } ${active ? "text-primary" : "text-on-surface-variant"}`}
                  onClick={
                    columnSortable ? () => onSortChange(column.id) : undefined
                  }
                  onFocus={
                    column.accessibleLabel !== undefined
                      ? () => setRevealedColumnId(column.id)
                      : undefined
                  }
                  onBlur={
                    column.accessibleLabel !== undefined
                      ? () =>
                          setRevealedColumnId((current) =>
                            current === column.id ? null : current,
                          )
                      : undefined
                  }
                  onKeyDown={(event) => {
                    if (
                      configurable &&
                      (event.key === "ContextMenu" ||
                        (event.key === "F10" && event.shiftKey))
                    ) {
                      event.preventDefault();
                      setOpenColumnId(column.id);
                      setPickingColumnId(null);
                    } else if (open && event.key === "Escape") {
                      event.preventDefault();
                      closeMenu();
                    }
                  }}
                >
                  <span className="truncate">
                    {column.label}
                    {column.secondaryLabel ? (
                      <span className="ml-1 text-label-sm normal-case">
                        {column.secondaryLabel}
                      </span>
                    ) : null}
                  </span>
                  {active ? (
                    <Caret
                      aria-hidden
                      className="size-3.5 shrink-0"
                      strokeWidth={2}
                    />
                  ) : columnSortable ? (
                    // A faint hint on hover that the header sorts.
                    <ChevronDown
                      aria-hidden
                      className="hidden size-3.5 shrink-0 opacity-50 group-hover/header:inline"
                      strokeWidth={2}
                    />
                  ) : null}
                </button>
              </div>
              {configurable ? (
                // Pointer affordance for the column menu; keyboard users open it
                // with Shift+F10 on the header button.
                <button
                  type="button"
                  tabIndex={-1}
                  aria-hidden="true"
                  className={`absolute top-1/2 z-10 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-sm bg-surface-container-high text-on-surface-variant opacity-0 transition-opacity duration-150 group-hover/header:opacity-100 hover:text-on-surface ${
                    column.align === "right" ? "left-1" : "right-2"
                  } ${open ? "opacity-100" : ""}`}
                  onClick={() => {
                    if (open) {
                      closeMenu();
                    } else {
                      setOpenColumnId(column.id);
                      setPickingColumnId(null);
                    }
                  }}
                >
                  <EllipsisVertical aria-hidden size={14} strokeWidth={2} />
                </button>
              ) : null}
              {revealed ? (
                <span
                  role="tooltip"
                  className="pointer-events-none absolute top-full left-0 z-30 mt-1 w-56 animate-pop rounded-md border border-outline-variant bg-surface-container-highest p-2 text-left text-body-sm normal-case text-on-surface shadow-overlay"
                >
                  {accessibleName}
                </span>
              ) : null}

              {configurable && open && !picking ? (
                <div
                  ref={menuRef}
                  role="menu"
                  aria-label={`${accessibleName} column actions`}
                  className="absolute right-1 top-full z-30 mt-1 w-52 animate-pop rounded-md border border-outline-variant bg-surface-container-highest p-1 text-left shadow-overlay"
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      closeMenu();
                    }
                  }}
                >
                  {onSortDirection && columnSortable
                    ? (
                        [
                          {
                            dir: "asc",
                            label: "Sort ascending",
                            Icon: ArrowUpNarrowWide,
                          },
                          {
                            dir: "desc",
                            label: "Sort descending",
                            Icon: ArrowDownWideNarrow,
                          },
                        ] as const
                      ).map(({ dir, label, Icon }) => (
                        <button
                          key={dir}
                          type="button"
                          role="menuitem"
                          className={MENU_ITEM_CLASSES}
                          onClick={() => {
                            onSortDirection(column.id, dir);
                            closeMenu();
                          }}
                        >
                          <Icon aria-hidden size={16} strokeWidth={1.5} />
                          {label}
                        </button>
                      ))
                    : null}
                  {onFilterColumn && canFilterColumn?.(column.id) ? (
                    <button
                      type="button"
                      role="menuitem"
                      className={MENU_ITEM_CLASSES}
                      onClick={() => {
                        closeMenu();
                        onFilterColumn(column.id);
                      }}
                    >
                      <Filter aria-hidden size={16} strokeWidth={1.5} />
                      Filter by {accessibleName}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={columnIndex === 0}
                    className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-label-md text-on-surface hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-45"
                    onClick={() => {
                      onMoveColumn(column.id, columnIndex - 1);
                      closeMenu();
                    }}
                  >
                    <MoveLeft aria-hidden size={16} strokeWidth={1.5} />
                    Move left
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={columnIndex === columns.length - 1}
                    className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-label-md text-on-surface hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-45"
                    onClick={() => {
                      onMoveColumn(column.id, columnIndex + 1);
                      closeMenu();
                    }}
                  >
                    <MoveRight aria-hidden size={16} strokeWidth={1.5} />
                    Move right
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={availableMetrics.length === 0}
                    className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-label-md text-on-surface hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-45"
                    onClick={() => setPickingColumnId(column.id)}
                  >
                    <Plus aria-hidden size={16} strokeWidth={1.5} />
                    Add column
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-label-md text-error hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-45"
                    onClick={() => {
                      onRemoveColumn(column.id);
                      closeMenu();
                    }}
                  >
                    <Trash2 aria-hidden size={16} strokeWidth={1.5} />
                    Remove {accessibleName}
                  </button>
                </div>
              ) : null}

              {configurable && open && picking ? (
                <div
                  ref={menuRef}
                  role="dialog"
                  aria-label="Add a column"
                  className="absolute right-1 top-full z-30 mt-1 w-72 animate-pop rounded-md border border-outline-variant bg-surface-container-highest p-3 text-left shadow-overlay"
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      closeMenu();
                    }
                  }}
                >
                  <MetricPicker
                    label="Column"
                    metrics={availableMetrics}
                    groups={groups}
                    value=""
                    onChange={(metricId) => {
                      onAddColumn(metricId);
                      closeMenu();
                    }}
                  />
                </div>
              ) : null}

              {configurable ? (
                <ColumnResizeHandle
                  label={accessibleName}
                  width={column.width}
                  onResize={(width) => onResizeColumn(column.id, width)}
                />
              ) : null}
            </th>
          );
        })}
        {grouped
          ? null
          : fixedColumns.map((column) => (
              <th
                key={column.id}
                scope="col"
                aria-label={column.label}
                className={`h-table-header-height px-2 ${
                  column.align === "right" ? "text-right" : "text-left"
                }`}
              >
                <span className="text-label-md tracking-normal text-on-surface-variant">
                  {column.label}
                </span>
              </th>
            ))}
      </tr>
    </thead>
  );
}

/**
 * Memoized so a table scroll, which re-renders the table but none of the
 * header's inputs, never re-renders the header. Callers pass stable inputs.
 */
export const ConfigurableTableHeader = memo(ConfigurableTableHeaderView);

/** Compatibility wrapper for existing player Search and Squad callers. */
export function PlayerTableHeader({
  metrics = PLAYER_METRICS,
  ...props
}: PlayerTableHeaderProps) {
  return <ConfigurableTableHeader {...props} metrics={metrics} />;
}

export type ConfigurableColumnsControlProps = {
  groups?: TableGroupInput;
  metrics: readonly ConfigurableTableMetric[];
  visibleColumnIds: readonly string[];
  configurable?: boolean;
  onAddColumn: (metricId: string) => void;
  onRemoveColumn: (metricId: string) => void;
  /** Puts the table's default columns and widths back. */
  onResetColumns?: () => void;
};

/**
 * Grouped Columns control driven by the same `TableGroupInput` the header
 * consumes, so header runs and control sections cannot diverge. Lists
 * optional analysis columns only — callers supply analysis-only metrics
 * (identity lives outside the configurable columns since Commit 4) — as
 * keyboard-operable checkboxes; toggling flows through the existing
 * add/remove store paths. Fixed layouts (`configurable={false}`) offer no
 * toggles. This file imports no store and knows no table IDs.
 */
export function ConfigurableColumnsControl({
  groups,
  metrics,
  visibleColumnIds,
  configurable = true,
  onAddColumn,
  onRemoveColumn,
  onResetColumns,
}: ConfigurableColumnsControlProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const visible = useMemo(() => new Set(visibleColumnIds), [visibleColumnIds]);
  // Header groups, each split into the picker's categories, filtered by search.
  const grouped = useMemo(
    () =>
      resolveGroupedMetrics(metrics, groups)
        .map(({ group, metrics: items }) => ({
          group,
          sections: groupsForMetrics(items, search),
        }))
        .filter(({ sections }) => sections.length > 0),
    [groups, metrics, search],
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    setSearch("");
    panelRef.current
      ?.querySelector<HTMLInputElement>("input:not([disabled])")
      ?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      const container = containerRef.current;
      if (container && !event.composedPath().includes(container)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", handlePointerDown, true);
  }, [open]);

  if (!configurable) {
    return null;
  }

  const closeAndRefocus = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((current) => !current)}
        className="inline-flex h-8 items-center gap-2 rounded-md border border-outline px-3 text-label-md text-on-surface-variant transition-colors duration-150 ease-out hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        Columns
      </button>
      {open ? (
        <div
          id={panelId}
          ref={panelRef}
          role="dialog"
          aria-label="Columns"
          className="absolute right-0 top-full z-30 mt-1 max-h-96 w-72 animate-pop overflow-y-auto rounded-xl border border-outline-variant bg-surface-container-highest p-3 text-left shadow-overlay"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              closeAndRefocus();
            }
          }}
        >
          <div className="flex items-center gap-1">
            <input
              type="search"
              aria-label="Search columns"
              placeholder="Search columns…"
              className={`${fieldClasses} min-w-0 flex-1`}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {onResetColumns ? (
              <Tooltip content="Back to the default columns and widths.">
                <Button
                  variant="ghost"
                  size="icon"
                  icon={RotateCcw}
                  aria-label="Reset columns"
                  onClick={onResetColumns}
                />
              </Tooltip>
            ) : null}
          </div>
          {grouped.length === 0 ? (
            <p className="px-1 py-3 text-body-sm text-on-surface-variant">
              No columns match this search.
            </p>
          ) : null}
          {grouped.map(({ group, sections }) => (
            <fieldset key={group.id} className="m-0 min-w-0 border-0 p-0">
              <legend className="px-1 pt-2 pb-1 text-label-md text-on-surface-variant uppercase">
                {group.label}
              </legend>
              {sections.map((section) => {
                const labelled = sections.length > 1;
                return (
                  <div key={section.label}>
                    {labelled ? (
                      <p className="px-1 pt-1.5 pb-0.5 text-label-sm text-on-surface-variant">
                        {section.label}
                      </p>
                    ) : null}
                    {section.metrics.map((metric) => {
                      const checked = visible.has(metric.id);
                      return (
                        <label
                          key={metric.id}
                          className="flex w-full cursor-pointer items-center gap-2 rounded-sm px-1 py-1.5 text-left text-body-sm text-on-surface hover:bg-surface-container-high focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-primary"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              if (checked) {
                                onRemoveColumn(metric.id);
                              } else {
                                onAddColumn(metric.id);
                              }
                            }}
                            className="shrink-0"
                          />
                          {metric.label}
                        </label>
                      );
                    })}
                  </div>
                );
              })}
            </fieldset>
          ))}
        </div>
      ) : null}
    </div>
  );
}
