import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronsUp } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button/button";
import { Modal } from "@/components/ui/modal/modal";
import { DYNAMIC_PA_RULES, SQUAD_CA_BOOST_RULES } from "@/utils/boost-rules";
import { formatCount } from "@/utils/format";
import { boostManagedClub } from "../api/boost-managed-club";
import type {
  DynamicPaUnavailableReason,
  ManagedClubBoostPhase,
  ManagedClubBoostProgress,
  ManagedClubBoostResult,
} from "../types/managed-club-boost";

const phaseLabels: Record<ManagedClubBoostPhase, string> = {
  wonderkids: "Making Wonderkids",
  dynamicPa: "Growing PA and CA",
  playerCurrentAbility: "Boosting player CA",
  staffCurrentAbility: "Boosting staff CA",
};

const unavailableReasons: Record<DynamicPaUnavailableReason, string> = {
  seasonStats: "current-season stats are required",
  leagueBaseline: "no fully measured league to compare against",
  evidenceUnreadable: "season stats could not be read",
};

function dynamicPaRuleLines() {
  const { minutesBases, ratingMultipliers, ageCaps } = DYNAMIC_PA_RULES;
  const oldestAge = ageCaps[ageCaps.length - 1].oldestAge;
  const minutes = minutesBases
    .map(({ minutes, base }) => `+${base} from ${formatCount(minutes)}`)
    .join(", ");
  const multipliers = ratingMultipliers
    .map(({ percentile, multiplier }, index) =>
      index === 0
        ? `×${multiplier} below ${ratingMultipliers[1].percentile}`
        : `×${multiplier} from ${percentile}`,
    )
    .join(", ");
  const caps = ageCaps
    .map(({ oldestAge: oldest, cap }, index) => {
      if (index === 0) return `+${cap} at ${oldest} or younger`;
      const youngest = ageCaps[index - 1].oldestAge + 1;
      return `+${cap} at ${youngest === oldest ? oldest : `${youngest}–${oldest}`}`;
    })
    .join(", ");

  return [
    `Players aged ${oldestAge} or younger with CA within ${DYNAMIC_PA_RULES.maxGap} of PA and at least ${formatCount(minutesBases[0].minutes)} minutes this season.`,
    `Growth by minutes: ${minutes}.`,
    `Multiplied by his average-rating percentile in his position family, adjusted for league strength: ${multipliers}. Rounded up.`,
    `At most ${caps}.`,
    `CA rises to the new PA. No player gains more than +${DYNAMIC_PA_RULES.lifetimeAllowance} PA in this save.`,
    "No calendar limit: another run can award growth again from the same stats.",
  ];
}

function resultSummary(result: ManagedClubBoostResult) {
  const batches = [
    result.wonderkids,
    result.dynamicPa,
    result.playerCurrentAbility,
    result.staffCurrentAbility,
  ].filter((batch) => batch !== null);
  const updated = batches.reduce((total, batch) => total + batch.updated, 0);
  const skipped = batches.reduce((total, batch) => total + batch.skipped, 0);
  const failed = batches.reduce((total, batch) => total + batch.failed, 0);
  const recoveryRequired = batches.some((batch) => batch.recoveryRequired);

  return {
    updated,
    skipped,
    failed,
    recoveryRequired,
    dynamicPa: result.dynamicPa,
  };
}

