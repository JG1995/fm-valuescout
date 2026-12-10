import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  CircleAlert,
  ListPlus,
  Maximize2,
  Target,
  UserRoundCheck,
  UserRoundSearch,
  X,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Button } from "@/components/ui/button/button";
import { useDoneFlash } from "@/components/ui/button/use-done-flash";
import { EmptyState } from "@/components/ui/empty-state/empty-state";
import { selectClasses } from "@/components/ui/field/field-styles";
import { Panel } from "@/components/ui/panel/panel";
import { cn } from "@/utils/cn";
import { formatCount } from "@/utils/format";
import {
  dashboardSigningsQueryOptions,
  signingsMode,
} from "../api/dashboard-query-options";
import { sendSigningsToFm } from "../api/send-signings-to-fm";
import type {
  DashboardContext,
  DashboardFmShortlist,
  DashboardGraphics,
  DashboardLineupSlot,
  DashboardRecruitmentFilter,
  DashboardScoreMode,
  DashboardSignings,
  DashboardSigningsRequest,
} from "../types/dashboard";
import { orderedSlots, slotLabel } from "../utils/slot-label";
import { CardGrid } from "./card-grid";
import {
  cardPanelSummaryClass,
  dashboardArea,
  dashboardPanelClass,
  dashboardPanelContentClass,
} from "./dashboard-grid";
import { CardPanelSkeleton, StartingXiSkeleton } from "./dashboard-skeletons";
import { FutureToggle } from "./future-toggle";
import {
  aboveExpandClass,
  expandablePanelClass,
  PanelExpandButton,
} from "./panel-expand-button";
import { cardGridMinHeightClass, PLAYER_CARD_MIN } from "./player-card";
import { ScoreModeToggle } from "./score-mode-toggle";
import { SeasonStatsToggle } from "./season-stats-toggle";
import { FutureSigningCard, SigningCard } from "./signing-card";
import { SlotSigningsModal } from "./slot-signings-modal";
import { StartingXiList } from "./starting-xi-list";

export type DashboardShortlistOption = { id: number; name: string };

/** The default candidates: every player the managed club could plausibly sign. */
const REALISTIC_POOL_LABEL = "Realistic signings";

const linkButtonClass =
  "inline-flex h-8 shrink-0 items-center rounded-md border border-outline px-4 text-label-lg text-on-surface transition-colors duration-150 ease-out hover:bg-surface-container-high active:bg-surface-container-highest";

// Two rows of six: the most recommendations one read returns.
const MAX_SIGNING_COLUMNS = 6;

function plural(count: number, noun: string) {
  return `${formatCount(count)} ${noun}${count === 1 ? "" : "s"}`;
}

const textLinkClass = "text-on-surface underline underline-offset-2";

/** How many candidates were held back, and how many of them for too few minutes. */
function heldBackPhrase(signings: DashboardSignings) {
  const { filteredOut, underMinimumMinutes, minimumMinutes } = signings;
  if (filteredOut === 0) {
    return "Nobody filtered out";
  }
  const heldBack = `${formatCount(filteredOut)} filtered out`;
  const minutes = `under ${formatCount(minimumMinutes)} minutes`;
  if (underMinimumMinutes === 0) {
    return heldBack;
  }
  return underMinimumMinutes === filteredOut
    ? `${heldBack}, all ${minutes}`
    : `${heldBack}, ${formatCount(underMinimumMinutes)} ${minutes}`;
}

/** Why the held-back candidates are not recommended. */
function heldBackReason(signings: DashboardSignings) {
  const minutes = `have under ${formatCount(signings.minimumMinutes)} minutes this season`;
  if (signings.underMinimumMinutes === 0) {
    return "fail its recruitment filters";
  }
  return signings.underMinimumMinutes === signings.filteredOut
    ? minutes
    : `fail its recruitment filters or ${minutes}`;
}

function isSeasonStatFilter(filter: DashboardRecruitmentFilter) {
  return filter.field.startsWith("moneyball.");
}

/**
 * What the slots' recruitment filters and the season-stats minimum hold back:
 * the selected slot's filters, or how many slots have filters, then how many
 * candidates were filtered out and how many of them for too few minutes.
 * Nothing when no slot considered has a filter and nobody was held back.
 */
