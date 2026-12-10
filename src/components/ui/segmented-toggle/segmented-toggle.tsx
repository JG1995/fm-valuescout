export type SegmentedOption<T extends string> = {
  value: T;
  label: string;
};

/**
 * One choice from a few as a row of pressed buttons, styled like Search's
 * Percentiles vs toggle. Disabled, it still shows the value that applies.
 */
export function SegmentedToggle<T extends string>({
  legend,
  options,
  value,
  onChange,
  disabled = false,
  "aria-describedby": describedBy,
  tabIndex,
}: {
  /** The group's accessible name. */
  legend: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  "aria-describedby"?: string;
  /** Makes a disabled group reachable by keyboard, so its explanation is. */
  tabIndex?: number;
}) {
  return (
    <fieldset
      disabled={disabled}
      aria-describedby={describedBy}
      tabIndex={tabIndex}
      className="inline-flex rounded-md border border-outline bg-surface-container-high p-0.5 disabled:opacity-45"
    >
      <legend className="sr-only">{legend}</legend>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          className={
            value === option.value
              ? "h-8 rounded-sm bg-primary px-3 text-label-md text-on-primary"
              : "h-8 rounded-sm px-3 text-label-md text-on-surface-variant enabled:hover:text-on-surface"
          }
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </fieldset>
  );
}