export function ManagedClubBoost({
  contextKey,
  onSettled,
}: {
  contextKey: string;
  onSettled: () => void;
}) {
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const [progress, setProgress] = useState<ManagedClubBoostProgress | null>(
    null,
  );
  const boost = useMutation({
    mutationFn: (_variables: { contextKey: string }) =>
      boostManagedClub(setProgress),
    onSettled,
  });
  const boostContextIsCurrent = boost.variables?.contextKey === contextKey;
  const summary =
    boostContextIsCurrent && boost.data ? resultSummary(boost.data) : null;
  const currentProgress = boostContextIsCurrent ? progress : null;
  const currentError = boostContextIsCurrent ? boost.error : null;

  return (
    <div className="max-w-2xl space-y-3 rounded-lg border border-outline-variant bg-surface-container p-4">
      <Button
        id="apply-all-boosts"
        icon={ChevronsUp}
        disabled={summary?.recoveryRequired}
        loading={boost.isPending}
        loadingLabel="Applying…"
        onClick={() => {
          boost.reset();
          setProgress(null);
          setConfirmationOpen(true);
        }}
      >
        Apply all boosts
      </Button>
      <div aria-live="polite">
        {summary ? (
          <div
            className={`space-y-1 text-body-sm ${
              summary.recoveryRequired ? "text-warning" : "text-success"
            }`}
            role="status"
          >
            <p>
              {summary.recoveryRequired ? "Stopped" : "Completed"}:{" "}
              {summary.updated} updated, {summary.skipped} skipped,{" "}
              {summary.failed} failed.
            </p>
            {summary.dynamicPa ? (
              <p>
                Dynamic PA awarded to {summary.dynamicPa.updated}{" "}
                {summary.dynamicPa.updated === 1 ? "player" : "players"}.
              </p>
            ) : null}
            {summary.dynamicPa?.recipients.length ? (
              <ul
                aria-label="Dynamic PA recipients"
                className="space-y-0.5 text-on-surface"
              >
                {summary.dynamicPa.recipients.map((recipient) => (
                  <li
                    key={recipient.uid}
                    className="flex justify-between gap-4"
                  >
                    <Link
                      to="/players/$uid"
                      params={{ uid: String(recipient.uid) }}
                      className="truncate underline-offset-2 hover:underline"
                    >
                      {recipient.name}
                    </Link>
                    <span className="shrink-0 tabular-nums">
                      {recipient.previousPotentialAbility} →{" "}
                      {recipient.potentialAbility} PA (+
                      {recipient.potentialAbility -
                        recipient.previousPotentialAbility}
                      )
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {summary.dynamicPa?.unavailableReason ? (
              <p className="text-on-surface-variant">
                Dynamic PA unavailable:{" "}
                {unavailableReasons[summary.dynamicPa.unavailableReason]}.
              </p>
            ) : null}
            {summary.recoveryRequired ? (
              <p>Load Data is required before another boost.</p>
            ) : null}
          </div>
        ) : null}
      </div>
      <Modal
        open={confirmationOpen}
        title="Apply all boosts?"
        onClose={() => {
          if (!boost.isPending) setConfirmationOpen(false);
        }}
        fallbackFocusTo={() => document.getElementById("apply-all-boosts")}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={boost.isPending}
              onClick={() => setConfirmationOpen(false)}
            >
              Cancel
            </Button>
            <Button
              loading={boost.isPending}
              loadingLabel="Applying…"
              onClick={() => {
                void boost.mutateAsync({ contextKey }).then(
                  () => setConfirmationOpen(false),
                  () => undefined,
                );
              }}
            >
              Apply all boosts
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-body-md text-on-surface-variant">
          <ol className="list-decimal space-y-1 pl-5">
            <li>Make all Wonderkids.</li>
            <li>
              Grow eligible young players’ PA and CA from current-season
              performance.
            </li>
            <li>
              Boost all player CA towards PA by age{" "}
              {SQUAD_CA_BOOST_RULES.peakAge}, at most +
              {SQUAD_CA_BOOST_RULES.maxIncrement} each.
            </li>
            <li>Apply the staff CA boost.</li>
          </ol>
          <details className="text-body-sm">
            <summary className="cursor-pointer text-on-surface">
              How dynamic PA is worked out
            </summary>
            <ul className="list-disc space-y-1 pt-2 pl-5">
              {dynamicPaRuleLines().map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </details>
          <p>Cannot be undone.</p>
          {boost.isPending ? (
            <div className="space-y-2 text-body-sm" aria-live="polite">
              {currentProgress && currentProgress.total > 0 ? (
                <progress
                  aria-label="Managed club boost progress"
                  className="w-full"
                  max={currentProgress.total}
                  value={currentProgress.processed}
                />
              ) : null}
              <p>
                {currentProgress
                  ? `${phaseLabels[currentProgress.phase]}: ${currentProgress.processed} of ${currentProgress.total} processed. ${currentProgress.updated} updated, ${currentProgress.skipped} skipped, ${currentProgress.failed} failed.`
                  : "Preparing managed club boosts…"}
              </p>
            </div>
          ) : null}
          {currentError ? (
            <div className="space-y-1 text-body-sm text-error" role="alert">
              <p>Could not apply all boosts. {currentError.message}</p>
              <p>Any changes already applied remain in FM.</p>
            </div>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
