import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleDashed } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button/button";
import { useDoneFlash } from "@/components/ui/button/use-done-flash";
import { Panel } from "@/components/ui/panel/panel";
import { StatusChip } from "@/components/ui/status-chip/status-chip";
import { Tooltip } from "@/components/ui/tooltip/tooltip";
import { type PlannerContext, plannerKeys } from "../api/planner-keys";
import { savePlannerTactic } from "../api/save-planner-tactic";
import type {
  PlannerTactic,
  RecruitmentFilter,
  TacticLane,
  TacticOptions,
} from "../types/tactic";
import {
  cloneTactic,
  phasePosition,
  swapPhasePlacement,
  TACTIC_VIEWS,
  type TacticPhase,
  type TacticView,
  tacticEquals,
  updatePhaseLane,
  validateTacticDraft,
} from "../utils/tactic-editor";
import { PlannerPhaseAwareTacticPitch } from "./planner-phase-aware-tactic-pitch";
import {
  PlannerTacticInspector,
  type RenderRecruitmentFilters,
  type SlotTab,
} from "./planner-tactic-inspector";
import { PlannerTacticLaneList } from "./planner-tactic-lane-list";

type PlannerTacticEditorProps = {
  context: PlannerContext;
  activeSaveRefreshError: boolean;
  isActiveSaveUnavailable: boolean;
  readOnly?: boolean;
  tactic: PlannerTactic;
  options: TacticOptions;
  /** Runs after a successful save, so the route can refresh other features. */
  onSaved?: () => Promise<unknown>;
  /** The route's editor for a slot's recruitment filters, from Search. */
  renderRecruitmentFilters: RenderRecruitmentFilters;
  /**
   * A slot to select with its recruitment filters open, such as from the
   * Dashboard's link. Each new value selects it again.
   */
  recruitmentLaneId?: string;
};

const VIEW_LABELS: Record<TacticView, string> = {
  ip: "IP",
  oop: "OOP",
  both: "Both",
};

function nextView(view: TacticView, key: string): TacticView | null {
  const index = TACTIC_VIEWS.indexOf(view);
  if (index < 0) {
    return null;
  }
  if (key === "Home") {
    return TACTIC_VIEWS[0];
  }
  if (key === "End") {
    return TACTIC_VIEWS[TACTIC_VIEWS.length - 1];
  }
  if (key === "ArrowRight" || key === "ArrowDown") {
    return TACTIC_VIEWS[(index + 1) % TACTIC_VIEWS.length];
  }
  if (key === "ArrowLeft" || key === "ArrowUp") {
    return TACTIC_VIEWS[
      (index - 1 + TACTIC_VIEWS.length) % TACTIC_VIEWS.length
    ];
  }
  return null;
}

