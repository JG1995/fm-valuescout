import { Lock, Pin } from "lucide-react";
import {
  compactSelectClasses,
  selectClasses,
} from "@/components/ui/field/field-styles";
import { scoreTextClass } from "@/components/ui/score-badge/score-tier";
import { Switch } from "@/components/ui/switch/switch";
import { Tooltip } from "@/components/ui/tooltip/tooltip";
import { cn } from "@/utils/cn";
import type {
  FmTrainingDevelopmentOption,
  FmTrainingLane,
  FmTrainingPlayer,
  TrainingBasis,
} from "../types/fm-training";

/** A slot's placements as the table names them: "DC", or "AMR/MR" when the phases differ. */
export function placement(lane: { ipPosition: string; oopPosition: string }) {
  return lane.ipPosition === lane.oopPosition
    ? lane.ipPosition
    : `${lane.ipPosition}/${lane.oopPosition}`;
}

/**
 * A slot as the Develops as column names it: its placement and the role the
 * tactic has there in possession, such as "STC · Channel Forward". The slot's
 * out-of-possession role is trained with it.
 */
function slotName(option: {
  ipPosition: string;
  oopPosition: string;
  inPossessionRole: string;
}) {
  return `${placement(option)} · ${option.inPossessionRole}`;
}

/** One slot to grow into: the tactic's slots that train the same. */
export type SlotGroup = {
  id: string;
  label: string;
  laneIds: string[];
  /** The players developing towards it. */
  count: number;
};

/**
 * The tactic's slots, with those that train the same as one group, each with
 * the number of players developing towards it.
 */
export function slotGroups(
  lanes: readonly FmTrainingLane[],
  players: readonly FmTrainingPlayer[],
) {
  const groups: SlotGroup[] = [];
  for (const lane of lanes) {
    const group = groups.find((candidate) => candidate.id === lane.trainsAs);
    if (group) {
      group.laneIds.push(lane.laneId);
      group.label += `, ${placement(lane)}`;
    } else {
      groups.push({
        id: lane.trainsAs,
        label: placement(lane),
        laneIds: [lane.laneId],
        count: 0,
      });
    }
  }
  for (const player of players) {
    const group = groupOf(groups, player.development?.laneId ?? null);
    if (group) {
      group.count += 1;
    }
  }
  return groups;
}

export function groupOf(groups: readonly SlotGroup[], laneId: string | null) {
  return laneId === null
    ? undefined
    : groups.find((group) => group.laneIds.includes(laneId));
}

const BASES: readonly { basis: TrainingBasis; label: string }[] = [
  { basis: "planner", label: "Planner slot" },
  { basis: "development", label: "Development slot" },
];

// From the youngest limit a save can set to the last age with growth left.
const MAX_AGES = Array.from({ length: 14 }, (_, index) => 15 + index);

/**
 * What training follows, and how a development slot is found: up to what age
 * a player has one, and whether his positions count. The last two also decide
 * what the Planner optimizes for development, so they show whatever training
 * follows. The parts sit in the caller's control row.
 */
export function TrainForControl({
  basis,
  maxAge,
  positionFamiliarity,
  disabled,
  onBasisChange,
  onMaxAgeChange,
  onPositionFamiliarityChange,
}: {
  basis: TrainingBasis;
  maxAge: number;
  positionFamiliarity: boolean;
  disabled: boolean;
  onBasisChange: (basis: TrainingBasis) => void;
  onMaxAgeChange: (maxAge: number) => void;
  onPositionFamiliarityChange: (positionFamiliarity: boolean) => void;
}) {
  const basisHints: Record<TrainingBasis, string> = {
    planner: "Every player trains the roles of the slot he plays.",
    development: `Players aged ${maxAge} or under train the slot of your tactic where their potential ranks highest in the save. Older players train the slot they play.`,
  };
  return (
    <>
      <div className="flex items-center gap-2">
        <span className="text-label-md text-on-surface-variant">Train for</span>
        <fieldset className="inline-flex rounded-md border border-outline bg-surface-container-high p-0.5">
          <legend className="sr-only">Train for</legend>
          {BASES.map((option) => (
            <Tooltip key={option.basis} content={basisHints[option.basis]}>
              <button
                type="button"
                aria-pressed={basis === option.basis}
                disabled={disabled}
                className={
                  basis === option.basis
                    ? "h-8 rounded-sm bg-primary px-3 text-label-md text-on-primary"
                    : "h-8 rounded-sm px-3 text-label-md text-on-surface-variant hover:text-on-surface disabled:hover:text-on-surface-variant"
                }
                onClick={() => {
                  if (basis !== option.basis) {
                    onBasisChange(option.basis);
                  }
                }}
              >
                {option.label}
              </button>
            </Tooltip>
          ))}
        </fieldset>
      </div>
      <label className="flex items-center gap-2 text-label-md text-on-surface-variant">
        Develop players aged up to
        <select
          className={cn(selectClasses, "tabular-nums")}
          value={maxAge}
          disabled={disabled}
          onChange={(event) => onMaxAgeChange(Number(event.target.value))}
        >
          {MAX_AGES.map((age) => (
            <option key={age} value={age}>
              {age}
            </option>
          ))}
        </select>
      </label>
      {/* The Planner's familiarity option, for development slots. */}
      <Tooltip
        content={
          positionFamiliarity
            ? "A development slot is suggested only among the positions a player can play."
            : "A development slot is suggested in any position, by role scores and preferred foot alone. Goalkeepers and outfield players never swap."
        }
      >
        {(tooltipId) => (
          <Switch
            label="Position familiarity"
            checked={positionFamiliarity}
            disabled={disabled}
            aria-describedby={tooltipId}
            onChange={onPositionFamiliarityChange}
          />
        )}
      </Tooltip>
    </>
  );
}

