import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SegmentedToggle } from "@/components/ui/segmented-toggle/segmented-toggle";

const OPTIONS = [
  { value: "now", label: "Now" },
  { value: "future", label: "Future" },
] as const;

describe("SegmentedToggle", () => {
  it("names its group, presses the chosen option, and reports another", async () => {
    const onChange = vi.fn();
    render(
      <SegmentedToggle
        legend="Signings for"
        options={OPTIONS}
        value="now"
        onChange={onChange}
      />,
    );

    const group = screen.getByRole("group", { name: "Signings for" });
    expect(within(group).getByRole("button", { name: "Now" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      within(group).getByRole("button", { name: "Future" }),
    ).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(screen.getByRole("button", { name: "Future" }));
    expect(onChange).toHaveBeenCalledWith("future");
  });

  it("keeps showing its value but takes no choice while disabled", async () => {
    const onChange = vi.fn();
    render(
      <SegmentedToggle
        legend="Score mode"
        options={[
          { value: "general", label: "General" },
          { value: "moneyball", label: "Moneyball" },
        ]}
        value="general"
        onChange={onChange}
        disabled
      />,
    );

    expect(screen.getByRole("group", { name: "Score mode" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "General" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await userEvent.click(screen.getByRole("button", { name: "Moneyball" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
