import { SegmentedToggle } from "@/components/ui/segmented-toggle/segmented-toggle";
import { Tooltip } from "@/components/ui/tooltip/tooltip";
import type { DashboardScoreMode } from "../types/dashboard";

const MODES = [
  { value: "general", label: "General" },
  { value: "moneyball", label: "Moneyball" },
] as const;

/**
 * Switches every score on the dashboard between attribute and Moneyball
 * scoring. Future signings lock it to General, with a tooltip saying why.
 */
export function ScoreModeToggle({
  mode,
  onChange,
  locked = false,
}: {
  mode: DashboardScoreMode;
  onChange: (mode: DashboardScoreMode) => void;
  /** Future signings are shown, which only attribute scores can rank. */
  locked?: boolean;
}) {
  if (!locked) {
    return (
      <SegmentedToggle
        legend="Score mode"
        options={MODES}
        value={mode}
        onChange={onChange}
      />
    );
  }
  return (
    <Tooltip
      content="Future signings are ranked on attribute scores: season stats can't project how a player grows."
      focusable
    >
      {(tooltipId) => (
        <SegmentedToggle
          legend="Score mode"
          options={MODES}
          value="general"
          onChange={onChange}
          disabled
          aria-describedby={tooltipId}
        />
      )}
    </Tooltip>
  );
}
