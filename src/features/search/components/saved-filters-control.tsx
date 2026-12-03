import { Bookmark, Pencil, Trash2, Undo2 } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button/button";
import { TextField } from "@/components/ui/field/text-field";
import { Modal } from "@/components/ui/modal/modal";
import { Tooltip } from "@/components/ui/tooltip/tooltip";
import { useAnchoredPopover } from "@/components/ui/use-anchored-popover";
import { tacticColumnId } from "@/utils/tactic-ids";
import {
  type SavedFilter,
  type SavedFilterColumnsChoice,
  useSavedFiltersStore,
} from "../stores/use-saved-filters-store";
import type { FilterCombineMode, FilterRule } from "../types/filter-rule";
import type { MoneyballComparison } from "../types/search-view";
import { savedFilterColumnIds } from "../utils/dynamic-columns";
import { completeFilterRules } from "../utils/filter-registry";
import { withRecruitingDefaults } from "../utils/recruiting-defaults";
import {
  parseSearchFilters,
  searchFiltersForUrl,
} from "../utils/search-url-search";

/** A tactic slot's recruitment filters, offered as a ready-made filter set. */
export type SlotFilterPreset = {
  laneId: string;
  /** The slot's compact placement, such as `AML/ML`. */
  label: string;
  /** Its roles, such as `Inside Forward / Winger`. */
  description: string;
  rules: FilterRule[];
  /** The slot's two position families, whose peers its percentiles rank among. */
  comparison: MoneyballComparison;
};

type SavedFiltersControlProps = {
  rules: FilterRule[];
  combine: FilterCombineMode;
  comparison: MoneyballComparison;
  slotPresets: readonly SlotFilterPreset[];
  /** Whether there is a managed club to estimate realistic signings for. */
  realisticAvailable: boolean;
  /** Search's current columns. */
  columnIds: readonly string[];
  /**
   * `columnIds` replaces Search's columns; without it, the rules' columns are
   * added. `sortColumnId` becomes the sort, best first, and is shown.
   */
  onApply: (
    rules: FilterRule[],
    combine: FilterCombineMode,
    comparison: MoneyballComparison,
    columnIds?: readonly string[],
    sortColumnId?: string,
  ) => void;
};

/** A saved filter or slot waiting on the columns question. */
type FilterSet = {
  rules: FilterRule[];
  combine: FilterCombineMode;
  comparison: MoneyballComparison;
  columnIds: string[];
  /** A slot's own Role Score column, so its best fit lists first. */
  sortColumnId?: string;
};

function sameColumns(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((id, i) => id === right[i]);
}

const ROW_BUTTON =
  "min-w-0 flex-1 truncate rounded-md px-2 py-1 text-left text-body-md text-on-surface hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

/**
 * Saves the applied filters under a name and applies a saved set or a tactic
 * slot's recruitment filters. Applying replaces the current filters, how they
 * combine, and Percentiles vs, and asks whether to replace the columns too,
 * unless they already match or the answer is remembered for the session. A
 * saved set applies exactly what was saved; a slot adds the recruiting
 * defaults. A deleted set stays in the panel, to restore, until it closes.
 */
