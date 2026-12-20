import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { academyKeys } from "@/features/academy/api/academy-keys";
import { clubDnaKeys } from "@/features/club-dna/api/club-dna-keys";
import {
  DEFAULT_GRAPHICS_STATUS,
  setGraphicsChooseIpcMockMode,
  setGraphicsMutationIpcMockMode,
  setGraphicsStatusIpcMock,
  setGraphicsStatusIpcMockMode,
} from "@/features/graphics/api/graphics-ipc-mock";
import { graphicsKeys } from "@/features/graphics/api/graphics-keys";
import { plannerKeys } from "@/features/planner/api/planner-keys";
import { playerKeys } from "@/features/player-profile/api/player-keys";
import { searchKeys } from "@/features/search/api/search-keys";
import { savesQueryOptions } from "@/features/snapshot/api/saves-query-options";
import { snapshotKeys } from "@/features/snapshot/api/snapshot-keys";
import type { SaveSummary } from "@/features/snapshot/types/save";
import { staffKeys } from "@/features/staff/api/staff-keys";
import {
  getManagedClubBoostIpcMockCalls,
  holdManagedClubBoostInDynamicPa,
  setManagedClubBoostDynamicPaUnavailable,
  setManagedClubBoostError,
  setManagedClubBoostRecoveryRequired,
} from "@/testing/managed-club-boost-ipc-mock";
import { renderWithProviders } from "@/testing/render-with-providers";
import {
  type SnapshotMetadata,
  setCurrentSnapshotIpcMockFailure,
  setSnapshotHistoryIpcMock,
} from "@/testing/snapshot-ipc-mock";

const HISTORY: SnapshotMetadata[] = [
  {
    id: 11,
    contextToken: "snapshot-token-11",
    saveId: 1,
    customName: null,
    gameDate: "2026-06-01",
    gameDateSource: "inGame",
    playerCount: 21,
    loadedAtUtc: "2026-07-28T13:00:00.000Z",
    isCurrent: false,
    isKept: false,
  },
  {
    id: 12,
    contextToken: "snapshot-token-12",
    saveId: 1,
    customName: null,
    gameDate: "2026-08-01",
    gameDateSource: "inGame",
    playerCount: 24,
    loadedAtUtc: "2026-07-28T15:00:00.000Z",
    isCurrent: true,
    isKept: false,
  },
];

/** Holds every request for the `commands` until the test releases it. */
function holdIpcCommands(commands: string[]): (() => void)[] {
  const internals = (
    window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (
          cmd: string,
          args?: Record<string, unknown>,
          options?: unknown,
        ) => Promise<unknown>;
      };
    }
  ).__TAURI_INTERNALS__;
  const invoke = internals.invoke;
  const held: (() => void)[] = [];
  internals.invoke = (cmd, args, options) => {
    if (!commands.includes(cmd)) return invoke(cmd, args, options);
    return new Promise((resolve) => {
      held.push(() => resolve(invoke(cmd, args, options)));
    });
  };
  return held;
}

