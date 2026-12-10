import type { DashboardScoreMode } from "../types/dashboard";
import { SegmentedToggle } from "./segmented-toggle";

const MODES = [
  { value: "general", label: "General" },
  { value: "moneyball", label: "Moneyball" },
] as const;

/** Switches every score on the dashboard between attribute and Moneyball scoring. */
export function ScoreModeToggle({
  mode,
  onChange,
}: {
  mode: DashboardScoreMode;
  onChange: (mode: DashboardScoreMode) => void;
}) {
  return (
    <SegmentedToggle
      legend="Score mode"
      options={MODES}
      value={mode}
      onChange={onChange}
    />
  );
}