export function PlannerTacticEditor({
  context,
  activeSaveRefreshError,
  isActiveSaveUnavailable,
  readOnly = false,
  tactic,
  options,
  onSaved,
  renderRecruitmentFilters,
  recruitmentLaneId,
}: PlannerTacticEditorProps) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(() => cloneTactic(tactic));
  const [lastSavedTactic, setLastSavedTactic] = useState(() =>
    cloneTactic(tactic),
  );
  const [view, setView] = useState<TacticView>("both");
  const [selectedLaneId, setSelectedLaneId] = useState(
    tactic.lanes.find((lane) => lane.laneId === recruitmentLaneId)?.laneId ??
      tactic.lanes[0]?.laneId ??
      "",
  );
  const [slotTab, setSlotTab] = useState<SlotTab>(
    recruitmentLaneId ? "recruitment" : "roles",
  );
  const [highlightedLaneId, setHighlightedLaneId] = useState<string | null>(
    null,
  );
  const requestedLaneId = useRef(recruitmentLaneId);
  useEffect(() => {
    if (
      !recruitmentLaneId ||
      recruitmentLaneId === requestedLaneId.current ||
      !draft.lanes.some((lane) => lane.laneId === recruitmentLaneId)
    ) {
      return;
    }
    requestedLaneId.current = recruitmentLaneId;
    setSelectedLaneId(recruitmentLaneId);
    setHighlightedLaneId(recruitmentLaneId);
    setSlotTab("recruitment");
  }, [draft.lanes, recruitmentLaneId]);
  const [saveSucceeded, setSaveSucceeded] = useState(false);
  const [saved, flashSaved] = useDoneFlash();
  const viewButtonRefs = useRef<Record<TacticView, HTMLButtonElement | null>>({
    ip: null,
    oop: null,
    both: null,
  });

  useEffect(() => {
    if (
      tacticEquals(draft, lastSavedTactic) &&
      !tacticEquals(tactic, lastSavedTactic)
    ) {
      const nextTactic = cloneTactic(tactic);
      setDraft(nextTactic);
      setLastSavedTactic(nextTactic);
      if (!nextTactic.lanes.some((lane) => lane.laneId === selectedLaneId)) {
        setSelectedLaneId(nextTactic.lanes[0]?.laneId ?? "");
      }
    }
  }, [draft, lastSavedTactic, selectedLaneId, tactic]);

  const save = useMutation({
    mutationKey: plannerKeys.tactic(context),
    mutationFn: (vars: { context: PlannerContext; tactic: PlannerTactic }) =>
      savePlannerTactic(vars.context, vars.tactic),
    onSuccess: async (savedTactic, vars) => {
      const nextTactic = cloneTactic(savedTactic);
      setDraft(nextTactic);
      setLastSavedTactic(nextTactic);
      setSaveSucceeded(true);
      flashSaved();
      queryClient.setQueryData(plannerKeys.tactic(vars.context), nextTactic);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: plannerKeys.depth() }),
        queryClient.invalidateQueries({
          queryKey: plannerKeys.slotCandidates(),
        }),
        queryClient.invalidateQueries({
          queryKey: plannerKeys.roleReferences(),
        }),
        queryClient.invalidateQueries({
          queryKey: plannerKeys.developments(),
        }),
      ]);
      await onSaved?.();
    },
  });

  const validationError = validateTacticDraft(draft, options);
  const dirty = !tacticEquals(draft, lastSavedTactic);
  const canSave =
    dirty &&
    !validationError &&
    !isActiveSaveUnavailable &&
    !readOnly &&
    !save.isPending;
  const saveDraft = () => save.mutate({ context, tactic: draft });
  const controlsRef = useRef<HTMLElement>(null);
  const saveShortcutRef = useRef<(() => void) | null>(null);
  saveShortcutRef.current = canSave ? saveDraft : null;

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.shiftKey ||
        event.altKey ||
        event.key.toLowerCase() !== "s"
      ) {
        return;
      }
      // My Club keeps hidden workspaces mounted; only the visible editor owns
      // the shortcut.
      const controls = controlsRef.current;
      if (!controls || controls.closest("[hidden]")) {
        return;
      }
      // Taken even with nothing to save, so the WebView never offers to save
      // the page instead.
      event.preventDefault();
      saveShortcutRef.current?.();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);
  const selectedLane = draft.lanes.find(
    (lane) => lane.laneId === selectedLaneId,
  );
  const updateDraft = (nextDraft: PlannerTactic) => {
    save.reset();
    setSaveSucceeded(false);
    setDraft(nextDraft);
  };

  const updateSelectedLaneWeight = (ipWeight: number) => {
    if (!selectedLane) {
      return;
    }
    updateDraft({
      ...draft,
      lanes: draft.lanes.map((lane) =>
        lane.laneId === selectedLane.laneId ? { ...lane, ipWeight } : lane,
      ),
    });
  };

  const updateSelectedLaneFoot = (
    preferredFoot: TacticLane["preferredFoot"],
  ) => {
    if (!selectedLane) {
      return;
    }
    updateDraft({
      ...draft,
      lanes: draft.lanes.map((lane) =>
        lane.laneId === selectedLane.laneId
          ? {
              ...lane,
              preferredFoot,
              footPreference:
                preferredFoot === "any" ? "preferred" : lane.footPreference,
            }
          : lane,
      ),
    });
  };

  const updateSelectedLaneFootPreference = (
    footPreference: TacticLane["footPreference"],
  ) => {
    if (!selectedLane) {
      return;
    }
    updateDraft({
      ...draft,
      lanes: draft.lanes.map((lane) =>
        lane.laneId === selectedLane.laneId
          ? { ...lane, footPreference }
          : lane,
      ),
    });
  };

  const updateSelectedLaneCustomMetrics = (customMetricKeys: string[]) => {
    if (!selectedLane) {
      return;
    }
    updateDraft({
      ...draft,
      lanes: draft.lanes.map((lane) =>
        lane.laneId === selectedLane.laneId
          ? { ...lane, customMetricKeys }
          : lane,
      ),
    });
  };

  const updateSelectedLaneRecruitmentFilters = (
    recruitmentFilters: RecruitmentFilter[],
  ) => {
    if (!selectedLane) {
      return;
    }
    updateDraft({
      ...draft,
      lanes: draft.lanes.map((lane) =>
        lane.laneId === selectedLane.laneId
          ? { ...lane, recruitmentFilters }
          : lane,
      ),
    });
  };

  const updatePosition = (
    laneId: string,
    phase: TacticPhase,
    position: string,
  ) => {
    updateDraft({
      ...draft,
      lanes: swapPhasePlacement(draft.lanes, laneId, phase, position, options),
    });
  };

  const updateRole = (laneId: string, phase: TacticPhase, roleId: string) => {
    const currentLane = draft.lanes.find((lane) => lane.laneId === laneId);
    if (!currentLane) {
      return;
    }
    updateDraft({
      ...draft,
      lanes: draft.lanes.map((lane) =>
        lane.laneId === laneId
          ? updatePhaseLane(
              lane,
              phase,
              phasePosition(currentLane, phase),
              roleId,
            )
          : lane,
      ),
    });
  };

  const handleViewKeyDown = (event: KeyboardEvent<HTMLFieldSetElement>) => {
    const next = nextView(view, event.key);
    if (!next) {
      return;
    }
    event.preventDefault();
    setView(next);
    viewButtonRefs.current[next]?.focus();
  };

  return (
    <Panel
      flush
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      contentClassName="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <section
          ref={controlsRef}
          className="flex min-w-0 shrink-0 flex-wrap items-center gap-2 border-b border-outline-variant px-4 py-2"
          aria-label="Tactic controls"
        >
          <fieldset
            className="mr-auto inline-flex rounded-md bg-surface-container p-0.5"
            onKeyDown={handleViewKeyDown}
          >
            <legend className="sr-only">Tactic phase views</legend>
            {TACTIC_VIEWS.map((candidate) => {
              const selected = candidate === view;
              return (
                <button
                  key={candidate}
                  ref={(element) => {
                    viewButtonRefs.current[candidate] = element;
                  }}
                  type="button"
                  aria-pressed={selected}
                  tabIndex={selected ? 0 : -1}
                  className={`h-8 cursor-pointer rounded-sm px-4 text-label-lg transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                    selected
                      ? "bg-primary text-on-primary"
                      : "text-on-surface-variant hover:text-on-surface"
                  }`}
                  onClick={() => setView(candidate)}
                >
                  {VIEW_LABELS[candidate]}
                </button>
              );
            })}
          </fieldset>

          <div className="min-w-0 flex-1 text-right">
            {validationError ? (
              <p className="text-body-sm text-warning" role="alert">
                {validationError}
              </p>
            ) : null}
            {isActiveSaveUnavailable && !activeSaveRefreshError ? (
              <p className="text-body-sm text-on-surface-variant" role="status">
                Refreshing active save…
              </p>
            ) : null}
            {activeSaveRefreshError ? (
              <p className="text-body-sm text-error" role="alert">
                Could not refresh the active save. Saving is disabled until it
                reloads.
              </p>
            ) : null}
            {save.isError ? (
              <p className="text-body-sm text-error" role="alert">
                {save.error.message}
              </p>
            ) : null}
            {saveSucceeded ? (
              <p className="sr-only" role="status">
                Tactic saved.
              </p>
            ) : null}
          </div>

          {dirty ? (
            <span role="status">
              <StatusChip tone="warning" icon={CircleDashed}>
                Unsaved
              </StatusChip>
            </span>
          ) : null}
          <Tooltip content="Ctrl+S">
            <Button
              aria-keyshortcuts="Control+S"
              disabled={
                !dirty ||
                Boolean(validationError) ||
                isActiveSaveUnavailable ||
                readOnly
              }
              loading={save.isPending}
              loadingLabel="Saving…"
              done={saved}
              onClick={saveDraft}
            >
              Save tactic
            </Button>
          </Tooltip>
        </section>

        <div className="grid min-h-0 min-w-0 flex-1 gap-4 p-4 lg:grid-cols-[11rem_minmax(0,1fr)_21rem] 2xl:grid-cols-[19rem_minmax(0,1fr)_27rem]">
          <PlannerTacticLaneList
            lanes={draft.lanes}
            options={options}
            selectedLaneId={selectedLaneId}
            onSelectLane={(laneId) => {
              setSelectedLaneId(laneId);
              setHighlightedLaneId(laneId);
            }}
          />
          <div
            className="min-h-0 min-w-0 overflow-auto"
            data-testid="tactic-pitch-scroller"
          >
            <PlannerPhaseAwareTacticPitch
              view={view}
              lanes={draft.lanes}
              options={options}
              selectedLaneId={selectedLaneId}
              highlightedLaneId={highlightedLaneId}
              onHighlight={setHighlightedLaneId}
              onSelectLane={(laneId) => {
                setSelectedLaneId(laneId);
                setHighlightedLaneId(laneId);
              }}
            />
          </div>

          {selectedLane ? (
            <div className="min-h-0 min-w-0">
              <PlannerTacticInspector
                selectedLane={selectedLane}
                lanes={draft.lanes}
                options={options}
                phases={["ip", "oop"]}
                disabled={readOnly}
                onWeightChange={updateSelectedLaneWeight}
                onPreferredFootChange={updateSelectedLaneFoot}
                onFootPreferenceChange={updateSelectedLaneFootPreference}
                onPositionChange={(phase, position) =>
                  updatePosition(selectedLane.laneId, phase, position)
                }
                onRoleChange={(phase, roleId) =>
                  updateRole(selectedLane.laneId, phase, roleId)
                }
                onCustomMetricsChange={updateSelectedLaneCustomMetrics}
                onRecruitmentFiltersChange={
                  updateSelectedLaneRecruitmentFilters
                }
                renderRecruitmentFilters={renderRecruitmentFilters}
                tab={slotTab}
                onTabChange={setSlotTab}
              />
            </div>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}
