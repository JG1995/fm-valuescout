import { ScoreBadge } from "@/components/ui/score-badge/score-badge";
import { Tooltip } from "@/components/ui/tooltip/tooltip";
import { formatCount, formatMoney, formatShortDate } from "@/utils/format";
import type {
  DashboardGraphics,
  DashboardLineupSlot,
  DashboardOutlook,
  DashboardRecommendation,
  DashboardScoreMode,
} from "../types/dashboard";
import { slotContext, slotLabel } from "../utils/slot-label";
import { Gain } from "./dashboard-table";
import { CardSlotLine, cardDetailClass, PlayerCard } from "./player-card";

/** A recommended signing's club and age, for the line under their name. */
export function signingClubLine(recommendation: DashboardRecommendation) {
  return [
    recommendation.club ?? "No club",
    recommendation.age === null ? null : `${recommendation.age} years`,
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

/**
 * A recommended signing's value and, behind a Moneyball score, season minutes,
 * dated when they come from a kept snapshot.
 */
export function signingValueLine(
  recommendation: DashboardRecommendation,
  mode: DashboardScoreMode,
) {
  const borrowed = recommendation.borrowedStatsDate;
  return [
    recommendation.marketValueGbp === null
      ? "Value unknown"
      : formatMoney(recommendation.marketValueGbp),
    mode === "moneyball" && recommendation.minutes !== null
      ? `${formatCount(recommendation.minutes)} min${
          borrowed === null ? "" : ` as of ${formatShortDate(borrowed)}`
        }`
      : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

/** A recommended signing's club with its crest and age, then their value line. */
function SigningDetails({
  recommendation,
  mode,
  graphics,
}: {
  recommendation: DashboardRecommendation;
  mode: DashboardScoreMode;
  graphics: DashboardGraphics;
}) {
  return (
    <>
      <p className={cardDetailClass}>
        <span className="flex size-3 shrink-0 items-center justify-center rounded-[2px] bg-surface-container-high">
          {graphics.crest(recommendation.clubUid)}
        </span>
        {/* A long club name gives way; the age stays whole. */}
        <span className="truncate">{recommendation.club ?? "No club"}</span>
        {recommendation.age === null ? null : (
          <span className="shrink-0"> · {recommendation.age} years</span>
        )}
      </p>
      <p className={cardDetailClass}>
        <span className="truncate">
          {signingValueLine(recommendation, mode)}
        </span>
      </p>
    </>
  );
}

/** One recommended signing: who, for which slot, and the points gained there. */
export function SigningCard({
  recommendation,
  slots,
  mode,
  graphics,
}: {
  recommendation: DashboardRecommendation;
  slots: ReadonlyMap<string, DashboardLineupSlot>;
  mode: DashboardScoreMode;
  graphics: DashboardGraphics;
}) {
  const slot = slots.get(recommendation.laneId);
  if (!slot) return null;
  const label = slotLabel(slot);
  const alsoImproves = recommendation.otherLanes
    .map((other) => {
      const otherSlot = slots.get(other.laneId);
      return otherSlot
        ? `${slotLabel(otherSlot).compact} +${other.improvement}`
        : null;
    })
    .filter((text) => text !== null)
    .join(" · ");
  return (
    <PlayerCard
      uid={recommendation.uid}
      name={recommendation.name}
      view={mode}
      portrait={graphics.portrait(recommendation.uid, recommendation.name)}
      details={
        <SigningDetails
          recommendation={recommendation}
          mode={mode}
          graphics={graphics}
        />
      }
      metricLabel="Gain"
      metric={
        <>
          <Gain points={recommendation.improvement} size="lg" />
          {recommendation.agePenalty > 0 ? (
            <Tooltip
              content="Scores lose points for each year over 28, so an older player must improve the slot by more."
              focusable
            >
              {/* Above the panel's expand hit area, so the pointer reaches it. */}
              <span className="relative z-10 truncate text-[11px] leading-4 text-on-surface-variant">
                Age −{recommendation.agePenalty}
              </span>
            </Tooltip>
          ) : null}
        </>
      }
    >
      <CardSlotLine
        placement={label.compact}
        context={slotContext(slot)}
        title={label.full}
        aside={alsoImproves ? `Also ${alsoImproves}` : undefined}
      />
      <p className="flex items-center justify-between gap-2">
        <span className="truncate text-body-sm text-on-surface-variant">
          {slot.incumbent ? (
            <>
              Replaces{" "}
              <span className="text-on-surface">{slot.incumbent.name}</span>
            </>
          ) : (
            "Fills an empty slot"
          )}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {slot.incumbent ? (
            <>
              <ScoreBadge
                variant="card"
                score={slot.incumbent.score}
                roleName={`${slot.incumbent.name} at ${label.compact}`}
              />
              <span
                aria-hidden="true"
                className="text-label-sm text-on-surface-variant"
              >
                →
              </span>
            </>
          ) : null}
          <ScoreBadge
            variant="card"
            score={recommendation.score}
            roleName={`${recommendation.name} at ${label.compact}`}
          />
        </span>
      </p>
    </PlayerCard>
  );
}

/**
 * One future signing: who, for the slot where their potential stands out, and
 * the score they are expected to reach there, over their score now and at
 * their potential.
 */
export function FutureSigningCard({
  recommendation,
  outlook,
  slots,
  graphics,
}: {
  recommendation: DashboardRecommendation;
  outlook: DashboardOutlook;
  slots: ReadonlyMap<string, DashboardLineupSlot>;
  graphics: DashboardGraphics;
}) {
  const slot = slots.get(recommendation.laneId);
  if (!slot) return null;
  const label = slotLabel(slot);
  const at = `at ${label.compact}`;
  return (
    <PlayerCard
      uid={recommendation.uid}
      name={recommendation.name}
      view="general"
      portrait={graphics.portrait(recommendation.uid, recommendation.name)}
      details={
        <SigningDetails
          recommendation={recommendation}
          mode="general"
          graphics={graphics}
        />
      }
      metricLabel="Expected"
      metric={
        <ScoreBadge
          variant="hero"
          className="size-auto!"
          score={recommendation.score}
          roleName={`${recommendation.name} expected ${at}`}
        />
      }
    >
      <CardSlotLine
        placement={label.compact}
        context={slotContext(slot)}
        title={label.full}
      />
      <p className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-body-sm text-on-surface-variant">
          Now
          <ScoreBadge
            variant="card"
            score={outlook.current}
            roleName={`${recommendation.name} now ${at}`}
          />
        </span>
        <span className="flex items-center gap-1.5 text-body-sm text-on-surface-variant">
          Potential
          <ScoreBadge
            variant="card"
            score={outlook.potential}
            roleName={`${recommendation.name} potential ${at}`}
          />
        </span>
      </p>
    </PlayerCard>
  );
}
