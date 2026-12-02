import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  formatPlayerBasicCell,
  formatPlayerDynamicCell,
  formatTableDynamicCell,
  TableScoreContent,
} from "./table-cells";

describe("shared table cells", () => {
  it("renders loading for missing rows and missing honesty for absent values", () => {
    expect(formatTableDynamicCell(undefined, "ca")).toBe("…");
    expect(formatTableDynamicCell({ dynamicValues: {} }, "ca")).toBe("—");
    expect(formatTableDynamicCell({ dynamicValues: { ca: null } }, "ca")).toBe(
      "—",
    );
    expect(formatTableDynamicCell({ dynamicValues: { ca: 72 } }, "ca")).toBe(
      "72",
    );
  });

  it("renders zero dynamic values as a value instead of missing", () => {
    expect(formatTableDynamicCell({ dynamicValues: { ca: 0 } }, "ca")).toBe(
      "0",
    );
  });

  it("formats height with its centimeter unit while keeping loading and missing", () => {
    expect(
      formatTableDynamicCell({ dynamicValues: { height: 188 } }, "height"),
    ).toBe("188 cm");
    expect(formatTableDynamicCell(undefined, "height")).toBe("…");
    expect(formatTableDynamicCell({ dynamicValues: {} }, "height")).toBe("—");
    expect(
      formatTableDynamicCell({ dynamicValues: { height: null } }, "height"),
    ).toBe("—");
  });

  it("shows a player's wage, flags, and closed choices as the app names them", () => {
    const row = {
      dynamicValues: {
        wage: 45000,
        transfer_listed: 1,
        on_loan: 0,
        preferred_foot: "left",
        team_level: "senior",
        position: "DM, MC",
        contract_year: 2028,
      },
    };

    expect(formatPlayerDynamicCell(row, "wage")).toBe("€45k");
    expect(formatPlayerDynamicCell(row, "transfer_listed")).toBe("Yes");
    expect(formatPlayerDynamicCell(row, "on_loan")).toBe("No");
    expect(formatPlayerDynamicCell(row, "preferred_foot")).toBe("Left");
    expect(formatPlayerDynamicCell(row, "team_level")).toBe("Senior");
    expect(formatPlayerDynamicCell(row, "position")).toBe("DM, MC");
    expect(formatPlayerDynamicCell(row, "contract_year")).toBe("2028");
  });

  it("keeps loading and missing player values apart from a flag that is off", () => {
    expect(formatPlayerDynamicCell(undefined, "wage")).toBe("…");
    expect(formatPlayerDynamicCell({ dynamicValues: {} }, "wage")).toBe("—");
    expect(
      formatPlayerDynamicCell({ dynamicValues: { on_loan: null } }, "on_loan"),
    ).toBe("—");
  });

  describe("player basic cells", () => {
    const row = {
      name: "Ada Example",
      age: 25,
      nationalities: ["England"],
      club: "Example FC",
      division: "Premier Division",
      ca: 140,
      pa: 165,
      marketValueGbp: 2_500_000,
    };

    it("presents values with currency and accessible titles", () => {
      expect(formatPlayerBasicCell(row, "name")).toEqual({
        text: "Ada Example",
        title: "Ada Example",
        numeric: false,
      });
      expect(formatPlayerBasicCell(row, "age")).toEqual({
        text: "25",
        title: "25",
        numeric: true,
      });
      expect(formatPlayerBasicCell(row, "ca")).toEqual({
        text: "140",
        numeric: true,
      });
      expect(formatPlayerBasicCell(row, "value")).toEqual({
        text: "€2.5M",
        numeric: true,
      });
    });

    it("presents loading placeholders and missing value honesty", () => {
      expect(formatPlayerBasicCell(undefined, "ca")).toEqual({
        text: "…",
        numeric: true,
      });
      expect(formatPlayerBasicCell(undefined, "name")).toEqual({
        text: "…",
        numeric: false,
      });
      expect(formatPlayerBasicCell(undefined, "age")).toEqual({
        text: "…",
        numeric: true,
      });
      expect(formatPlayerBasicCell({ ...row, age: null }, "age")).toEqual({
        text: "—",
        numeric: true,
      });
      expect(
        formatPlayerBasicCell({ ...row, marketValueGbp: null }, "value"),
      ).toEqual({ text: "—", numeric: true });
      expect(formatPlayerBasicCell({ ...row, club: null }, "club")).toEqual({
        text: "—",
        numeric: false,
      });
    });
  });

  it("renders scores with the table badge and preserves loading vs missing", () => {
    const { rerender } = render(
      <TableScoreContent score={82} roleName="Deep-lying playmaker" />,
    );
    expect(
      screen.getByRole("img", {
        name: "Deep-lying playmaker: 82, Excellent",
      }),
    ).toBeInTheDocument();

    rerender(<TableScoreContent score={undefined} roleName="Scout" />);
    expect(screen.getByText("—")).toBeInTheDocument();

    rerender(
      <TableScoreContent score={undefined} roleName="Scout" isLoading />,
    );
    expect(screen.getByText("…")).toBeInTheDocument();
  });

  it("prefers loading over a retained numeric score", () => {
    render(<TableScoreContent score={72} roleName="Scout" isLoading />);
    expect(screen.getByText("…")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Scout: 72, Good" })).toBeNull();
  });
});