export function SavedFiltersControl({
  rules,
  combine,
  comparison,
  slotPresets,
  realisticAvailable,
  columnIds,
  onApply,
}: SavedFiltersControlProps) {
  const savedFilters = useSavedFiltersStore((state) => state.savedFilters);
  const save = useSavedFiltersStore((state) => state.save);
  const rename = useSavedFiltersStore((state) => state.rename);
  const remove = useSavedFiltersStore((state) => state.remove);
  const columnsChoice = useSavedFiltersStore((state) => state.columnsChoice);
  const rememberColumnsChoice = useSavedFiltersStore(
    (state) => state.rememberColumnsChoice,
  );
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [asking, setAsking] = useState<FilterSet | null>(null);
  const [dontAskAgain, setDontAskAgain] = useState(false);
  // Deletes wait for the panel to close, so each can be taken back until then.
  const [deleting, setDeleting] = useState<ReadonlySet<string>>(new Set());
  const deletingRef = useRef(deleting);
  deletingRef.current = deleting;
  const [restoredId, setRestoredId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  // The panel is wider than its button, which the toolbar can wrap to the
  // window's left edge; the hook keeps the whole panel inside the window.
  const {
    anchorRef: buttonRef,
    popoverRef,
    popover,
  } = useAnchoredPopover<HTMLButtonElement>(open, {
    maxHeight: 448,
    minWidth: 320,
  });
  const panelId = useId();
  const applied = completeFilterRules(rules);
  const replaces = savedFilters.some(
    (saved) => saved.name.toLowerCase() === name.trim().toLowerCase(),
  );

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

  useEffect(() => {
    const removeDeleted = () => {
      for (const id of deletingRef.current) {
        remove(id);
      }
    };
    if (!open && deletingRef.current.size > 0) {
      removeDeleted();
      setDeleting(new Set());
      setRestoredId(null);
    }
    // Leaving the page with the panel open closes it too.
    return open ? removeDeleted : undefined;
  }, [open, remove]);

  const close = () => {
    setOpen(false);
    setRenaming(null);
    buttonRef.current?.focus();
  };
  const finishApply = (set: FilterSet, choice: SavedFilterColumnsChoice) => {
    onApply(
      set.rules,
      set.combine,
      set.comparison,
      choice === "replace" ? set.columnIds : undefined,
      set.sortColumnId,
    );
  };
  const applySet = (set: FilterSet) => {
    close();
    if (columnsChoice !== null) {
      finishApply(set, columnsChoice);
    } else if (sameColumns(set.columnIds, columnIds)) {
      finishApply(set, "replace");
    } else {
      setDontAskAgain(false);
      setAsking(set);
    }
  };
  const answer = (choice: SavedFilterColumnsChoice) => {
    if (!asking) {
      return;
    }
    if (dontAskAgain) {
      rememberColumnsChoice(choice);
    }
    finishApply(asking, choice);
    setAsking(null);
  };
  const applySaved = (saved: SavedFilter) => {
    const savedRules = parseSearchFilters(saved.filters);
    applySet({
      rules: savedRules,
      combine: saved.combine,
      comparison: saved.comparison,
      columnIds: savedFilterColumnIds(savedRules),
    });
  };
  const submitSave = (event: FormEvent) => {
    event.preventDefault();
    if (applied.length === 0 || name.trim() === "") {
      return;
    }
    save({
      name,
      filters: searchFiltersForUrl(applied),
      combine,
      comparison,
    });
    // Saving over a deleted set's name keeps the new one.
    setDeleting(
      (previous) =>
        new Set(
          savedFilters
            .filter(
              (saved) =>
                previous.has(saved.id) &&
                saved.name.toLowerCase() !== name.trim().toLowerCase(),
            )
            .map((saved) => saved.id),
        ),
    );
    setName("");
  };
  const submitRename = (event: FormEvent) => {
    event.preventDefault();
    if (renaming) {
      rename(renaming.id, renaming.name);
      setRenaming(null);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        // A short visible label keeps the season controls on one toolbar row.
        aria-label="Saved filters"
        title="Saved filters"
        onClick={() => (open ? close() : setOpen(true))}
        className="inline-flex h-8 items-center gap-2 rounded-md border border-outline px-3 text-label-md text-on-surface-variant transition-colors duration-150 ease-out hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <Bookmark aria-hidden size={14} strokeWidth={2} />
        Saved
      </button>
      {open ? (
        <div
          ref={popoverRef}
          popover={popover}
          id={panelId}
          role="dialog"
          aria-label="Saved filters"
          className="absolute right-0 top-full z-30 m-0 mt-1 max-h-[28rem] w-80 space-y-3 overflow-y-auto rounded-xl border border-outline-variant bg-surface-container-highest p-3 text-left shadow-overlay"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              if (renaming) {
                setRenaming(null);
              } else {
                close();
              }
            }
          }}
        >
          <section aria-label="Your saved filters" className="space-y-1">
            <h3 className="text-label-md text-on-surface-variant uppercase">
              Saved
            </h3>
            {savedFilters.length === 0 ? (
              <p className="text-body-sm text-on-surface-variant">
                No saved filters
              </p>
            ) : (
              <ul className="space-y-0.5">
                {savedFilters.map((saved) =>
                  renaming?.id === saved.id ? (
                    <li key={saved.id}>
                      <form
                        className="flex items-end gap-2"
                        onSubmit={submitRename}
                      >
                        <TextField
                          label={`Rename ${saved.name}`}
                          className="min-w-0 flex-1"
                          value={renaming.name}
                          autoFocus
                          onChange={(event) =>
                            setRenaming({
                              id: saved.id,
                              name: event.target.value,
                            })
                          }
                        />
                        <Button
                          type="submit"
                          disabled={renaming.name.trim() === ""}
                        >
                          Save
                        </Button>
                      </form>
                    </li>
                  ) : deleting.has(saved.id) ? (
                    <li key={saved.id} className="flex items-center gap-1">
                      <span className="min-w-0 flex-1 truncate px-2 py-1 text-body-md text-on-surface-variant line-through">
                        {saved.name}
                      </span>
                      <Button
                        // Keyed so it mounts, and takes focus, in place of
                        // the Delete button that had it.
                        key="restore"
                        variant="ghost"
                        size="icon"
                        icon={Undo2}
                        aria-label={`Restore ${saved.name}`}
                        autoFocus
                        onClick={() => {
                          setDeleting((previous) => {
                            const next = new Set(previous);
                            next.delete(saved.id);
                            return next;
                          });
                          setRestoredId(saved.id);
                        }}
                      />
                    </li>
                  ) : (
                    <li key={saved.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        className={ROW_BUTTON}
                        title={`${saved.filters.length} ${
                          saved.filters.length === 1 ? "filter" : "filters"
                        }`}
                        // biome-ignore lint/a11y/noAutofocus: focus returns to the set that was just restored.
                        autoFocus={restoredId === saved.id}
                        onClick={() => applySaved(saved)}
                      >
                        {saved.name}
                      </button>
                      <Button
                        variant="ghost"
                        size="icon"
                        icon={Pencil}
                        aria-label={`Rename ${saved.name}`}
                        onClick={() =>
                          setRenaming({ id: saved.id, name: saved.name })
                        }
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        icon={Trash2}
                        aria-label={`Delete ${saved.name}`}
                        onClick={() => {
                          setRestoredId(null);
                          setDeleting(
                            (previous) => new Set([...previous, saved.id]),
                          );
                        }}
                      />
                    </li>
                  ),
                )}
              </ul>
            )}
          </section>
          {slotPresets.length > 0 ? (
            <section aria-label="Tactic slot filters" className="space-y-1">
              <h3 className="text-label-md text-on-surface-variant uppercase">
                Tactic slots
              </h3>
              <ul className="space-y-0.5">
                {slotPresets.map((preset) => (
                  <li key={preset.laneId}>
                    <button
                      type="button"
                      className={ROW_BUTTON}
                      aria-label={`${preset.label} slot: ${preset.description}`}
                      onClick={() =>
                        applySet({
                          // A slot recruits: realistic signings aged 28 or
                          // under, unless its own filters say otherwise.
                          ...withRecruitingDefaults({
                            rules: preset.rules,
                            combine: "and",
                            realisticAvailable,
                          }),
                          comparison: preset.comparison,
                          columnIds: savedFilterColumnIds(
                            preset.rules,
                            preset.laneId,
                          ),
                          sortColumnId:
                            tacticColumnId("current", preset.laneId) ??
                            undefined,
                        })
                      }
                    >
                      <span className="font-mono text-mono-sm">
                        {preset.label}
                      </span>{" "}
                      <span className="text-body-sm text-on-surface-variant">
                        {preset.description}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <form
            className="flex items-end gap-2 border-t border-outline-variant pt-3"
            onSubmit={submitSave}
          >
            <TextField
              label="Save current filters as"
              className="min-w-0 flex-1"
              value={name}
              placeholder={
                applied.length === 0 ? "Apply a filter first" : "Name"
              }
              disabled={applied.length === 0}
              onChange={(event) => setName(event.target.value)}
            />
            <Button
              type="submit"
              disabled={applied.length === 0 || name.trim() === ""}
            >
              {replaces ? "Replace" : "Save"}
            </Button>
          </form>
        </div>
      ) : null}
      <Modal
        open={asking !== null}
        title="Replace the columns?"
        onClose={() => setAsking(null)}
        fallbackFocusTo={() => buttonRef.current}
        footer={
          <>
            <Tooltip content="Add the filter's fields to the current columns.">
              <Button variant="secondary" onClick={() => answer("keep")}>
                Keep columns
              </Button>
            </Tooltip>
            <Tooltip content="Show Age, Nationality, Value, the role scores, and the filter's fields instead.">
              <Button onClick={() => answer("replace")}>Replace columns</Button>
            </Tooltip>
          </>
        }
      >
        <label className="flex items-center gap-2 text-body-md text-on-surface">
          <input
            type="checkbox"
            checked={dontAskAgain}
            onChange={(event) => setDontAskAgain(event.target.checked)}
          />
          Don't ask again this session
        </label>
      </Modal>
    </div>
  );
}