function heldBackParts(
  signings: DashboardSignings,
  filters: readonly DashboardRecruitmentFilter[],
  selectedSlot: DashboardLineupSlot | undefined,
  describeFilter: (filter: DashboardRecruitmentFilter) => string,
) {
  if (filters.length === 0 && signings.filteredOut === 0) {
    return [];
  }
  const filteredSlots = signings.slots.filter(
    (slot) => slot.recruitmentFilters.length > 0,
  );
  return [
    filters.length === 0
      ? null
      : selectedSlot
        ? `Filters: ${filters.map(describeFilter).join(" · ")}`
        : `Filters on ${plural(filteredSlots.length, "slot")}`,
    !signings.seasonStatsApplied && filters.some(isSeasonStatFilter)
      ? "season-stat filters off"
      : null,
    heldBackPhrase(signings),
  ].filter((part) => part !== null);
}

/**
 * How many signings the ranking holds: those who would improve the XI or the
 * selected slot or, in a future read, the young players listed there.
 */
function rankingPhrase(
  signings: DashboardSignings,
  selectedSlot: DashboardLineupSlot | undefined,
) {
  const total = formatCount(signings.totalRecommendations);
  const slot = selectedSlot ? slotLabel(selectedSlot).compact : null;
  if (signings.futureMaxAge !== null) {
    return slot === null
      ? `${total} aged ${signings.futureMaxAge} or younger`
      : `${total} for ${slot}`;
  }
  if (slot !== null) {
    return `${total} would improve ${slot}`;
  }
  return signings.candidates === null
    ? `${total} would improve your XI`
    : `${total} of ${formatCount(signings.candidates)} would improve your XI`;
}

/**
 * The line over the cards: how many signings the ranking holds, what was held
 * back, and a link to the filters that did it. The Candidates select beside it
 * names who is compared.
 */
function SigningsStatus({
  signings,
  selectedSlot,
  refreshing,
  describeFilter,
}: {
  signings: DashboardSignings;
  selectedSlot: DashboardLineupSlot | undefined;
  refreshing: boolean;
  describeFilter: (filter: DashboardRecruitmentFilter) => string;
}) {
  const filters = selectedSlot
    ? selectedSlot.recruitmentFilters
    : signings.slots.flatMap((slot) => slot.recruitmentFilters);
  // With no slot selected the link still opens on filters: the first slot,
  // in the XI's order, that has any.
  const filteredSlot =
    selectedSlot ??
    orderedSlots(signings.slots).find(
      (slot) => slot.recruitmentFilters.length > 0,
    );
  return (
    <p className={cardPanelSummaryClass} role="status">
      {[
        rankingPhrase(signings, selectedSlot),
        ...heldBackParts(signings, filters, selectedSlot, describeFilter),
      ].join(" · ")}
      {filters.length > 0 ? (
        <>
          {" "}
          {/* The link and its separator wrap together, never apart. */}
          <span className="whitespace-nowrap">
            {"· "}
            <Link
              to="/my-club"
              search={
                filteredSlot
                  ? { view: "tactic", slot: filteredSlot.laneId }
                  : { view: "tactic" }
              }
              className={cn(aboveExpandClass, textLinkClass)}
            >
              Edit filters
            </Link>
          </span>
        </>
      ) : null}
      {refreshing ? " · Updating…" : null}
    </p>
  );
}

/**
 * The slot the signings are narrowed to, beside the panel's title. Its button
 * shows every slot again.
 */
function SlotChip({ name, onClear }: { name: string; onClear: () => void }) {
  return (
    <span
      className={cn(
        aboveExpandClass,
        "inline-flex h-7 shrink-0 items-center rounded-full border border-outline-variant bg-surface-container-high pl-3 text-label-md text-on-surface",
      )}
    >
      {name}
      <button
        type="button"
        aria-label="Show all slots"
        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-highest hover:text-on-surface"
        onClick={onClear}
      >
        <X aria-hidden="true" size={14} strokeWidth={2} />
      </button>
    </span>
  );
}