/** How many players are growing into each slot, and the slots nobody is growing into. */
export function DevelopmentPipeline({
  groups,
  selectedId,
  onSelect,
}: {
  groups: readonly SlotGroup[];
  selectedId: string | null;
  onSelect: (groupId: string | null) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-outline-variant px-4 py-2">
      <span className="text-label-md text-on-surface-variant">
        Developing towards
      </span>
      <fieldset className="m-0 flex min-w-0 flex-wrap gap-1.5 border-0 p-0">
        <legend className="sr-only">Show the players developing towards</legend>
        {groups.map((group) => (
          <button
            key={group.id}
            type="button"
            aria-pressed={selectedId === group.id}
            aria-label={`${group.label}: ${group.count === 0 ? "no players" : group.count === 1 ? "1 player" : `${group.count} players`}`}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-sm border px-2 font-mono text-mono-sm",
              group.count === 0
                ? "border-warning/40 bg-warning-container text-on-warning-container"
                : "border-outline-variant text-on-surface hover:bg-surface-container-highest",
              selectedId === group.id &&
                "outline-2 outline-offset-1 outline-primary",
            )}
            onClick={() => onSelect(selectedId === group.id ? null : group.id)}
          >
            {group.label}
            <span
              className={cn(
                "tabular-nums",
                group.count === 0 ? null : "text-primary",
              )}
            >
              {group.count}
            </span>
          </button>
        ))}
      </fieldset>
    </div>
  );
}

/**
 * A player's score in a slot now and at his potential. Where the slot is a
 * choice, the scores take their tier's colour and his potential's standing
 * among the slot's players in the save follows them.
 */
function Scores({
  current,
  potential,
  topPercent,
}: {
  current: number;
  potential: number;
  topPercent?: number;
}) {
  const chosen = topPercent !== undefined;
  return (
    <span
      className="font-mono text-mono-sm whitespace-nowrap tabular-nums"
      title={
        chosen
          ? "His score in the slot now and at his potential, and where his potential stands among the slot's players in the save"
          : "His score in the slot now, and at his potential"
      }
    >
      <span className={chosen ? scoreTextClass(current) : undefined}>
        {current}
      </span>
      <span aria-hidden="true" className="px-1 text-on-surface-variant">
        →
      </span>
      <span className="sr-only"> now, </span>
      <span className={chosen ? scoreTextClass(potential) : undefined}>
        {potential}
      </span>
      <span className="sr-only"> at potential</span>
      {chosen ? (
        <span className="pl-2 text-on-surface-variant">
          <span className="sr-only">, </span>
          Top {topPercent}%
        </span>
      ) : null}
    </span>
  );
}

/**
 * A slot in the Develops as list: its name, then the player's potential score
 * there and its standing in the save, each in a column of its own. The hidden
 * words keep the option one sentence where the list is read out or drawn as
 * plain text.
 */
function SlotOption({
  option,
  suggested,
}: {
  option: FmTrainingDevelopmentOption;
  suggested: boolean;
}) {
  return (
    <option value={option.laneId}>
      <span className="flex-1 whitespace-nowrap">
        {slotName(option)}
        {suggested ? (
          <span className="text-on-surface-variant"> · suggested</span>
        ) : null}
      </span>
      <span className="sr-only">, </span>
      <span
        className={cn(
          "w-6 text-right font-mono text-mono-sm tabular-nums",
          scoreTextClass(option.potentialScore),
        )}
      >
        {option.potentialScore}
      </span>
      <span className="sr-only"> at potential, </span>
      <span className="w-16 font-mono text-mono-sm text-on-surface-variant tabular-nums">
        Top {option.potentialTopPercent}%
      </span>
    </option>
  );
}