describe("Settings", () => {
  it("puts what a save needs first and the once-a-season boosts last", async () => {
    renderWithProviders({ initialEntries: ["/settings"] });
    await screen.findByRole("heading", { level: 1, name: "Settings" });

    expect(
      screen
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual([
      "Save data",
      "Bridge",
      "Graphics",
      "All boosts",
      "Open-source notices",
    ]);
  });

  it("renders Save data and Bridge without a managed-club section", async () => {
    renderWithProviders({ initialEntries: ["/settings"] });

    expect(
      await screen.findByRole("heading", { level: 1, name: "Settings" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Save data" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Managed club" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Managed club" })).toBeNull();
    expect(screen.getByRole("region", { name: "Bridge" })).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", {
        level: 3,
        name: "Bridge plugin install",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Load Data" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Active save" }),
    ).toBeInTheDocument();
  });

  it("paints the snapshot history with the page, without a loading state", async () => {
    setSnapshotHistoryIpcMock(HISTORY);
    const seen = new Set<string>();
    const observer = new MutationObserver(() => {
      seen.add(document.body.textContent ?? "");
    });
    observer.observe(document.body, { childList: true, subtree: true });
    renderWithProviders({ initialEntries: ["/settings"] });

    await screen.findByRole("heading", { level: 1, name: "Settings" });
    expect(
      screen.getByRole("heading", { level: 3, name: "Snapshot history" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Rename snapshot 2026-08-01" }),
    ).toBeInTheDocument();
    observer.disconnect();
    expect(
      [...seen].some((text) => text.includes("Loading snapshot history…")),
    ).toBe(false);
  });

  it("does not wait for the bridge and graphics status to paint", async () => {
    const held = holdIpcCommands([
      "get_bridge_install_status",
      "get_bridge_status",
      "get_graphics_status",
    ]);
    renderWithProviders({ initialEntries: ["/settings"] });

    await screen.findByRole("heading", { level: 1, name: "Settings" });
    expect(
      screen.getByRole("combobox", { name: "Active save" }),
    ).toBeInTheDocument();
    const bridge = screen.getByRole("region", { name: "Bridge" });
    expect(within(bridge).getByRole("status")).toHaveTextContent(
      "Loading bridge status…",
    );
    const graphics = screen.getByRole("region", { name: "Graphics" });
    expect(within(graphics).getByRole("status")).toHaveTextContent(
      "Loading graphics status…",
    );

    for (const release of held) release();
    expect(
      await within(bridge).findByRole("heading", {
        level: 3,
        name: "Bridge plugin install",
      }),
    ).toBeInTheDocument();
  });

  it("renders the fmsave license in the open-source notices", async () => {
    renderWithProviders({ initialEntries: ["/settings"] });

    const notices = await screen.findByRole("region", {
      name: "Open-source notices",
    });
    expect(notices).toHaveTextContent("Copyright (c) 2026 Randal S. Olson");
    expect(notices).toHaveTextContent("fmsave 0.10.0");
  });

  it("confirms and applies every managed-club boost in one action", async () => {
    const user = userEvent.setup();
    renderWithProviders({ initialEntries: ["/settings"] });

    const section = await screen.findByRole("region", {
      name: "All boosts",
    });
    await user.click(
      within(section).getByRole("button", { name: "Apply all boosts" }),
    );

    const dialog = screen.getByRole("dialog", { name: "Apply all boosts?" });
    const steps = within(dialog)
      .getAllByRole("listitem")
      .slice(0, 4)
      .map((step) => step.textContent);
    expect(steps).toEqual([
      "Make all Wonderkids.",
      "Grow eligible young players’ PA and CA from current-season performance.",
      "Boost all player CA towards PA by age 25, at most +20 each.",
      "Apply the staff CA boost.",
    ]);
    const rules = within(dialog)
      .getByText("How dynamic PA is worked out")
      .closest("details");
    expect(rules).not.toHaveAttribute("open");
    expect(rules).toHaveTextContent(
      "Players aged 23 or younger with CA within 2 of PA and at least 900 minutes this season.",
    );
    expect(rules).toHaveTextContent(
      "Growth by minutes: +1 from 900, +2 from 1,800, +3 from 2,700.",
    );
    expect(rules).toHaveTextContent(
      "adjusted for league strength: ×0 below 50, ×1 from 50, ×1.5 from 75, ×2 from 90. Rounded up.",
    );
    expect(rules).toHaveTextContent(
      "At most +6 at 20 or younger, +4 at 21–22, +2 at 23.",
    );
    expect(rules).toHaveTextContent(
      "CA rises to the new PA. No player gains more than +15 PA in this save.",
    );
    expect(rules).toHaveTextContent(
      "another run can award growth again from the same stats",
    );
    expect(dialog).toHaveTextContent("Cannot be undone.");
    await user.click(
      within(dialog).getByRole("button", { name: "Apply all boosts" }),
    );

    expect(
      await within(section).findByText(
        "Completed: 9 updated, 3 skipped, 0 failed.",
      ),
    ).toBeInTheDocument();
    expect(
      within(section).getByText("Dynamic PA awarded to 2 players."),
    ).toBeInTheDocument();
    const recipients = within(section).getAllByRole("listitem");
    expect(recipients.map((recipient) => recipient.textContent)).toEqual([
      "Potential Scout150 → 154 PA (+4)",
      "Young Striker168 → 170 PA (+2)",
    ]);
    expect(
      within(section).getByRole("list", { name: "Dynamic PA recipients" }),
    ).toBeInTheDocument();
    expect(
      within(recipients[0]).getByRole("link", { name: "Potential Scout" }),
    ).toHaveAttribute("href", "/players/42");
    expect(within(section).queryByText(/Dynamic PA unavailable/)).toBeNull();
    expect(getManagedClubBoostIpcMockCalls()).toHaveLength(1);
  });

  it("names the dynamic PA phase while it runs", async () => {
    const release = holdManagedClubBoostInDynamicPa();
    const user = userEvent.setup();
    renderWithProviders({ initialEntries: ["/settings"] });
    const section = await screen.findByRole("region", { name: "All boosts" });

    await user.click(
      within(section).getByRole("button", { name: "Apply all boosts" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Apply all boosts?" });
    await user.click(
      within(dialog).getByRole("button", { name: "Apply all boosts" }),
    );

    expect(
      await within(dialog).findByText(
        "Growing PA and CA: 1 of 3 processed. 1 updated, 0 skipped, 0 failed.",
      ),
    ).toBeInTheDocument();
    release();
    expect(await within(section).findByText(/^Completed:/)).toBeInTheDocument();
  });

  it("explains a dynamic PA phase without season stats as information, not failure", async () => {
    setManagedClubBoostDynamicPaUnavailable("seasonStats");
    const user = userEvent.setup();
    renderWithProviders({ initialEntries: ["/settings"] });
    const section = await screen.findByRole("region", { name: "All boosts" });

    await user.click(
      within(section).getByRole("button", { name: "Apply all boosts" }),
    );
    await user.click(
      within(
        screen.getByRole("dialog", { name: "Apply all boosts?" }),
      ).getByRole("button", { name: "Apply all boosts" }),
    );

    expect(
      await within(section).findByText(
        "Completed: 7 updated, 5 skipped, 0 failed.",
      ),
    ).toBeInTheDocument();
    expect(
      within(section).getByText("Dynamic PA awarded to 0 players."),
    ).toBeInTheDocument();
    expect(within(section).queryByRole("list")).toBeNull();
    expect(
      within(section).getByText(
        "Dynamic PA unavailable: current-season stats are required.",
      ),
    ).toBeInTheDocument();
    expect(
      within(section).getByRole("button", { name: "Apply all boosts" }),
    ).toBeEnabled();
  });

  it("blocks a recovery retry until Load Data replaces the snapshot", async () => {
    setManagedClubBoostRecoveryRequired(true);
    const user = userEvent.setup();
    const { queryClient } = renderWithProviders({
      initialEntries: ["/settings"],
    });
    const section = await screen.findByRole("region", { name: "All boosts" });
    const action = within(section).getByRole("button", {
      name: "Apply all boosts",
    });

    await user.click(action);
    await user.click(
      within(
        screen.getByRole("dialog", { name: "Apply all boosts?" }),
      ).getByRole("button", { name: "Apply all boosts" }),
    );

    expect(await within(section).findByText(/Stopped:/)).toBeInTheDocument();
    expect(action).toBeDisabled();

    setSnapshotHistoryIpcMock([
      ...HISTORY.map((snapshot) => ({ ...snapshot, isCurrent: false })),
      {
        ...HISTORY[1],
        id: 13,
        contextToken: "snapshot-token-13",
        gameDate: "2026-09-01",
        isCurrent: true,
      },
    ]);
    await queryClient.invalidateQueries({ queryKey: snapshotKeys.all });

    await waitFor(() => {
      const currentSection = screen.getByRole("region", { name: "All boosts" });
      expect(
        within(currentSection).getByRole("button", {
          name: "Apply all boosts",
        }),
      ).toBeEnabled();
      expect(within(currentSection).queryByText(/Stopped:/)).toBeNull();
    });
  });

  it("clears a snapshot-less save error when the active save changes", async () => {
    setManagedClubBoostError("Load Data before using boosts");
    const user = userEvent.setup();
    const { queryClient } = renderWithProviders({
      initialEntries: ["/settings"],
    });
    const section = await screen.findByRole("region", { name: "All boosts" });

    await user.click(
      within(section).getByRole("button", { name: "Apply all boosts" }),
    );
    await user.click(
      within(
        screen.getByRole("dialog", { name: "Apply all boosts?" }),
      ).getByRole("button", { name: "Apply all boosts" }),
    );
    expect(
      await screen.findByText(/Load Data before using boosts/),
    ).toBeInTheDocument();

    const saves = queryClient.getQueryData<SaveSummary[]>(
      savesQueryOptions.queryKey,
    );
    expect(saves).toHaveLength(1);
    if (!saves) throw new Error("Expected the default save");
    queryClient.setQueryData<SaveSummary[]>(savesQueryOptions.queryKey, [
      { ...saves[0], isActive: false },
      {
        id: 2,
        contextToken: "save-token-2",
        name: "Other save",
        isActive: true,
        createdAtUtc: "2026-07-29T00:00:00.000Z",
        updatedAtUtc: "2026-07-29T00:00:00.000Z",
        linkedSaveFileName: null,
        playerShortlists: [],
      },
    ]);

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Apply all boosts?" }),
      ).toBeNull();
      expect(screen.queryByText(/Load Data before using boosts/)).toBeNull();
    });
  });

  it("renders safe graphics controls and updates feedback when indexing finishes", async () => {
    const user = userEvent.setup();
    const { queryClient } = renderWithProviders({
      initialEntries: ["/settings"],
    });

    const graphics = await screen.findByRole("region", { name: "Graphics" });
    expect(graphics).toHaveTextContent("No root selected");
    expect(graphics).not.toHaveTextContent("Indexed");
    expect(
      within(graphics).getByRole("button", { name: "Choose graphics folder" }),
    ).toBeInTheDocument();
    expect(
      within(graphics).getByRole("button", { name: "Rescan graphics" }),
    ).toBeDisabled();
    expect(
      within(graphics).getByRole("button", { name: "Clear graphics folder" }),
    ).toBeDisabled();

    await user.click(
      within(graphics).getByRole("button", { name: "Choose graphics folder" }),
    );
    expect(await screen.findByText(/index is rebuilding/)).toBeInTheDocument();

    setGraphicsStatusIpcMock({
      ...DEFAULT_GRAPHICS_STATUS,
      selected: true,
      generation: 1,
      rebuilding: false,
    });
    await queryClient.invalidateQueries({ queryKey: graphicsKeys.status() });
    expect(
      await within(graphics).findByText("Graphics settings updated."),
    ).toBeInTheDocument();
    expect(graphics).not.toHaveTextContent("index is rebuilding");
  });

  it("reports cleared graphics selection without claiming a rebuild", async () => {
    setGraphicsStatusIpcMock({ ...DEFAULT_GRAPHICS_STATUS, selected: true });
    const user = userEvent.setup();
    renderWithProviders({ initialEntries: ["/settings"] });
    const graphics = await screen.findByRole("region", { name: "Graphics" });

    await user.click(
      within(graphics).getByRole("button", { name: "Clear graphics folder" }),
    );
    expect(
      await within(graphics).findByText("Graphics folder selection cleared."),
    ).toBeInTheDocument();
    expect(graphics).toHaveTextContent("No root selected");
    expect(graphics).not.toHaveTextContent("index is rebuilding");
    expect(
      within(graphics).getByRole("button", { name: "Rescan graphics" }),
    ).toBeDisabled();
  });

  it("shows bounded nonzero scan diagnostics, including configured limits", async () => {
    setGraphicsStatusIpcMock({
      generation: 2,
      selected: true,
      candidate: { available: false, source: "absent" },
      summary: {
        configs: 4,
        mappings: 7,
        truncated: true,
        diagnostics: {
          configLimit: 1,
          entryLimit: 2,
          depthLimit: 3,
          mappingLimit: 4,
          configTooLarge: 5,
          configUnreadable: 6,
          malformedConfig: 7,
          invalidMapping: 8,
          sourceUnreadable: 9,
        },
      },
    });
    renderWithProviders({ initialEntries: ["/settings"] });

    const graphics = await screen.findByRole("region", { name: "Graphics" });
    expect(graphics).toHaveTextContent(
      "1 config-limit hits, 2 entry-limit hits, 3 depth-limit hits, 4 mapping-limit hits, 5 oversized configs, 6 unreadable configs, 7 malformed configs, 8 invalid mappings, 9 unreadable sources.",
    );
  });

  it("clears an earlier action error when a later action succeeds", async () => {
    const user = userEvent.setup();
    setGraphicsStatusIpcMock({
      ...DEFAULT_GRAPHICS_STATUS,
      selected: true,
    });
    setGraphicsMutationIpcMockMode("failed");
    renderWithProviders({ initialEntries: ["/settings"] });
    const graphics = await screen.findByRole("region", { name: "Graphics" });

    await user.click(
      within(graphics).getByRole("button", { name: "Choose graphics folder" }),
    );
    expect(
      await within(graphics).findByText(/Graphics update failed/),
    ).toBeInTheDocument();

    setGraphicsMutationIpcMockMode("ready");
    await user.click(
      within(graphics).getByRole("button", { name: "Rescan graphics" }),
    );
    await within(graphics).findByText(/index is rebuilding/);
    expect(within(graphics).queryByText(/Graphics update failed/)).toBeNull();
  });

  it("keeps graphics status unchanged when choosing is cancelled", async () => {
    const user = userEvent.setup();
    setGraphicsStatusIpcMock({
      ...DEFAULT_GRAPHICS_STATUS,
      generation: 7,
      selected: true,
    });
    setGraphicsChooseIpcMockMode("cancel");
    const { queryClient } = renderWithProviders({
      initialEntries: ["/settings"],
    });

    const graphics = await screen.findByRole("region", { name: "Graphics" });
    const statusBefore = queryClient.getQueryData(graphicsKeys.status());
    const choose = within(graphics).getByRole("button", {
      name: "Choose graphics folder",
    });
    await user.click(choose);

    await waitFor(() =>
      expect(queryClient.getMutationCache().getAll()[0]?.state.status).toBe(
        "success",
      ),
    );
    expect(within(graphics).getByRole("status")).toBeEmptyDOMElement();
    expect(graphics).toHaveTextContent("Generation 7");
    expect(graphics).not.toHaveTextContent("index is rebuilding");
    expect(queryClient.getQueryData(graphicsKeys.status())).toEqual(
      statusBefore,
    );
    expect(
      queryClient.getQueryState(graphicsKeys.status())?.isInvalidated,
    ).toBe(false);
  });

  it("keeps other Settings sections rendered when boost context fails", async () => {
    setCurrentSnapshotIpcMockFailure(true);
    renderWithProviders({ initialEntries: ["/settings"] });

    expect(
      await screen.findByText("Could not load boost context"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Graphics" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Save data" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Bridge" })).toBeInTheDocument();
  });

  it("keeps the other Settings sections rendered when graphics status fails", async () => {
    setGraphicsStatusIpcMockMode("failed");
    renderWithProviders({ initialEntries: ["/settings"] });

    expect(
      await screen.findByText("Could not load graphics data"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Save data" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Bridge" })).toBeInTheDocument();
  });

  it("invalidates current-only products when deleting the current snapshot", async () => {
    setSnapshotHistoryIpcMock(HISTORY);
    const user = userEvent.setup();
    const { queryClient } = renderWithProviders({
      initialEntries: ["/settings"],
    });
    queryClient.setQueryData(searchKeys.all, []);
    queryClient.setQueryData(playerKeys.all, []);
    queryClient.setQueryData(clubDnaKeys.all, []);
    queryClient.setQueryData(plannerKeys.all, []);
    queryClient.setQueryData(staffKeys.all, []);
    queryClient.setQueryData(academyKeys.classes(), []);

    expect(await screen.findByText(/24 players/)).toBeInTheDocument();
    await user.click(
      await screen.findByRole("button", {
        name: /^Delete snapshot 2026-08-01/,
      }),
    );
    await user.click(
      within(
        screen.getByRole("dialog", { name: /^Delete snapshot/ }),
      ).getByRole("button", { name: "Delete snapshot" }),
    );

    await waitFor(() => {
      expect(screen.getByText(/21 players/)).toBeInTheDocument();
      expect(queryClient.getQueryState(searchKeys.all)?.isInvalidated).toBe(
        true,
      );
      expect(queryClient.getQueryState(playerKeys.all)?.isInvalidated).toBe(
        true,
      );
      expect(queryClient.getQueryState(clubDnaKeys.all)?.isInvalidated).toBe(
        true,
      );
      expect(queryClient.getQueryState(plannerKeys.all)?.isInvalidated).toBe(
        true,
      );
      expect(queryClient.getQueryState(staffKeys.all)?.isInvalidated).toBe(
        true,
      );
      expect(queryClient.getQueryData(academyKeys.classes())).toBeUndefined();
    });
  });
});