function SigningsEmptyState({
  signings,
  mode,
  shortlisted,
  candidateNoun,
  selectedSlot,
  selectedLaneId,
  onClearSlot,
  onUseGeneral,
  onSeasonStatsOff,
}: {
  signings: DashboardSignings;
  mode: DashboardScoreMode;
  /** Whether one shortlist is compared and not the club's realistic signings. */
  shortlisted: boolean;
  candidateNoun: string;
  selectedSlot: string | null;
  selectedLaneId: string | null;
  onClearSlot: () => void;
  onUseGeneral: () => void;
  onSeasonStatsOff: () => void;
}): ReactNode {
  // Only General mode can drop the minimum; Moneyball scores need the stats.
  const seasonStatsOff =
    mode === "general" && signings.underMinimumMinutes > 0 ? (
      <Button variant="secondary" onClick={onSeasonStatsOff}>
        Turn off season stats
      </Button>
    ) : null;
  if (!signings.scoresAvailable) {
    return (
      <EmptyState
        icon={Target}
        title="No season stats in this snapshot"
        action={
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            <Link to="/settings" className={linkButtonClass}>
              Open Settings
            </Link>
            <Button variant="secondary" onClick={onUseGeneral}>
              Use General scores
            </Button>
          </div>
        }
      >
        Link your FM save in Settings, then use Load Data.
      </EmptyState>
    );
  }
  const maxAge = signings.futureMaxAge;
  if (maxAge !== null && signings.candidates === 0) {
    return (
      <EmptyState
        icon={shortlisted ? ListPlus : UserRoundSearch}
        title={`No ${shortlisted ? "shortlisted players" : "realistic signings"} aged ${maxAge} or younger`}
        action={
          <Link
            to="/my-club"
            search={{ view: "training" }}
            className={cn(linkButtonClass, "mt-2")}
          >
            Open Training
          </Link>
        }
      >
        The age limit is your development age limit on the Training page.
      </EmptyState>
    );
  }
  if (signings.candidates === 0) {
    return shortlisted ? (
      <EmptyState icon={ListPlus} title="No shortlisted players to compare">
        None of its players are outside your club in this data.
      </EmptyState>
    ) : (
      <EmptyState
        icon={UserRoundSearch}
        title="No realistic signings to compare"
        action={
          mode === "moneyball" ? undefined : (
            <Link
              to="/my-club"
              hash="managed-club"
              className="inline-flex h-8 items-center rounded-md border border-outline px-4 text-label-lg text-on-surface transition-colors duration-150 ease-out hover:bg-surface-container-high"
            >
              Open Managed Club
            </Link>
          )
        }
      >
        {mode === "moneyball"
          ? "None within your club's reach has season stats."
          : "If that seems wrong, choose your club again."}
      </EmptyState>
    );
  }
  if (selectedSlot !== null && signings.filteredOut > 0) {
    const slotFilters =
      signings.slots.find((slot) => slot.laneId === selectedLaneId)
        ?.recruitmentFilters.length ?? 0;
    return (
      <EmptyState
        icon={UserRoundCheck}
        title={
          signings.underMinimumMinutes === signings.filteredOut
            ? `No ${candidateNoun} for ${selectedSlot} has enough minutes`
            : `No ${candidateNoun} passes ${selectedSlot}'s filters`
        }
        action={
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            {slotFilters > 0 ? (
              <Link
                to="/my-club"
                search={{ view: "tactic", slot: selectedLaneId ?? undefined }}
                className={linkButtonClass}
              >
                Edit filters
              </Link>
            ) : null}
            {seasonStatsOff}
            <Button variant="secondary" onClick={onClearSlot}>
              Show all slots
            </Button>
          </div>
        }
      >
        {plural(signings.filteredOut, candidateNoun)}{" "}
        {maxAge === null ? "would improve it" : "stand out there"} but{" "}
        {heldBackReason(signings)}.
      </EmptyState>
    );
  }
  if (selectedSlot !== null && maxAge !== null) {
    return (
      <EmptyState
        icon={UserRoundCheck}
        title={`No ${candidateNoun} stands out at ${selectedSlot}`}
        action={
          <Button variant="secondary" className="mt-2" onClick={onClearSlot}>
            Show all slots
          </Button>
        }
      >
        Each player aged {maxAge} or younger is listed only in the slot where
        their potential stands out.
      </EmptyState>
    );
  }
  if (selectedSlot !== null) {
    return (
      <EmptyState
        icon={UserRoundCheck}
        title={`No ${candidateNoun} improves ${selectedSlot}`}
        action={
          <Button variant="secondary" className="mt-2" onClick={onClearSlot}>
            Show all slots
          </Button>
        }
      >
        Your current player scores as high or higher, after points off for age.
      </EmptyState>
    );
  }
  if (signings.filteredOut > 0) {
    return (
      <EmptyState
        icon={UserRoundCheck}
        title={
          maxAge === null
            ? `No ${candidateNoun} improves your XI within your requirements`
            : `No ${candidateNoun} aged ${maxAge} or younger passes your requirements`
        }
        action={
          seasonStatsOff ? (
            <div className="flex justify-center pt-2">{seasonStatsOff}</div>
          ) : undefined
        }
      >
        {plural(signings.filteredOut, candidateNoun)}{" "}
        {maxAge === null ? "would improve a slot" : "stand out in a slot"} but{" "}
        {heldBackReason(signings)}.
      </EmptyState>
    );
  }
  if (maxAge !== null) {
    return (
      <EmptyState
        icon={UserRoundCheck}
        title={`No ${candidateNoun} aged ${maxAge} or younger can play a slot in your tactic`}
      />
    );
  }
  return (
    <EmptyState
      icon={UserRoundCheck}
      title={`No ${candidateNoun} improves your XI`}
    >
      Your current players score as high or higher, after points off for age.
    </EmptyState>
  );
}