function Detail({ children }: { children: React.ReactNode }) {
  return (
    <span className="block pt-0.5 text-[12px] text-on-surface-variant">
      {children}
    </span>
  );
}

/**
 * The slot a player is growing into, with his score there now and at his
 * potential. While training follows development slots, it is a choice.
 */
export function DevelopsAsCell({
  player,
  basis,
  maxAge,
  sameAsSlot,
  disabled,
  onChoose,
}: {
  player: FmTrainingPlayer;
  basis: TrainingBasis;
  maxAge: number;
  /** His development slot trains as the slot the Planner has him in. */
  sameAsSlot: boolean;
  disabled: boolean;
  /**
   * A null lane returns him to the suggested slot; any other lane, the
   * suggested one included, stays his whatever is suggested later.
   */
  onChoose: (laneId: string | null) => void;
}) {
  const { development } = player;
  if (development === null) {
    return (
      <span className="text-on-surface-variant">
        {player.age === null ? "Age unknown" : `Over ${maxAge}`}
      </span>
    );
  }
  if (development.options.length === 0) {
    return <span className="text-on-surface-variant">Suits no slot</span>;
  }

  const chosen = development.options.find(
    (option) => option.laneId === development.laneId,
  );
  const suggested = development.options.find(
    (option) => option.laneId === development.suggestedLaneId,
  );
  if (basis === "planner") {
    return (
      <span className="flex items-center gap-2 text-on-surface-variant">
        <span>{chosen ? slotName(chosen) : "No slot"}</span>
        {chosen ? (
          <Scores
            current={chosen.currentScore}
            potential={chosen.potentialScore}
          />
        ) : null}
      </span>
    );
  }

  const playable = development.options.filter((option) => option.playable);
  const learnable = development.options.filter((option) => !option.playable);
  const slotOption = (option: FmTrainingDevelopmentOption) => (
    <SlotOption
      key={option.laneId}
      option={option}
      suggested={option.laneId === development.suggestedLaneId}
    />
  );
  // What the line under the slot says of a suggested one.
  const notes = [
    chosen && !chosen.playable ? "a position to learn" : null,
    sameAsSlot ? "same as his slot" : null,
  ]
    .filter((note) => note !== null)
    .join(" · ");
  return (
    <>
      <span className="flex items-center gap-2">
        <select
          aria-label={`Development slot for ${player.name}`}
          // One width for every row, so the scores beside it line up.
          className={cn(compactSelectClasses, "w-56")}
          value={development.laneId ?? ""}
          disabled={disabled}
          onChange={(event) =>
            onChoose(
              event.target.value === development.suggestedLaneId
                ? null
                : event.target.value,
            )
          }
        >
          {/* The closed box names the slot alone; the list adds the rest. */}
          <button type="button">{chosen ? slotName(chosen) : "No slot"}</button>
          {chosen ? null : (
            <option value="" disabled>
              No slot
            </option>
          )}
          {playable.length > 0 ? (
            <optgroup label="Can play">{playable.map(slotOption)}</optgroup>
          ) : null}
          {learnable.length > 0 ? (
            <optgroup label="To learn">{learnable.map(slotOption)}</optgroup>
          ) : null}
        </select>
        {chosen && !development.locked ? (
          <Tooltip content="Keep this slot when the suggestion changes">
            <button
              type="button"
              aria-label={`Pin ${placement(chosen)}`}
              disabled={disabled}
              className="inline-flex size-6 items-center justify-center rounded-sm text-on-surface-variant hover:bg-surface-container-highest hover:text-on-surface disabled:hover:bg-transparent"
              onClick={() => onChoose(chosen.laneId)}
            >
              <Pin aria-hidden="true" className="size-3.5" />
            </button>
          </Tooltip>
        ) : null}
        {chosen ? (
          <Scores
            current={chosen.currentScore}
            potential={chosen.potentialScore}
            topPercent={chosen.potentialTopPercent}
          />
        ) : null}
      </span>
      {development.locked ? (
        <Detail>
          <span className="inline-flex flex-wrap items-center gap-x-1.5">
            <span className="inline-flex items-center gap-1 text-on-surface">
              <Lock aria-hidden="true" className="size-3" />
              Your choice
            </span>
            <button
              type="button"
              disabled={disabled}
              className="underline underline-offset-2 hover:text-on-surface"
              onClick={() => onChoose(null)}
            >
              {suggested === chosen
                ? "Unpin"
                : suggested
                  ? `Use suggested ${placement(suggested)}`
                  : "Clear the choice"}
            </button>
          </span>
        </Detail>
      ) : chosen ? (
        notes && (
          <Detail>{notes.replace(/^./, (first) => first.toUpperCase())}</Detail>
        )
      ) : (
        <Detail>No playable slot yet: choose one to learn</Detail>
      )}
    </>
  );
}
