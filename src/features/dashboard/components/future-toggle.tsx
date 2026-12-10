import { SegmentedToggle } from "@/components/ui/segmented-toggle/segmented-toggle";
import { Tooltip } from "@/components/ui/tooltip/tooltip";

const HORIZONS = [
  { value: "now", label: "Now" },
  { value: "future", label: "Future" },
] as const;

/**
 * Whether Recommended signings show who improves the XI now, or young players
 * ranked by the score they are expected to reach.
 */
export function FutureToggle({
  future,
  onChange,
}: {
  future: boolean;
  onChange: (future: boolean) => void;
}) {
  return (
    <Tooltip content="Future lists players up to your development age limit, ranked by the score they're expected to reach, each in the slot where their potential stands out.">
      {(tooltipId) => (
        <SegmentedToggle
          legend="Signings for"
          options={HORIZONS}
          value={future ? "future" : "now"}
          onChange={(horizon) => onChange(horizon === "future")}
          aria-describedby={tooltipId}
        />
      )}
    </Tooltip>
  );
}