function sameRequest(
  left: DashboardSigningsRequest | undefined,
  right: DashboardSigningsRequest,
) {
  return (
    left?.mode === right.mode &&
    left.shortlistId === right.shortlistId &&
    left.laneId === right.laneId &&
    left.seasonStats === right.seasonStats &&
    left.recruitmentScope === right.recruitmentScope &&
    left.future === right.future
  );
}

/**
 * What FM made of the shortlist. A complete list is only announced, because
 * the button's tick already says so; a failure or a shorter list is shown.
 */
function FmShortlistResult({
  shortlist,
  error,
}: {
  shortlist: DashboardFmShortlist | undefined;
  error: Error | null;
}) {
  // A line under the summary, spaced as the recruitment filter note is.
  const lineClass = "-mt-1 shrink-0 px-4 pb-2 text-body-sm";
  if (error) {
    return (
      <p className={cn(lineClass, "text-error")} role="alert">
        {error.message}
      </p>
    );
  }
  if (!shortlist) {
    return null;
  }
  return (
    <p
      className={
        shortlist.leftOut > 0
          ? cn(lineClass, "text-on-surface-variant")
          : "sr-only"
      }
      role="status"
    >
      {`${plural(shortlist.players, "player")} on ${shortlist.name} in FM`}
      {shortlist.leftOut > 0
        ? ` · ${formatCount(shortlist.leftOut)} left out`
        : null}
    </p>
  );
}

/**
 * The best recommended signings as cards, the club's starting XI they are
 * measured against, and the per-slot view behind the cards. All three read one
 * result, so the score mode always changes them together.
 */
export function SigningsWorkspace({
  context,
  mode,
  onModeChange,
  future,
  onFutureChange,
  shortlists,
  graphics,
  describeRecruitmentFilter,
  scopeControl,
  seasonStats,
  onSeasonStatsChange,
  recruitmentScope,
}: {
  context: DashboardContext;
  /** The chosen score mode, which future signings set aside for General. */
  mode: DashboardScoreMode;
  onModeChange: (mode: DashboardScoreMode) => void;
  /**
   * Whether the signings are young players ranked by the score they are
   * expected to reach, rather than those who improve the XI now.
   */
  future: boolean;
  onFutureChange: (future: boolean) => void;
  /** Whether General mode applies season stats; Moneyball mode always does. */
  seasonStats: boolean;
  onSeasonStatsChange: (seasonStats: boolean) => void;
  shortlists: readonly DashboardShortlistOption[];
  graphics: DashboardGraphics;
  /** A short label for a recruitment filter rule, such as `Height ≥ 183`. */
  describeRecruitmentFilter: (filter: DashboardRecruitmentFilter) => string;
  /** Whether the save's recruitment scope holds back the candidates outside it. */
  recruitmentScope: boolean;
  /** The save's recruitment scope, beside the choice of candidates. */
  scopeControl?: ReactNode;
}) {
  const [chosenShortlistId, setChosenShortlistId] = useState<number | null>(
    null,
  );
  const [laneId, setLaneId] = useState<string | null>(null);
  const [slotsOpen, setSlotsOpen] = useState(false);
  // A shortlist removed elsewhere falls back to the realistic signings.
  const shortlist = shortlists.find(({ id }) => id === chosenShortlistId);
  const shortlistId = shortlist?.id ?? null;
  const candidateNoun = shortlist ? "shortlisted player" : "realistic signing";
  // Every score on the dashboard follows the mode the read uses.
  const scoreMode = signingsMode(mode, future);
  const request: DashboardSigningsRequest = {
    mode: scoreMode,
    shortlistId,
    laneId,
    seasonStats,
    recruitmentScope,
    future,
  };
  const query = useQuery(dashboardSigningsQueryOptions(context, request));
  const signings = query.data ?? null;
  const [sent, flashSent] = useDoneFlash();
  // FM gets the whole ranking of the request, not only the cards shown.
  const send = useMutation({
    mutationFn: sendSigningsToFm,
    onSuccess: flashSent,
  });
  // A result belongs to the request it was sent for.
  const sendShown = sameRequest(send.variables, request);
  const slots = useMemo(
    () => new Map(signings?.slots.map((slot) => [slot.laneId, slot])),
    [signings],
  );
  const selectedSlot = laneId === null ? undefined : slots.get(laneId);
  const selectedSlotName = selectedSlot
    ? slotLabel(selectedSlot).compact
    : null;
  // The per-slot view opens once any slot has a signing to show.
  const expandable =
    signings?.slots.some((slot) => slot.bestSigning !== null) ?? false;

  // What the ranking is made from: who is compared, and how they are scored.
  const inputs = (
    // What follows pulls itself 12px up to sit close under a panel title, so
    // the padding leaves it 8px below these controls.
    <div className="-mt-1 shrink-0 px-4 pb-5">
      <div
        className={cn(
          aboveExpandClass,
          "flex w-fit max-w-full flex-wrap items-center gap-2",
        )}
      >
        {shortlists.length > 0 ? (
          <select
            aria-label="Candidates"
            // A fixed width, so a longer shortlist name moves nothing beside it.
            className={cn(selectClasses, "w-44")}
            value={shortlistId ?? ""}
            onChange={(event) =>
              setChosenShortlistId(
                event.target.value === "" ? null : Number(event.target.value),
              )
            }
          >
            <option value="">{REALISTIC_POOL_LABEL}</option>
            <optgroup label="Shortlists">
              {shortlists.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </optgroup>
          </select>
        ) : null}
        {scopeControl}
        <FutureToggle future={future} onChange={onFutureChange} />
        <ScoreModeToggle
          mode={scoreMode}
          onChange={onModeChange}
          locked={future}
        />
        <SeasonStatsToggle
          mode={scoreMode}
          checked={seasonStats}
          available={signings?.seasonStatsAvailable}
          minimumMinutes={signings?.minimumMinutes}
          onChange={onSeasonStatsChange}
        />
      </div>
    </div>
  );

  // What to do with the ranking, where every dashboard panel has its buttons.
  const actions = (
    <>
      <div className={aboveExpandClass}>
        <Button
          variant="secondary"
          size="icon"
          icon={ListPlus}
          aria-label="Send all to an FM shortlist"
          loading={send.isPending}
          done={sent}
          disabled={
            !signings ||
            signings.totalRecommendations === 0 ||
            query.isPlaceholderData
          }
          onClick={() => send.mutate(request)}
        />
      </div>
      {expandable ? (
        <PanelExpandButton onClick={() => setSlotsOpen(true)}>
          Best per slot
        </PanelExpandButton>
      ) : query.isPending ? (
        // Holds the button's width so the control beside it stays put when
        // the first read arrives.
        <Button
          variant="secondary"
          icon={Maximize2}
          aria-hidden="true"
          tabIndex={-1}
          disabled
          className="invisible"
        >
          Best per slot
        </Button>
      ) : null}
    </>
  );

  return (
    <>
      <Panel
        title={
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="text-headline-sm text-on-surface">
              Recommended signings
            </h2>
            {selectedSlotName === null ? null : (
              <SlotChip
                name={selectedSlotName}
                onClear={() => setLaneId(null)}
              />
            )}
          </div>
        }
        flush
        actions={actions}
        className={cn(
          dashboardArea.signings,
          dashboardPanelClass,
          expandablePanelClass,
        )}
        contentClassName={dashboardPanelContentClass}
      >
        {inputs}
        {query.isError ? (
          <EmptyState
            icon={CircleAlert}
            title="Could not load recommended signings"
            action={
              <Button
                variant="secondary"
                className="mt-2"
                onClick={() => void query.refetch()}
              >
                Retry
              </Button>
            }
          >
            {query.error.message}
          </EmptyState>
        ) : query.isPending ? (
          <CardPanelSkeleton label="Loading recommended signings…" />
        ) : signings === null ? (
          <EmptyState icon={CircleAlert} title="No squad to compare">
            Use Load Data to read your club's squad.
          </EmptyState>
        ) : signings.recommendations.length === 0 ? (
          <div
            className={cn(
              aboveExpandClass,
              "flex flex-1 items-center justify-center overflow-y-auto",
            )}
          >
            <SigningsEmptyState
              signings={signings}
              mode={scoreMode}
              shortlisted={shortlist !== undefined}
              candidateNoun={candidateNoun}
              selectedSlot={selectedSlotName}
              selectedLaneId={laneId}
              onClearSlot={() => setLaneId(null)}
              onUseGeneral={() => onModeChange("general")}
              onSeasonStatsOff={() => onSeasonStatsChange(false)}
            />
          </div>
        ) : (
          <>
            <SigningsStatus
              signings={signings}
              selectedSlot={selectedSlot}
              refreshing={query.isPlaceholderData}
              describeFilter={describeRecruitmentFilter}
            />
            {sendShown ? (
              <FmShortlistResult shortlist={send.data} error={send.error} />
            ) : null}
            <div
              className={cn(
                "flex flex-1 border-t border-outline-variant",
                query.isPlaceholderData && "opacity-60",
              )}
            >
              <CardGrid
                label="Recommended signings, best first"
                items={signings.recommendations}
                min={PLAYER_CARD_MIN}
                maxColumns={MAX_SIGNING_COLUMNS}
                className={cardGridMinHeightClass}
                itemKey={(recommendation) => recommendation.uid}
              >
                {(recommendation) =>
                  recommendation.outlook ? (
                    <FutureSigningCard
                      recommendation={recommendation}
                      outlook={recommendation.outlook}
                      slots={slots}
                      graphics={graphics}
                    />
                  ) : (
                    <SigningCard
                      recommendation={recommendation}
                      slots={slots}
                      mode={scoreMode}
                      graphics={graphics}
                    />
                  )
                }
              </CardGrid>
            </div>
          </>
        )}
      </Panel>
      <Panel
        title="Starting XI"
        flush
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {signings?.tacticIsDefault ? (
              <Link
                to="/my-club"
                search={{ view: "tactic" }}
                className={linkButtonClass}
              >
                Set up your tactic
              </Link>
            ) : null}
            <Link
              to="/my-club"
              search={{ view: "planner" }}
              className={linkButtonClass}
            >
              Open Planner
            </Link>
          </div>
        }
        className={cn(dashboardArea.lineup, dashboardPanelClass)}
        contentClassName={dashboardPanelContentClass}
      >
        {query.isError ? (
          <p className="p-4 text-body-md text-on-surface-variant">
            The starting XI could not be loaded.
          </p>
        ) : query.isPending ? (
          <StartingXiSkeleton label="Loading starting XI…" />
        ) : signings === null || !signings.scoresAvailable ? (
          <p className="p-4 text-body-md text-on-surface-variant">
            {signings === null
              ? "No data for your club in this save."
              : "Moneyball scores need season stats from your linked FM save."}
          </p>
        ) : (
          <div className="flex min-h-0 flex-1 animate-enter flex-col">
            <StartingXiList
              slots={signings.slots}
              selectedLaneId={laneId}
              onSelectLane={setLaneId}
              graphics={graphics}
            />
          </div>
        )}
      </Panel>
      {signings ? (
        <SlotSigningsModal
          open={slotsOpen}
          onClose={() => setSlotsOpen(false)}
          signings={signings}
          mode={scoreMode}
          onModeChange={onModeChange}
          future={future}
          poolLabel={shortlist?.name ?? REALISTIC_POOL_LABEL}
          candidateNoun={candidateNoun}
          refreshing={query.isPlaceholderData}
          graphics={graphics}
        />
      ) : null}
    </>
  );
}
