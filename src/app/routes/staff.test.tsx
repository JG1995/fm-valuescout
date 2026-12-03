import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import type { RouterContext } from "@/app/router-context";
import { playerResultContextMutationKey } from "@/components/player-table/player-result-context";
import { currentSnapshotQueryOptions } from "@/features/snapshot/api/current-snapshot-query-options";
import { snapshotKeys } from "@/features/snapshot/api/snapshot-keys";
import type { SnapshotSummary } from "@/features/snapshot/types/snapshot";
import { staffKeys } from "@/features/staff/api/staff-keys";
import { routeTree } from "@/routeTree.gen";
import {
  defaultPlayerTableLayouts,
  usePlayerTableStore,
} from "@/stores/use-player-table-store";
import {
  shortlistFilterKey,
  useShortlistFilterStore,
} from "@/stores/use-shortlist-filter-store";
import {
  resolvePendingPlannerTeamSaveIpcMock,
  setManagedClubIpcMock,
  setPlannerDepthError,
  setPlannerTeamRemovalImpacts,
  setPlannerTeamSavePending,
} from "@/testing/planner-ipc-mock";
import {
  resolveCreateSaveIpcMock,
  resolveLoadDataIpcMock,
  resolveSetActiveSaveIpcMock,
} from "@/testing/snapshot-ipc-mock";
import {
  fixtureStaff,
  fixtureStaffAssignmentOptimization,
  fixtureStaffAssignmentTargets,
  getLastStaffArgs,
  getLastStaffAssignmentOptimizerIpcArgs,
  getLastStaffAssignmentTargetsIpcArgs,
  getMyStaffBoostIpcMockCalls,
  getSearchStaffIpcMockCalls,
  rejectPendingMyStaffBoostIpcMock,
  resolvePendingMyStaffBoostIpcMock,
  sendPendingMyStaffBoostProgressIpcMock,
  setMyStaffBoostIpcMockMode,
  setStaffAssignmentOptimizationIpcMock,
  setStaffAssignmentTargetsIpcMock,
  setStaffFamilyConfigured,
  setStaffListIpcMockMode,
  setStaffOverride,
  setStaffSearchIpcMockMode,
  setStaffShortlistOverride,
} from "@/testing/staff-ipc-mock";

function renderStaffRoute(initialEntry = "/staff") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
  });
  const router = createRouter({
    routeTree,
    context: { queryClient } satisfies RouterContext,
    defaultPreloadStaleTime: 0,
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
  return {
    router,
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  };
}

const SUPERSEDED = new Error("Superseded by a newer request");

type HeldStaffSearchRequest = {
  args: Record<string, unknown>;
  /** Answers from the shared IPC mock. */
  resolve: () => void;
  reject: (error: Error) => void;
};

/**
 * Holds every `search_staff` request that names its table until the test
 * settles it. Other requests keep the shared IPC mock, which the test setup
 * registers again after each test.
 */
function holdNamedStaffSearchRequests(): HeldStaffSearchRequest[] {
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
  const held: HeldStaffSearchRequest[] = [];
  internals.invoke = (cmd, args, options) => {
    if (cmd !== "search_staff" || !args?.tableId) {
      return invoke(cmd, args, options);
    }
    return new Promise((resolve, reject) => {
      held.push({
        args,
        resolve: () => resolve(invoke(cmd, args, options)),
        reject,
      });
    });
  };
  return held;
}

/** Holds every `command` request until the test releases it. */
function holdIpcCommand(command: string): (() => void)[] {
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
    if (cmd !== command) {
      return invoke(cmd, args, options);
    }
    return new Promise((resolve) => {
      held.push(() => resolve(invoke(cmd, args, options)));
    });
  };
  return held;
}

type IpcInvoke = (
  cmd: string,
  args?: Record<string, unknown>,
  options?: unknown,
) => Promise<unknown>;

function tauriInternals() {
  return (window as unknown as { __TAURI_INTERNALS__: { invoke: IpcInvoke } })
    .__TAURI_INTERNALS__;
}

/** Records the arguments of every `command` request. */
function recordIpcCalls(command: string): Record<string, unknown>[] {
  const internals = tauriInternals();
  const invoke = internals.invoke;
  const calls: Record<string, unknown>[] = [];
  internals.invoke = (cmd, args, options) => {
    if (cmd === command) calls.push(args ?? {});
    return invoke(cmd, args, options);
  };
  return calls;
}

/** Holds every `command` request that `matches` until the test releases it. */
function holdMatchingIpcCalls(
  command: string,
  matches: (args: Record<string, unknown>) => boolean,
): (() => void)[] {
  const internals = tauriInternals();
  const invoke = internals.invoke;
  const held: (() => void)[] = [];
  internals.invoke = (cmd, args, options) => {
    if (cmd !== command || !matches(args ?? {})) {
      return invoke(cmd, args, options);
    }
    return new Promise((resolve) => {
      held.push(() => resolve(invoke(cmd, args, options)));
    });
  };
  return held;
}

/** Records every text that appeared in the document while it is observed. */
function observeTexts() {
  const texts = new Set<string>();
  const observer = new MutationObserver(() => {
    texts.add(document.body.textContent ?? "");
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  return {
    sawText: (text: string) =>
      [...texts].some((content) => content.includes(text)),
    stop: () => observer.disconnect(),
  };
}

describe("staff route", () => {
  beforeEach(() => {
    usePlayerTableStore.setState({ layouts: defaultPlayerTableLayouts() });
  });

  it("adds Staff Search to navigation and opens Search-only with all default role columns", async () => {
    await resolveLoadDataIpcMock();
    renderStaffRoute();

    const staffLink = await screen.findByRole("link", { name: "Staff Search" });
    expect(staffLink).toHaveAttribute("aria-current", "page");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Staff Search" }),
    ).toHaveClass("sr-only");
    expect(screen.queryByRole("tablist")).toBeNull();

    const table = await screen.findByRole("table", {
      name: "Staff search results",
    });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .filter((header) => header.getAttribute("scope") === "col"),
    ).toHaveLength(26);
    expect(
      within(table).getByRole("columnheader", { name: "Coach: Goalkeeping" }),
    ).toBeInTheDocument();
    expect(within(table).getByText("Alex Coach")).toBeInTheDocument();
  });

  it("renders My Staff canonically with club context and no selector", async () => {
    await resolveLoadDataIpcMock();
    setManagedClubIpcMock({
      clubName: "Metro FC",
      clubUid: 1,
      status: "available",
      unclassifiedPlayerCount: 0,
    });
    const { router } = renderStaffRoute("/staff?view=my-staff");

    expect(router.state.location.pathname).toBe("/staff");
    const myStaffLink = await screen.findByRole("link", {
      name: "My Staff",
    });
    expect(myStaffLink).toHaveAttribute("aria-current", "page");
    expect(
      await screen.findByRole("heading", { name: "My Staff" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Managed club: Metro FC")).toBeInTheDocument();
    expect(
      await screen.findByRole("table", { name: "Staff overview" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Managed club" })).toBeNull();
  });

  it("renders My Staff without Staff Search when search_staff fails", async () => {
    await resolveLoadDataIpcMock();
    setStaffSearchIpcMockMode("error");
    renderStaffRoute("/staff?view=my-staff");

    expect(
      await screen.findByRole("table", { name: "Staff overview" }),
    ).toBeInTheDocument();
    expect(getSearchStaffIpcMockCalls()).toHaveLength(0);
  });

  it("shows the Club setup link with no selector when My Staff is unconfigured", async () => {
    await resolveLoadDataIpcMock();
    setStaffFamilyConfigured(false);
    renderStaffRoute("/staff?view=my-staff");

    expect(
      await screen.findByText("Choose your managed club", { exact: true }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open Managed Club" }),
    ).toHaveAttribute("href", "/my-club#managed-club");
    expect(screen.queryByRole("combobox", { name: "Managed club" })).toBeNull();
  });

  it("keeps projected shortlist columns sortable without showing job metadata", async () => {
    await resolveLoadDataIpcMock();
    setStaffShortlistOverride([
      fixtureStaff({
        shortlist: {
          preferredJob: "Technical Director",
          coachingQualifications: "Continental Pro",
        },
      }),
    ]);
    const user = userEvent.setup();
    const { router } = renderStaffRoute("/staff?shortlistOnly=true");

    const allJobsTable = await screen.findByRole("table", {
      name: "Staff Shortlist",
    });
    await user.click(within(allJobsTable).getByRole("button", { name: "CA" }));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        shortlistSort: "ca",
        shortlistDir: "asc",
      });
    });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Preferred Job" }),
      "Technical Director",
    );
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        preferredJob: "Technical Director",
        shortlistSort: "ca",
        shortlistDir: "asc",
        shortlistContextSort: "role.technical_director",
        shortlistContextDir: "desc",
      });
    });
    const table = await screen.findByRole("table", { name: "Staff Shortlist" });
    expect(
      within(table).queryByRole("columnheader", { name: "Preferred Job" }),
    ).toBeNull();
    await user.click(
      within(table).getByRole("button", { name: "Coaching Qualifications" }),
    );
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        shortlistSort: "ca",
        shortlistDir: "asc",
        shortlistContextSort: "coaching_qualifications",
        shortlistContextDir: "asc",
      });
    });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Preferred Job" }),
      "",
    );
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        shortlistSort: "ca",
        shortlistDir: "asc",
      });
      expect(router.state.location.search).not.toHaveProperty(
        "shortlistContextSort",
      );
      expect(router.state.location.search).not.toHaveProperty(
        "shortlistContextDir",
      );
    });
    expect(
      within(
        await screen.findByRole("table", { name: "Staff Shortlist" }),
      ).getByRole("columnheader", { name: "CA" }),
    ).toHaveAttribute("aria-sort", "ascending");
  });

  it("does not truncate a staff member's Age cell", async () => {
    await resolveLoadDataIpcMock();
    renderStaffRoute();

    const table = await screen.findByRole("table", {
      name: "Staff search results",
    });
    const cell = within(table).getAllByTitle("44")[0];
    expect(cell).toHaveClass("whitespace-nowrap");
    expect(cell).not.toHaveClass("truncate");
  });

  it("normalizes invalid view and sort state to Search and CA", async () => {
    await resolveLoadDataIpcMock();
    const { router } = renderStaffRoute(
      "/staff?view=wrong&sort=role.not_real&dir=sideways",
    );
    await screen.findByRole("table", { name: "Staff search results" });
    expect(router.state.location.search).toMatchObject({
      view: "search",
      sort: "ca",
      dir: "desc",
    });
  });

  it("keeps standalone Staff Search sorting in sync with its URL state", async () => {
    await resolveLoadDataIpcMock();
    const user = userEvent.setup();
    const { router } = renderStaffRoute("/staff");
    const table = await screen.findByRole("table", {
      name: "Staff search results",
    });

    await user.click(within(table).getByRole("button", { name: "CA" }));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        sort: "ca",
        dir: "asc",
        searchSort: "ca",
        searchDir: "asc",
      });
    });
    const sortedTable = await screen.findByRole("table", {
      name: "Staff search results",
    });
    expect(
      within(sortedTable).getByRole("columnheader", { name: "CA" }),
    ).toHaveAttribute("aria-sort", "ascending");
  });

  it("names the Staff Search table only on its requested first page", async () => {
    await resolveLoadDataIpcMock();
    const user = userEvent.setup();
    renderStaffRoute("/staff");
    const table = await screen.findByRole("table", {
      name: "Staff search results",
    });
    expect(getSearchStaffIpcMockCalls()).not.toContainEqual(
      expect.objectContaining({ tableId: expect.anything() }),
    );
    const callsBeforeSort = getSearchStaffIpcMockCalls().length;

    await user.click(within(table).getByRole("button", { name: "CA" }));
    await waitFor(() =>
      expect(
        within(table).getByRole("columnheader", { name: "CA" }),
      ).toHaveAttribute("aria-sort", "ascending"),
    );
    // The route loader's prefetch and every other request stay unnamed.
    const namedCalls = getSearchStaffIpcMockCalls()
      .slice(callsBeforeSort)
      .filter((call) => (call as { tableId?: string }).tableId !== undefined);
    expect(namedCalls).toEqual([
      expect.objectContaining({
        offset: 0,
        sortBy: "ca",
        sortDir: "asc",
        tableId: "staff-search",
      }),
    ]);
  });

  it("refetches the committed Staff Search page without naming the table", async () => {
    await resolveLoadDataIpcMock();
    const { queryClient } = renderStaffRoute("/staff");
    expect(await screen.findByText("Alex Coach")).toBeInTheDocument();
    const callsBeforeRefetch = getSearchStaffIpcMockCalls().length;

    await queryClient.invalidateQueries({ queryKey: staffKeys.all });

    const refetches = getSearchStaffIpcMockCalls().slice(callsBeforeRefetch);
    expect(refetches).toContainEqual(expect.objectContaining({ offset: 0 }));
    expect(refetches).not.toContainEqual(
      expect.objectContaining({ tableId: expect.anything() }),
    );
  });

  it("never shows a superseded Staff Search request as an error and requests it again", async () => {
    await resolveLoadDataIpcMock();
    const user = userEvent.setup();
    renderStaffRoute("/staff");
    const table = await screen.findByRole("table", {
      name: "Staff search results",
    });
    const held = holdNamedStaffSearchRequests();

    await user.click(within(table).getByRole("button", { name: "CA" }));
    await waitFor(() => expect(held).toHaveLength(1));
    // The refetch replaces an error within one render, so record every alert.
    const alerts: string[] = [];
    const observer = new MutationObserver(() => {
      for (const alert of document.querySelectorAll('[role="alert"]')) {
        alerts.push(alert.textContent ?? "");
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    act(() => held[0].reject(SUPERSEDED));

    await waitFor(() => expect(held).toHaveLength(2));
    act(() => held[1].resolve());
    await waitFor(() =>
      expect(
        within(table).getByRole("columnheader", { name: "CA" }),
      ).toHaveAttribute("aria-sort", "ascending"),
    );
    observer.disconnect();
    expect(alerts).toEqual([]);
  });

  it("loads a returned-to Staff Search query whose request was superseded", async () => {
    await resolveLoadDataIpcMock();
    const user = userEvent.setup();
    renderStaffRoute("/staff");
    const table = await screen.findByRole("table", {
      name: "Staff search results",
    });
    const held = holdNamedStaffSearchRequests();

    await user.click(within(table).getByRole("button", { name: "CA" }));
    await waitFor(() => expect(held).toHaveLength(1));
    await user.click(within(table).getByRole("button", { name: "Age" }));
    await waitFor(() => expect(held).toHaveLength(2));
    // Back to CA ascending while its superseded request is still in flight.
    await user.click(within(table).getByRole("button", { name: "CA" }));
    act(() => held[0].reject(SUPERSEDED));

    await waitFor(() => expect(held).toHaveLength(3));
    expect(held[2].args).toMatchObject({ sortBy: "ca", sortDir: "asc" });
    act(() => held[2].resolve());
    await waitFor(() =>
      expect(
        within(table).getByRole("columnheader", { name: "CA" }),
      ).toHaveAttribute("aria-sort", "ascending"),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the canonical My Staff overview virtualized", async () => {
    await resolveLoadDataIpcMock();
    setStaffOverride(
      Array.from({ length: 101 }, (_, index) =>
        fixtureStaff({
          uid: index + 1,
          name: `Staff member ${String(index + 1).padStart(3, "0")}`,
        }),
      ),
    );
    renderStaffRoute("/staff?view=my-staff");

    const table = await screen.findByRole("table", {
      name: "Staff overview",
    });
    const scroller = screen.getByTestId("my-staff-results-scroller");
    expect(scroller).toHaveClass("h-full", "min-h-0", "overflow-auto");
    const virtualRows = within(table)
      .getAllByRole("row")
      .filter((row) => row.hasAttribute("data-index"));
    expect(virtualRows.length).toBeGreaterThan(0);
    expect(virtualRows.length).toBeLessThan(101);
  });

  it("retains managed-club Staff sort state under My Staff", async () => {
    await resolveLoadDataIpcMock();
    const user = userEvent.setup();
    const { router } = renderStaffRoute("/staff?view=my-staff");
    const myStaffTable = await screen.findByRole("table", {
      name: "Staff overview",
    });
    expect(router.state.location.search).toMatchObject({
      view: "my-staff",
    });
    await user.click(within(myStaffTable).getByRole("button", { name: "PA" }));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        view: "my-staff",
        myStaffSort: "pa",
        myStaffDir: "desc",
      });
    });
  });

  it("opens a staff profile from a Search row", async () => {
    await resolveLoadDataIpcMock();
    const user = userEvent.setup();
    const { router } = renderStaffRoute(
      "/staff?sort=name&dir=asc&filters=%5B%5D&combine=and",
    );
    const table = await screen.findByRole("table", {
      name: "Staff search results",
    });
    const row = within(table)
      .getAllByRole("row")
      .find((item) => item.hasAttribute("data-index"));
    expect(row).toBeDefined();
    await user.click(row as HTMLElement);
    expect(
      await screen.findByRole("heading", { name: "Alex Coach" }),
    ).toBeInTheDocument();
    expect(router.history.location.pathname).toBe("/staff/101");
    expect(router.history.location.search).toBe("");
  });

  it("does not load the staff table while opening a profile", async () => {
    await resolveLoadDataIpcMock();
    setStaffListIpcMockMode("error");
    renderStaffRoute("/staff/101");
    expect(
      await screen.findByRole("heading", { name: "Alex Coach" }),
    ).toBeInTheDocument();
  });

  it("opens a staff profile from a managed-club Staff row with Enter", async () => {
    await resolveLoadDataIpcMock();
    const user = userEvent.setup();
    renderStaffRoute("/staff?view=my-staff");
    const table = await screen.findByRole("table", {
      name: "Staff overview",
    });
    const row = within(table)
      .getAllByRole("row")
      .find((item) => item.hasAttribute("data-index"));
    expect(row).toBeDefined();
    (row as HTMLElement).focus();
    await user.keyboard("{Enter}");
    expect(
      await screen.findByRole("heading", { name: "Alex Coach" }),
    ).toBeInTheDocument();
  });

  it("renders missing scores as em dashes instead of zero", async () => {
    await resolveLoadDataIpcMock();
    setStaffOverride([
      {
        ...fixtureStaff(),
        dynamicValues: {},
      },
    ]);
    renderStaffRoute();
    const table = await screen.findByRole("table", {
      name: "Staff search results",
    });
    expect(within(table).getAllByText("—").length).toBeGreaterThan(0);
    expect(
      within(table).queryByRole("img", { name: /role score:/ }),
    ).toBeNull();
  });

  it("uses the shared score ramp for role scores in managed-club Staff", async () => {
    await resolveLoadDataIpcMock();
    const staff = fixtureStaff();
    setStaffOverride([
      {
        ...staff,
        dynamicValues: {
          ...staff.dynamicValues,
          "role.assistant_manager": 20,
          "role.coach_attacking_technical": 50,
          "role.coach_attacking_tactical": 70,
          "role.coach_defending_technical": 90,
        },
      },
    ]);
    renderStaffRoute("/staff?view=my-staff");

    const staffTable = await screen.findByRole("table", {
      name: "Staff overview",
    });
    expect(
      within(staffTable).getByRole("img", {
        name: "Assistant Manager role score: 20, Weak",
      }),
    ).toHaveClass("text-score-1");
    expect(
      within(staffTable).getByRole("img", {
        name: "Coach: Attacking Technical role score: 50, Average",
      }),
    ).toHaveClass("text-score-2");
    expect(
      within(staffTable).getByRole("img", {
        name: "Coach: Attacking Tactical role score: 70, Good",
      }),
    ).toHaveClass("text-score-3");
    expect(
      within(staffTable).getByRole("img", {
        name: "Coach: Defending Technical role score: 90, Excellent",
      }),
    ).toHaveClass("text-score-4");
  });

  it("can remove and re-add a staff role column through the shared picker", async () => {
    await resolveLoadDataIpcMock();
    const user = userEvent.setup();
    renderStaffRoute();
    const table = await screen.findByRole("table", {
      name: "Staff search results",
    });

    fireEvent.contextMenu(
      within(table).getByRole("columnheader", { name: "Scout" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Remove Scout" }));
    expect(
      within(table).queryByRole("columnheader", { name: "Scout" }),
    ).toBeNull();

    const updatedTable = await screen.findByRole("table", {
      name: "Staff search results",
    });
    fireEvent.contextMenu(
      within(updatedTable).getByRole("columnheader", { name: "CA" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Add column" }));
    await user.click(
      screen.getByRole("button", { name: "Column: Choose a metric" }),
    );
    await user.type(
      screen.getByRole("combobox", { name: "Search columns" }),
      "scout",
    );
    await user.click(screen.getByRole("option", { name: "Scout" }));
    const finalTable = await screen.findByRole("table", {
      name: "Staff search results",
    });
    expect(
      within(finalTable).getByRole("columnheader", { name: "Scout" }),
    ).toBeInTheDocument();
  });

  it("does not claim role scores are unavailable when no role column is requested", async () => {
    await resolveLoadDataIpcMock();
    setStaffOverride([{ ...fixtureStaff(), dynamicValues: {} }]);
    usePlayerTableStore.setState({
      layouts: {
        ...defaultPlayerTableLayouts(),
        "staff-search": { columnIds: ["ca"], widths: {}, identityWidth: 280 },
      },
    });
    renderStaffRoute();
    await screen.findByRole("table", { name: "Staff search results" });
    expect(screen.queryByText(/Staff role scores are unavailable/)).toBeNull();
  });

  it("keeps managed-club Staff layout changes on its stable table ID", async () => {
    await resolveLoadDataIpcMock();
    const user = userEvent.setup();
    const staffSearchColumns = [
      ...usePlayerTableStore.getState().layouts["staff-search"].columnIds,
    ];
    renderStaffRoute("/staff?view=my-staff");
    const myStaffTable = await screen.findByRole("table", {
      name: "Staff overview",
    });
    fireEvent.contextMenu(
      within(myStaffTable).getByRole("columnheader", { name: "Scout" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Remove Scout" }));
    expect(
      within(myStaffTable).queryByRole("columnheader", { name: "Scout" }),
    ).toBeNull();
    expect(
      usePlayerTableStore.getState().layouts["staff-search"].columnIds,
    ).toEqual(staffSearchColumns);
  });

  it("distinguishes an unconfigured managed club from an empty Staff overview", async () => {
    await resolveLoadDataIpcMock();
    setStaffFamilyConfigured(false);
    renderStaffRoute("/staff?view=my-staff");
    expect(
      await screen.findByText("Choose your managed club", { exact: true }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open Managed Club" }),
    ).toHaveAttribute("href", "/my-club#managed-club");
  });

  it("describes an empty managed-club Staff overview as one managed club", async () => {
    await resolveLoadDataIpcMock();
    setStaffOverride([]);
    renderStaffRoute("/staff?view=my-staff");

    expect(
      await screen.findByText("No staff at your managed club"),
    ).toBeInTheDocument();
  });

  it("offers one bulk CA boost on managed-club Staff and no row actions", async () => {
    await resolveLoadDataIpcMock();
    renderStaffRoute("/staff?view=my-staff");

    const myStaffTable = await screen.findByRole("table", {
      name: "Staff overview",
    });
    expect(
      within(myStaffTable).queryByRole("columnheader", { name: "Actions" }),
    ).toBeNull();
    expect(
      within(myStaffTable).queryByRole("button", { name: "Boost CA" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Boost all CA" })).toBeEnabled();
  });

  it("confirms and reports a managed-club bulk CA boost", async () => {
    await resolveLoadDataIpcMock();
    const user = userEvent.setup();
    const { queryClient } = renderStaffRoute("/staff?view=my-staff");
    queryClient.setQueryData(["staff", "probe"], []);
    queryClient.setQueryData(["snapshot", "probe"], []);
    await screen.findByRole("table", {
      name: "Staff overview",
    });
    await user.click(screen.getByRole("button", { name: "Boost all CA" }));
    const dialog = await screen.findByRole("dialog", { name: "Boost all CA?" });
    expect(dialog).toHaveTextContent(
      "every eligible staff member at your club",
    );
    expect(dialog).toHaveTextContent("up to PA. Cannot be undone.");
    await user.click(
      within(dialog).getByRole("button", { name: "Boost all CA" }),
    );
    expect(
      within(dialog).getByRole("button", { name: "Boosting…" }),
    ).toBeDisabled();
    expect(dialog).toHaveTextContent("0 of 2 staff processed.");
    sendPendingMyStaffBoostProgressIpcMock();
    await waitFor(() =>
      expect(dialog).toHaveTextContent("1 of 2 staff processed."),
    );
    expect(getMyStaffBoostIpcMockCalls()).toHaveLength(1);
    expect(getMyStaffBoostIpcMockCalls()[0]).toHaveProperty("onProgress");
    resolvePendingMyStaffBoostIpcMock();

    expect(await screen.findByRole("status")).toHaveTextContent(
      "2 processed: 2 updated, 0 skipped, 0 failed.",
    );
    expect(queryClient.getQueryState(["staff", "probe"])?.isInvalidated).toBe(
      true,
    );
    expect(
      queryClient.getQueryState(["snapshot", "probe"])?.isInvalidated,
    ).toBe(true);
  });

  it("clears bulk recovery after Load Data establishes a new snapshot", async () => {
    await resolveLoadDataIpcMock();
    setMyStaffBoostIpcMockMode("recoveryRequired");
    const user = userEvent.setup();
    const { queryClient } = renderStaffRoute("/staff?view=my-staff");

    await screen.findByRole("table", { name: "Staff overview" });
    await user.click(screen.getByRole("button", { name: "Boost all CA" }));
    await user.click(
      within(
        await screen.findByRole("dialog", { name: "Boost all CA?" }),
      ).getByRole("button", { name: "Boost all CA" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Load Data is required before another boost.",
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Boost all CA" })).toBeDisabled();

    const snapshot = queryClient.getQueryData<SnapshotSummary>(
      currentSnapshotQueryOptions.queryKey,
    );
    if (!snapshot) throw new Error("Expected a current Staff snapshot");
    queryClient.setQueryData<SnapshotSummary>(
      currentSnapshotQueryOptions.queryKey,
      { ...snapshot, id: snapshot.id + 1 },
    );

    await waitFor(() => {
      expect(screen.queryByRole("status")).toBeNull();
      expect(
        screen.getByRole("button", { name: "Boost all CA" }),
      ).toBeEnabled();
    });
  });

  it("keeps a global bulk bridge error in the confirmation", async () => {
    await resolveLoadDataIpcMock();
    setMyStaffBoostIpcMockMode("pending");
    const user = userEvent.setup();
    renderStaffRoute("/staff?view=my-staff");

    await screen.findByRole("table", { name: "Staff overview" });
    await user.click(screen.getByRole("button", { name: "Boost all CA" }));
    const dialog = await screen.findByRole("dialog", { name: "Boost all CA?" });
    await user.click(
      within(dialog).getByRole("button", { name: "Boost all CA" }),
    );
    sendPendingMyStaffBoostProgressIpcMock();
    await waitFor(() =>
      expect(dialog).toHaveTextContent("1 of 2 staff processed."),
    );
    rejectPendingMyStaffBoostIpcMock(new Error("Bridge is unavailable."));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Could not boost Staff. Bridge is unavailable.",
    );
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "1 processed: 1 updated, 0 skipped, 0 failed.",
    );
    expect(dialog).toBeInTheDocument();
  });

  it("keeps Configure staffing needs and Optimize visible with conditional metadata filters", async () => {
    await resolveLoadDataIpcMock();
    const user = userEvent.setup();
    const { router } = renderStaffRoute("/staff");

    expect(
      await screen.findByRole("button", { name: "Configure staffing needs" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Optimize assignments" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Preferred Job" }),
    ).toBeNull();
    await user.click(
      await screen.findByRole("switch", {
        name: "Only unemployed",
        checked: false,
      }),
    );
    await waitFor(() =>
      expect(router.state.location.search.unemployedOnly).toBe(true),
    );
    await waitFor(() =>
      expect(getLastStaffArgs()).toMatchObject({
        shortlistOnly: false,
        unemployedOnly: true,
      }),
    );

    await user.click(
      await screen.findByRole("switch", { name: "Shortlist", checked: false }),
    );
    expect(
      await screen.findByRole("switch", { name: "Shortlist", checked: true }),
    ).toBeChecked();
    expect(router.state.location.search.shortlistOnly).toBeUndefined();
    expect(
      useShortlistFilterStore.getState().choices[
        shortlistFilterKey("staff", {
          saveId: 1,
          contextToken: "save-token-1",
        })
      ],
    ).toBe(true);
    expect(
      await screen.findByRole("combobox", { name: "Preferred Job" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Only unemployed" }),
    ).toBeInTheDocument();
  });

  it("defaults the staff shortlist filter on when the save has a stored staff shortlist", async () => {
    await resolveLoadDataIpcMock();
    setStaffShortlistOverride([fixtureStaff()]);
    renderStaffRoute("/staff");

    expect(
      await screen.findByRole("switch", { name: "Shortlist", checked: true }),
    ).toBeChecked();
    expect(
      await screen.findByRole("table", { name: "Staff Shortlist" }),
    ).toBeInTheDocument();
  });

  it("defaults the staff shortlist filter off when the save has no stored staff shortlist", async () => {
    await resolveLoadDataIpcMock();
    renderStaffRoute("/staff");

    expect(
      await screen.findByRole("switch", { name: "Shortlist", checked: false }),
    ).not.toBeChecked();
    expect(
      await screen.findByRole("table", { name: "Staff search results" }),
    ).toBeInTheDocument();
  });

  it("scopes the staff shortlist default to the save context across save switches", async () => {
    await resolveLoadDataIpcMock();
    setStaffShortlistOverride([fixtureStaff()]);
    const { queryClient } = renderStaffRoute("/staff");

    expect(
      await screen.findByRole("switch", { name: "Shortlist", checked: true }),
    ).toBeChecked();
    expect(
      useShortlistFilterStore.getState().choices[
        shortlistFilterKey("staff", {
          saveId: 1,
          contextToken: "save-token-1",
        })
      ],
    ).toBe(true);

    // A second save without a stored shortlist derives its own off default
    // from its own probe response, not the first save's cached one. The
    // snapshot context lands first; only then is the staff tree refetched,
    // so a probe keyed without the save context would initialize the new
    // save from the previous save's cached presence.
    setStaffShortlistOverride(null);
    await resolveCreateSaveIpcMock({ name: "Save B" });
    await resolveSetActiveSaveIpcMock({ saveId: 2 });
    await resolveLoadDataIpcMock();
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: snapshotKeys.all });
    });
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: staffKeys.all });
    });

    expect(
      await screen.findByRole("switch", { name: "Shortlist", checked: false }),
    ).not.toBeChecked();
    expect(
      useShortlistFilterStore.getState().choices[
        shortlistFilterKey("staff", {
          saveId: 2,
          contextToken: "save-token-2",
        })
      ],
    ).toBe(false);
    expect(
      useShortlistFilterStore.getState().choices[
        shortlistFilterKey("staff", {
          saveId: 1,
          contextToken: "save-token-1",
        })
      ],
    ).toBe(true);
  });

  it("round-trips the staff shortlist toggle and refetches flagged search", async () => {
    await resolveLoadDataIpcMock();
    const user = userEvent.setup();
    const { router } = renderStaffRoute("/staff");

    await user.click(
      await screen.findByRole("switch", { name: "Shortlist", checked: false }),
    );
    expect(
      await screen.findByRole("switch", { name: "Shortlist", checked: true }),
    ).toBeChecked();
    expect(router.state.location.search.shortlistOnly).toBeUndefined();
    await waitFor(() => {
      expect(getLastStaffArgs()).toMatchObject({ shortlistOnly: true });
    });

    await user.click(
      screen.getByRole("switch", { name: "Shortlist", checked: true }),
    );
    expect(
      await screen.findByRole("switch", { name: "Shortlist", checked: false }),
    ).not.toBeChecked();
    expect(router.state.location.search.shortlistOnly).toBeUndefined();
    // Off restores the plain search-results view; the revisit is
    // cache-served inside the query client's 60s stale window, so no new
    // staff query fires and last-args still reads the ON refetch above.
    expect(
      await screen.findByRole("table", { name: "Staff search results" }),
    ).toBeInTheDocument();
    expect(
      useShortlistFilterStore.getState().choices[
        shortlistFilterKey("staff", {
          saveId: 1,
          contextToken: "save-token-1",
        })
      ],
    ).toBe(false);
  });

  it("treats an invalid shortlist toggle value as off", async () => {
    await resolveLoadDataIpcMock();
    renderStaffRoute("/staff?shortlistOnly=maybe");

    expect(
      await screen.findByRole("switch", { name: "Shortlist", checked: false }),
    ).not.toBeChecked();
    expect(
      await screen.findByRole("table", { name: "Staff search results" }),
    ).toBeInTheDocument();
  });

  it("keeps Staff Search usable when Planner context fails", async () => {
    await resolveLoadDataIpcMock();
    setPlannerDepthError("Planner unavailable");
    renderStaffRoute();

    expect(
      await screen.findByRole("table", { name: "Staff search results" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Optimize assignments" }),
    ).toBeDisabled();
  });

  it("adds applied shortlist filter metrics to the visible layout", async () => {
    await resolveLoadDataIpcMock();
    setStaffShortlistOverride([fixtureStaff()]);
    const user = userEvent.setup();
    usePlayerTableStore.setState({
      layouts: {
        ...defaultPlayerTableLayouts(),
        "staff-search": { columnIds: ["age"], widths: {}, identityWidth: 280 },
        "staff-shortlist": {
          columnIds: ["age"],
          widths: {},
          identityWidth: 280,
        },
      },
    });
    const filters = encodeURIComponent(
      JSON.stringify([{ id: "ca", field: "ca", op: "gt", value: 0 }]),
    );
    renderStaffRoute(`/staff?shortlistOnly=true&filters=${filters}`);

    await screen.findByRole("table", { name: "Staff Shortlist" });
    await user.click(screen.getByRole("button", { name: "Edit filters" }));
    await user.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() => {
      expect(
        usePlayerTableStore.getState().layouts["staff-shortlist"].columnIds,
      ).toContain("ca");
    });
    expect(
      usePlayerTableStore.getState().layouts["staff-search"].columnIds,
    ).toEqual(["age"]);
  });

  it("offers grouped Columns including Recruitment on the All-jobs shortlist path", async () => {
    const user = userEvent.setup();
    await resolveLoadDataIpcMock();
    setStaffShortlistOverride([fixtureStaff()]);
    usePlayerTableStore.setState({
      layouts: {
        ...defaultPlayerTableLayouts(),
        "staff-shortlist": {
          columnIds: ["age", "ca"],
          widths: {},
          identityWidth: 280,
        },
      },
    });
    renderStaffRoute("/staff?shortlistOnly=true");

    const table = await screen.findByRole("table", {
      name: "Staff Shortlist",
    });
    const headers = within(table).getAllByRole("columnheader");
    expect(headers[0]).toHaveTextContent("Staff");
    expect(headers[0].className).toContain("sticky");

    await user.click(screen.getByRole("button", { name: "Columns" }));
    const dialog = screen.getByRole("dialog", { name: "Columns" });
    expect(within(dialog).getByText("Recruitment")).toBeInTheDocument();
    expect(within(dialog).queryByRole("checkbox", { name: "Name" })).toBeNull();
    const toggle = within(dialog).getByRole("checkbox", {
      name: "Preferred Job",
    });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    expect(
      usePlayerTableStore.getState().layouts["staff-shortlist"].columnIds,
    ).toContain("preferred_job");
    await user.keyboard("{Escape}");
  });

  it("offers no Columns toggles on a fixed shortlist presentation while keeping sticky identity", async () => {
    await resolveLoadDataIpcMock();
    setStaffShortlistOverride([
      fixtureStaff({
        shortlist: {
          preferredJob: "Manager",
          coachingQualifications: "National C",
        },
      }),
    ]);
    renderStaffRoute("/staff?shortlistOnly=true&preferredJob=Manager");

    const table = await screen.findByRole("table", {
      name: "Staff Shortlist",
    });
    const headers = within(table).getAllByRole("columnheader");
    expect(headers[0]).toHaveTextContent("Staff");
    expect(headers[0].className).toContain("sticky");
    expect(screen.queryByRole("button", { name: "Columns" })).toBeNull();
  });

  it("says how to shortlist staff when filtering on with no list", async () => {
    const user = userEvent.setup();
    await resolveLoadDataIpcMock();
    setStaffAssignmentOptimizationIpcMock(
      fixtureStaffAssignmentOptimization({ state: "no_shortlist" }),
    );
    renderStaffRoute("/staff?shortlistOnly=true");

    expect(
      (await screen.findByText("No staff shortlisted")).parentElement,
    ).toHaveTextContent(
      "Shortlist staff in FM, save the game, then use Load Data.",
    );
    expect(screen.queryByRole("button", { name: "Upload CSV" })).toBeNull();
    expect(
      await screen.findByRole("switch", { name: "Shortlist", checked: true }),
    ).toBeChecked();

    const optimize = screen.getByRole("button", {
      name: "Optimize assignments",
    });
    await user.click(optimize);
    await waitFor(() =>
      expect(optimize).toHaveAccessibleDescription(
        "Shortlist staff in FM, save the game, then use Load Data.",
      ),
    );
  });

  it("shows shortlist-filter guidance when the preferred job excludes every row and escapes via the switch", async () => {
    const user = userEvent.setup();
    await resolveLoadDataIpcMock();
    setStaffShortlistOverride([
      fixtureStaff({
        shortlist: {
          preferredJob: "Coach",
          coachingQualifications: "Continental A",
        },
      }),
    ]);
    const { router } = renderStaffRoute(
      "/staff?shortlistOnly=true&preferredJob=Manager",
    );

    expect(
      await screen.findByText("No shortlist staff match these filters"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Clear filters to see more staff."),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("switch", { name: "Shortlist", checked: true }),
    ).toBeChecked();

    await user.click(
      screen.getByRole("switch", { name: "Shortlist", checked: true }),
    );
    await waitFor(() => {
      expect(router.state.location.search.shortlistOnly).toBeUndefined();
    });
    expect(
      await screen.findByRole("table", { name: "Staff search results" }),
    ).toBeInTheDocument();
  });

  it("describes a core-filtered empty shortlist as a filter mismatch", async () => {
    await resolveLoadDataIpcMock();
    setStaffShortlistOverride([fixtureStaff()]);
    const filters = encodeURIComponent(
      JSON.stringify([{ id: "ca", field: "ca", op: "gt", value: 200 }]),
    );
    renderStaffRoute(`/staff?shortlistOnly=true&filters=${filters}`);

    expect(
      await screen.findByText("No shortlist staff match these filters"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Clear filters to see more staff."),
    ).toBeInTheDocument();
  });

  it("keeps the committed no-matches empty state while a cleared filter loads", async () => {
    await resolveLoadDataIpcMock();
    const user = userEvent.setup();
    const filters = encodeURIComponent(
      JSON.stringify([{ id: "ca", field: "ca", op: "gt", value: 200 }]),
    );
    renderStaffRoute(`/staff?filters=${filters}`);
    expect(
      await screen.findByText("No staff match these filters"),
    ).toBeInTheDocument();
    const held = holdNamedStaffSearchRequests();

    await user.click(screen.getByRole("button", { name: "Remove CA filter" }));

    await waitFor(() => expect(held).toHaveLength(1));
    expect(screen.getByRole("status")).toHaveTextContent("Filtering…");
    expect(
      screen.getByText("No staff match these filters"),
    ).toBeInTheDocument();
    expect(screen.queryByText("No staff in snapshot")).toBeNull();

    act(() => held[0].resolve());
    expect(
      await screen.findByRole("table", { name: "Staff search results" }),
    ).toBeInTheDocument();
  });

  it("opens a staff profile from a shortlisted row", async () => {
    await resolveLoadDataIpcMock();
    const user = userEvent.setup();
    setStaffShortlistOverride([fixtureStaff()]);
    const { router } = renderStaffRoute("/staff?shortlistOnly=true");

    const table = await screen.findByRole("table", {
      name: "Staff Shortlist",
    });
    const row = within(table)
      .getAllByRole("row")
      .find((item) => item.hasAttribute("data-index"));
    expect(row).toBeDefined();
    await user.click(row as HTMLElement);
    expect(
      await screen.findByRole("heading", { name: "Alex Coach" }),
    ).toBeInTheDocument();
    expect(router.history.location.pathname).toBe("/staff/101");
  });

  it("recovers a vacancy through the route-owned shortlist filter", async () => {
    setStaffShortlistOverride([fixtureStaff()]);
    const user = userEvent.setup();
    await resolveLoadDataIpcMock();
    const { router } = renderStaffRoute("/staff");

    // Present save defaults the filter on; switch it off before exercising
    // Review shortlist so the recovery visibly re-enables it.
    await user.click(
      await screen.findByRole("switch", { name: "Shortlist", checked: true }),
    );
    await screen.findByRole("switch", { name: "Shortlist", checked: false });

    await user.click(
      await screen.findByRole("button", { name: "Optimize assignments" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Review shortlist" }),
    );

    expect(
      await screen.findByRole("switch", { name: "Shortlist", checked: true }),
    ).toBeChecked();
    expect(router.state.location.search.shortlistOnly).toBeUndefined();
    expect(getLastStaffAssignmentOptimizerIpcArgs()).toEqual({
      expectedSaveContextToken: "save-token-1",
      expectedSnapshotContextToken: "snapshot-token-1",
    });
  });

  it("optimizes without shortlist presentation filters", async () => {
    setStaffShortlistOverride([fixtureStaff()]);
    const user = userEvent.setup();
    await resolveLoadDataIpcMock();
    renderStaffRoute(
      "/staff?shortlistOnly=true&preferredJob=Coach&unemployedOnly=true",
    );

    await user.click(
      await screen.findByRole("button", { name: "Optimize assignments" }),
    );

    await waitFor(() =>
      expect(getLastStaffAssignmentOptimizerIpcArgs()).toEqual({
        expectedSaveContextToken: "save-token-1",
        expectedSnapshotContextToken: "snapshot-token-1",
      }),
    );
  });

  it("uses the route context for complete slot saves and token replacement", async () => {
    setStaffShortlistOverride([fixtureStaff()]);
    const user = userEvent.setup();
    await resolveLoadDataIpcMock();
    const targets = fixtureStaffAssignmentTargets();
    targets.teams[1] = { ...targets.teams[1], displayName: "B Squad" };
    setStaffAssignmentTargetsIpcMock(targets);
    const { queryClient } = renderStaffRoute("/staff?shortlistOnly=true");

    await user.click(
      await screen.findByRole("button", { name: "Configure staffing needs" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Configure staffing needs",
    });
    expect(within(dialog).getByText("B Squad")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(getLastStaffAssignmentTargetsIpcArgs()).toEqual(
        expect.objectContaining({ expectedSaveContextToken: "save-token-1" }),
      ),
    );
    expect(
      (
        getLastStaffAssignmentTargetsIpcArgs() as
          | { targets?: unknown[] }
          | undefined
      )?.targets,
    ).toHaveLength(28);

    await user.click(
      await screen.findByRole("button", { name: "Configure staffing needs" }),
    );
    const reopened = await screen.findByRole("dialog");
    const assistantManager = within(reopened).getByRole("spinbutton", {
      name: "Senior Assistant Manager",
    });
    await user.clear(assistantManager);
    await user.type(assistantManager, "12");
    const snapshot = queryClient.getQueryData<SnapshotSummary>(
      snapshotKeys.current(),
    );
    if (!snapshot) {
      throw new Error("Expected a current snapshot");
    }
    queryClient.setQueryData<SnapshotSummary | null>(
      snapshotKeys.current(),
      () => ({ ...snapshot, contextToken: "snapshot-token-replacement" }),
    );

    // The route reloads for the new snapshot, and React hides a suspended
    // route's dialog before the dialog closes, so the focus coming back is
    // what says it has closed.
    const configureClubStaff = await screen.findByRole("button", {
      name: "Configure staffing needs",
    });
    await waitFor(() => expect(configureClubStaff).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(configureClubStaff);
    expect(
      screen.getByRole("spinbutton", { name: "Senior Assistant Manager" }),
    ).toHaveValue(1);
  });

  it("shows club-wide jobs and only the enabled teams through Configure staffing needs without Senior", async () => {
    const user = userEvent.setup();
    await resolveLoadDataIpcMock();
    const targets = fixtureStaffAssignmentTargets();
    targets.teams = targets.teams.filter(({ team }) => team !== "senior");
    targets.targets = targets.targets.filter(({ scope }) => scope !== "senior");
    setStaffAssignmentTargetsIpcMock(targets);
    renderStaffRoute("/staff?shortlistOnly=true");

    await user.click(
      await screen.findByRole("button", { name: "Configure staffing needs" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Configure staffing needs",
    });
    const teamJobs = within(dialog).getByRole("table", { name: "Team jobs" });
    const clubJobs = within(dialog).getByRole("table", {
      name: "Club-wide jobs",
    });

    expect(
      within(teamJobs).queryByRole("columnheader", { name: "Senior" }),
    ).toBeNull();
    expect(
      within(clubJobs).getByRole("rowheader", { name: "Recruitment" }),
    ).toBeInTheDocument();
  });

  it("suppresses recommendations during a pending Planner team save and recovers after resolve", async () => {
    setStaffShortlistOverride([fixtureStaff()]);
    const user = userEvent.setup();
    await resolveLoadDataIpcMock();
    setPlannerTeamRemovalImpacts([]);
    setPlannerTeamSavePending(true);
    const { queryClient, router } = renderStaffRoute(
      "/staff?shortlistOnly=true",
    );

    await user.click(
      await screen.findByRole("button", { name: "Optimize assignments" }),
    );
    expect(
      await screen.findByRole("table", {
        name: "Staff assignment recommendations and vacancies",
      }),
    ).toBeInTheDocument();

    router.history.push("/my-club?view=planner");
    await user.click(
      await screen.findByRole("button", { name: "Manage teams" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Manage squad teams",
    });
    const seniorDisplayName = within(dialog).getByRole("textbox", {
      name: "Senior display name",
    });
    await user.clear(seniorDisplayName);
    await user.type(seniorDisplayName, "First Team");
    await user.click(
      within(dialog).getByRole("button", { name: "Save teams" }),
    );
    await waitFor(() =>
      expect(
        queryClient.isMutating({
          mutationKey: playerResultContextMutationKey,
        }),
      ).toBeGreaterThan(0),
    );

    router.history.push("/staff?shortlistOnly=true");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Optimize assignments" }),
      ).toBeDisabled(),
    );
    expect(
      screen.queryByRole("table", {
        name: "Staff assignment recommendations and vacancies",
      }),
    ).not.toBeInTheDocument();

    resolvePendingPlannerTeamSaveIpcMock();
    router.history.push("/my-club?view=planner");
    expect(
      await screen.findByRole("columnheader", { name: "First Team" }),
    ).toBeInTheDocument();
    router.history.push("/staff?shortlistOnly=true");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Optimize assignments" }),
      ).not.toBeDisabled(),
    );
    expect(
      screen.queryByRole("table", {
        name: "Staff assignment recommendations and vacancies",
      }),
    ).not.toBeInTheDocument();
  });

  it("keeps recommendations while a background refetch rereads an unchanged save", async () => {
    setStaffShortlistOverride([fixtureStaff()]);
    const user = userEvent.setup();
    await resolveLoadDataIpcMock();
    const { queryClient } = renderStaffRoute("/staff?shortlistOnly=true");

    await user.click(
      await screen.findByRole("button", { name: "Optimize assignments" }),
    );
    expect(
      await screen.findByRole("table", {
        name: "Staff assignment recommendations and vacancies",
      }),
    ).toBeInTheDocument();

    // A route preload refetches stale context data without invalidating it.
    const heldSaves = holdIpcCommand("list_saves");
    void queryClient.refetchQueries({ queryKey: snapshotKeys.saves() });
    await waitFor(() => expect(heldSaves).toHaveLength(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(
      screen.getByRole("button", { name: "Optimize assignments" }),
    ).toBeEnabled();

    heldSaves[0]?.();
    await waitFor(() =>
      expect(queryClient.isFetching({ queryKey: snapshotKeys.saves() })).toBe(
        0,
      ),
    );
    expect(
      screen.getByRole("table", {
        name: "Staff assignment recommendations and vacancies",
      }),
    ).toBeInTheDocument();
  });

  it("drops recommendations while an invalidated save refetches", async () => {
    setStaffShortlistOverride([fixtureStaff()]);
    const user = userEvent.setup();
    await resolveLoadDataIpcMock();
    const { queryClient } = renderStaffRoute("/staff?shortlistOnly=true");

    await user.click(
      await screen.findByRole("button", { name: "Optimize assignments" }),
    );
    expect(
      await screen.findByRole("table", {
        name: "Staff assignment recommendations and vacancies",
      }),
    ).toBeInTheDocument();

    const heldSaves = holdIpcCommand("list_saves");
    void queryClient.invalidateQueries({ queryKey: snapshotKeys.saves() });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Optimize assignments" }),
      ).toBeDisabled(),
    );
    expect(
      screen.queryByRole("table", {
        name: "Staff assignment recommendations and vacancies",
      }),
    ).not.toBeInTheDocument();

    heldSaves[0]?.();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Optimize assignments" }),
      ).toBeEnabled(),
    );
    expect(
      screen.queryByRole("table", {
        name: "Staff assignment recommendations and vacancies",
      }),
    ).not.toBeInTheDocument();
  });

  it("formats Staff wage and labels the internal job value explicitly", async () => {
    await resolveLoadDataIpcMock();
    usePlayerTableStore.setState({
      layouts: {
        ...defaultPlayerTableLayouts(),
        "staff-search": {
          columnIds: ["wage", "job_id"],
          widths: {},
          identityWidth: 280,
        },
      },
    });
    renderStaffRoute();

    const table = await screen.findByRole("table", {
      name: "Staff search results",
    });
    expect(
      within(table).getByRole("columnheader", { name: "Job ID" }),
    ).toBeInTheDocument();
    expect(within(table).getAllByText("£15k")).toHaveLength(2);
  });

  it("carries a legacy generic sort into the shortlist sort and result order", async () => {
    await resolveLoadDataIpcMock();
    setStaffShortlistOverride([fixtureStaff()]);
    const { router } = renderStaffRoute(
      "/staff?view=shortlist&sort=name&dir=asc",
    );

    // Legacy links replace-normalize to Staff Search with filtering on while
    // the generic legacy sort becomes the shortlist sort.
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        view: "search",
        shortlistOnly: true,
        shortlistSort: "name",
        shortlistDir: "asc",
      });
    });
    expect(router.state.location.href).not.toContain("view=shortlist");
    await screen.findByRole("table", { name: "Staff Shortlist" });
    await waitFor(() => {
      expect(getLastStaffArgs()).toMatchObject({
        shortlistOnly: true,
        sortBy: "name",
        sortDir: "asc",
      });
    });
  });

  it("keeps explicit shortlist sort keys ahead of a legacy generic sort", async () => {
    await resolveLoadDataIpcMock();
    setStaffShortlistOverride([fixtureStaff()]);
    const { router } = renderStaffRoute(
      "/staff?view=shortlist&sort=ca&dir=desc&shortlistSort=name&shortlistDir=asc",
    );

    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        view: "search",
        shortlistOnly: true,
        shortlistSort: "name",
        shortlistDir: "asc",
      });
    });
    await screen.findByRole("table", { name: "Staff Shortlist" });
    await waitFor(() => {
      expect(getLastStaffArgs()).toMatchObject({
        shortlistOnly: true,
        sortBy: "name",
        sortDir: "asc",
      });
    });
  });

  it("renders required sticky staff identity without duplicate columns", async () => {
    const user = userEvent.setup();
    await resolveLoadDataIpcMock();
    setStaffOverride([
      {
        ...fixtureStaff(),
        uid: 201,
        name: "Identity Coach",
        club: "Test FC",
        division: "Premier Division",
      },
      {
        ...fixtureStaff(),
        uid: 202,
        name: "No context",
        club: null,
        division: null,
      },
    ]);
    const { router } = renderStaffRoute();

    const table = await screen.findByRole("table", {
      name: "Staff search results",
    });
    expect(
      within(table).queryByRole("columnheader", { name: "Club" }),
    ).toBeNull();
    expect(
      within(table).queryByRole("columnheader", { name: "Division" }),
    ).toBeNull();
    const headers = within(table).getAllByRole("columnheader");
    expect(headers[0]).toHaveTextContent("Staff");
    expect(headers[0]).toHaveAttribute("rowspan", "2");
    expect(headers[0].className).toContain("sticky");
    expect(headers[0].className).toContain("left-0");
    expect(table.querySelector("img")).toBeNull();

    const row = within(table).getByText("Identity Coach").closest("tr");
    const noContextRow = within(table).getByText("No context").closest("tr");
    if (!row || !noContextRow) {
      throw new Error("Expected staff identity rows.");
    }
    expect(row).toHaveStyle({ height: "40px" });
    const cells = within(row).getAllByRole("cell");
    expect(cells[0].className).toContain("sticky");
    expect(cells[0]).toHaveTextContent("Test FC · Premier Division");
    const noContextCell = within(noContextRow).getAllByRole("cell")[0];
    expect(noContextCell).toHaveTextContent("No context");
    expect(noContextCell).not.toHaveTextContent(" · ");

    await user.click(within(row).getByText("Test FC · Premier Division"));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/staff/201");
    });
  });

  it("renders sticky staff identity first in the managed-club overview", async () => {
    await resolveLoadDataIpcMock();
    setStaffOverride([fixtureStaff()]);
    renderStaffRoute("/staff?view=my-staff");

    const table = await screen.findByRole("table", {
      name: "Staff overview",
    });
    const headers = within(table).getAllByRole("columnheader");
    expect(headers[0]).toHaveTextContent("Staff");
    expect(headers[0].className).toContain("sticky");
    expect(table.querySelector("img")).toBeNull();
    const row = within(table).getByText("Alex Coach").closest("tr");
    if (!row) {
      throw new Error("Expected a managed-club staff identity row.");
    }
    expect(within(row).getAllByRole("cell")[0].className).toContain("sticky");
  });

  it("renders sticky staff identity first on the All-jobs shortlist path", async () => {
    await resolveLoadDataIpcMock();
    setStaffShortlistOverride([fixtureStaff()]);
    renderStaffRoute("/staff?shortlistOnly=true");

    const table = await screen.findByRole("table", {
      name: "Staff Shortlist",
    });
    const headers = within(table).getAllByRole("columnheader");
    expect(headers[0]).toHaveTextContent("Staff");
    expect(headers[0].className).toContain("sticky");
    expect(table.querySelector("img")).toBeNull();
    expect(
      within(table).getByRole("columnheader", { name: "Preferred Job" }),
    ).toBeInTheDocument();
    expect(within(table).getByText("Alex Coach")).toBeInTheDocument();
  });

  it("renders sticky staff identity first on a fixed shortlist presentation", async () => {
    await resolveLoadDataIpcMock();
    setStaffShortlistOverride([
      fixtureStaff({
        shortlist: {
          preferredJob: "Coach",
          coachingQualifications: "Continental A",
        },
      }),
    ]);
    renderStaffRoute("/staff?shortlistOnly=true&preferredJob=Coach");

    const table = await screen.findByRole("table", {
      name: "Staff Shortlist",
    });
    const headers = within(table).getAllByRole("columnheader");
    expect(headers[0]).toHaveTextContent("Staff");
    expect(headers[0]).toHaveAttribute("rowspan", "2");
    expect(headers[0].className).toContain("sticky");
    expect(table.querySelector("img")).toBeNull();
    expect(
      within(table).queryByRole("columnheader", { name: "Name" }),
    ).toBeNull();
    const row = within(table).getByText("Alex Coach").closest("tr");
    if (!row) {
      throw new Error("Expected a fixed-presentation identity row.");
    }
    expect(within(row).getAllByRole("cell")[0].className).toContain("sticky");
    fireEvent.contextMenu(headers[1]);
    expect(screen.queryByRole("menuitem", { name: "Add column" })).toBeNull();
  });

  it("keeps Staff rows inactive while a sort, filter, or column change loads", async () => {
    const user = userEvent.setup();
    await resolveLoadDataIpcMock();
    setStaffOverride([fixtureStaff()]);
    const { router } = renderStaffRoute(
      `/staff?filters=${encodeURIComponent(
        JSON.stringify([{ field: "ca", op: "gt", value: 100 }]),
      )}`,
    );
    const getTable = () =>
      screen.getByRole("table", { name: "Staff search results" });
    await screen.findByRole("table", { name: "Staff search results" });
    const held = holdNamedStaffSearchRequests();
    const staffRow = () => {
      const row = within(getTable())
        .getAllByRole("row")
        .find((candidate) => candidate.hasAttribute("data-index"));
      if (!row) {
        throw new Error("expected a retained Staff row");
      }
      return row;
    };
    const expectRetainedWhile = (status: string) => {
      expect(screen.getByRole("status")).toHaveTextContent(status);
      expect(within(staffRow()).getByText("Alex Coach")).toBeInTheDocument();
      expect(staffRow()).not.toHaveAttribute("tabindex");
      fireEvent.click(staffRow());
      expect(router.state.location.pathname).toBe("/staff");
    };

    await user.click(within(getTable()).getByRole("button", { name: "CA" }));
    await waitFor(() => expect(held).toHaveLength(1));
    expectRetainedWhile("Sorting…");
    act(() => held[0].resolve());
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());

    await user.click(
      within(
        screen.getByRole("toolbar", { name: "Staff results toolbar" }),
      ).getByRole("button", { name: /Remove CA filter/i }),
    );
    await waitFor(() => expect(held).toHaveLength(2));
    expectRetainedWhile("Filtering…");
    act(() => held[1].resolve());
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Columns" }));
    await user.click(
      within(screen.getByRole("dialog", { name: "Columns" })).getByRole(
        "checkbox",
        { name: "Authority" },
      ),
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(held).toHaveLength(3));
    expectRetainedWhile("Loading columns…");
    act(() => held[2].resolve());
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(within(staffRow()).getByText("15")).toBeInTheDocument();
  });

  it("clears Staff rows while the Shortlist switch loads its table", async () => {
    const user = userEvent.setup();
    await resolveLoadDataIpcMock();
    renderStaffRoute("/staff");
    await screen.findByRole("table", { name: "Staff search results" });
    const held = holdNamedStaffSearchRequests();

    await user.click(
      screen.getByRole("switch", { name: "Shortlist", checked: false }),
    );

    await waitFor(() => expect(held).toHaveLength(1));
    expect(
      screen.queryByRole("table", { name: "Staff search results" }),
    ).toBeNull();
    expect(screen.queryByText("Alex Coach")).toBeNull();
    expect(screen.getByText("Loading staff results…")).toBeInTheDocument();
    act(() => held[0].resolve());
    expect(await screen.findByText("No staff shortlisted")).toBeInTheDocument();
  });

  describe("navigation", () => {
    it("requests the Staff Search first page once, with the table's columns", async () => {
      await resolveLoadDataIpcMock();
      const calls = recordIpcCalls("search_staff");
      renderStaffRoute("/staff");
      await screen.findByRole("table", { name: "Staff search results" });

      const firstPages = calls.filter(
        (args) => args.offset === 0 && args.limit !== 1,
      );
      expect(firstPages.length).toBeGreaterThan(0);
      const requestedFields = firstPages.map((args) => args.requestedFields);
      expect(requestedFields[0]).toContain("role.coach_goalkeeping");
      expect(
        new Set(requestedFields.map((fields) => JSON.stringify(fields))),
      ).toHaveLength(1);
    });

    it("requests the My Staff first page once, with the table's columns", async () => {
      await resolveLoadDataIpcMock();
      const calls = recordIpcCalls("list_my_staff");
      renderStaffRoute("/staff?view=my-staff");
      await screen.findByRole("table", { name: "Staff overview" });

      const requestedFields = calls
        .filter((args) => args.offset === 0)
        .map((args) => JSON.stringify(args.requestedFields));
      expect(requestedFields.length).toBeGreaterThan(0);
      expect(requestedFields[0]).not.toBe("[]");
      expect(new Set(requestedFields)).toHaveLength(1);
    });

    it("paints Staff Search with a table skeleton while its first page loads", async () => {
      await resolveLoadDataIpcMock();
      const texts = observeTexts();
      const held = holdMatchingIpcCalls(
        "search_staff",
        (args) => args.limit !== 1,
      );
      renderStaffRoute("/staff");

      expect(
        await screen.findByRole("switch", {
          name: "Shortlist",
          checked: false,
        }),
      ).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent(
        "Loading staff results…",
      );
      for (const release of held) act(release);
      expect(
        await screen.findByRole("table", { name: "Staff search results" }),
      ).toBeInTheDocument();
      texts.stop();
      expect(texts.sawText("Loading staff search…")).toBe(false);
      expect(texts.sawText("Loading staffing needs…")).toBe(false);
    });

    it("paints My Staff with a table skeleton while its first page loads", async () => {
      await resolveLoadDataIpcMock();
      const held = holdMatchingIpcCalls("list_my_staff", () => true);
      renderStaffRoute("/staff?view=my-staff");

      expect(
        await screen.findByRole("heading", { level: 1, name: "My Staff" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent(
        "Loading staff results…",
      );
      for (const release of held) act(release);
      expect(
        await screen.findByRole("table", { name: "Staff overview" }),
      ).toBeInTheDocument();
    });

    it("does not read the managed-club options for Staff Search", async () => {
      await resolveLoadDataIpcMock();
      const calls = recordIpcCalls("list_managed_club_options");
      renderStaffRoute("/staff");
      await screen.findByRole("table", { name: "Staff search results" });
      expect(calls).toEqual([]);
    });
  });

  describe("staff table toolbar", () => {
    it("associates summary, chips, edit, columns, and dataset toggles in one table toolbar", async () => {
      await resolveLoadDataIpcMock();
      renderStaffRoute();

      await screen.findByRole("table", { name: "Staff search results" });
      const toolbar = screen.getByRole("toolbar", {
        name: "Staff results toolbar",
      });
      expect(
        within(toolbar).getByText(/staff · sorted by/),
      ).toBeInTheDocument();
      expect(
        within(toolbar).getByRole("button", { name: "Edit filters" }),
      ).toBeInTheDocument();
      expect(
        within(toolbar).getByRole("button", { name: "Columns" }),
      ).toBeInTheDocument();
      expect(
        within(toolbar).getByRole("switch", {
          name: "Shortlist",
          checked: false,
        }),
      ).toBeInTheDocument();
      const table = screen.getByRole("table", {
        name: "Staff search results",
      });
      expect(
        toolbar.compareDocumentPosition(table) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("keeps page actions outside the generic toolbar without a redundant title", async () => {
      await resolveLoadDataIpcMock();
      renderStaffRoute();

      await screen.findByRole("table", { name: "Staff search results" });
      const toolbar = screen.getByRole("toolbar", {
        name: "Staff results toolbar",
      });
      const actions = screen.getByTestId("staff-page-actions");
      expect(
        screen.getByRole("heading", { level: 1, name: "Staff Search" }),
      ).toHaveClass("sr-only");
      for (const name of ["Configure staffing needs", "Optimize assignments"]) {
        expect(
          within(actions).getByRole("button", { name }),
        ).toBeInTheDocument();
        expect(within(toolbar).queryByRole("button", { name })).toBeNull();
      }
      expect(
        within(actions).getByRole("button", { name: "Optimize assignments" }),
      ).toHaveClass("bg-primary");
      expect(
        within(actions).getByRole("button", {
          name: "Configure staffing needs",
        }),
      ).toHaveClass("border-outline");
    });

    it("removes chips and clears all through the toolbar", async () => {
      const user = userEvent.setup();
      await resolveLoadDataIpcMock();
      const { router } = renderStaffRoute(
        `/staff?combine=and&filters=${encodeURIComponent(
          JSON.stringify([
            { field: "ca", op: "gt", value: 100 },
            { field: "pa", op: "gt", value: 100 },
          ]),
        )}`,
      );

      await screen.findByRole("table", { name: "Staff search results" });
      const getToolbar = () =>
        screen.getByRole("toolbar", {
          name: "Staff results toolbar",
        });
      expect(
        within(getToolbar()).getAllByRole("button", {
          name: /Remove .* filter/i,
        }),
      ).toHaveLength(2);
      expect(
        within(getToolbar()).getByRole("button", { name: "Clear all" }),
      ).toBeInTheDocument();

      await user.click(
        within(getToolbar()).getByRole("button", {
          name: /Remove CA filter/i,
        }),
      );
      await waitFor(() => {
        expect(router.state.location.search.filters).toHaveLength(1);
      });
      await waitFor(() => {
        expect(
          within(getToolbar()).queryByRole("button", {
            name: /Remove CA filter/i,
          }),
        ).toBeNull();
      });

      await user.click(
        within(getToolbar()).getByRole("button", { name: "Clear all" }),
      );
      await waitFor(() => {
        expect(router.state.location.search.filters).toEqual([]);
      });
      await waitFor(() => {
        expect(
          within(getToolbar()).queryByRole("button", {
            name: /Remove .* filter/i,
          }),
        ).toBeNull();
      });
    });

    it("hosts shortlist metadata toggles in the toolbar dataset slot", async () => {
      await resolveLoadDataIpcMock();
      setStaffShortlistOverride([fixtureStaff()]);
      renderStaffRoute("/staff?shortlistOnly=true");

      await screen.findByRole("table", { name: "Staff Shortlist" });
      const toolbar = screen.getByRole("toolbar", {
        name: "Staff results toolbar",
      });
      expect(
        within(toolbar).getByRole("switch", {
          name: "Shortlist",
          checked: true,
        }),
      ).toBeInTheDocument();
      expect(
        within(toolbar).getByRole("combobox", { name: "Preferred Job" }),
      ).toBeInTheDocument();
      expect(
        within(toolbar).getByRole("switch", { name: "Only unemployed" }),
      ).toBeInTheDocument();
      expect(
        within(toolbar).getByRole("button", { name: "Columns" }),
      ).toBeInTheDocument();
    });

    it("keeps the My Staff boost outside the table toolbar", async () => {
      await resolveLoadDataIpcMock();
      renderStaffRoute("/staff?view=my-staff");

      await screen.findByRole("table", { name: "Staff overview" });
      const toolbar = screen.getByRole("toolbar", {
        name: "Staff results toolbar",
      });
      expect(
        within(toolbar).getByText(/staff · sorted by/),
      ).toBeInTheDocument();
      expect(
        within(toolbar).getByRole("button", { name: "Columns" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Boost all CA" }),
      ).toBeInTheDocument();
      expect(
        within(toolbar).queryByRole("button", { name: "Boost all CA" }),
      ).toBeNull();
    });

    it("labels a hidden nationality sort with the full Nationality name on My Staff", async () => {
      await resolveLoadDataIpcMock();
      usePlayerTableStore.setState({
        layouts: {
          ...defaultPlayerTableLayouts(),
          "my-staff": { columnIds: ["ca"], widths: {}, identityWidth: 280 },
        },
      });
      renderStaffRoute(
        "/staff?view=my-staff&myStaffSort=nationality&myStaffDir=asc",
      );

      await screen.findByRole("table", { name: "Staff overview" });
      const toolbar = screen.getByRole("toolbar", {
        name: "Staff results toolbar",
      });
      expect(
        within(toolbar).getByText(/sorted by Nationality/),
      ).toBeInTheDocument();
      expect(toolbar.textContent).not.toMatch("sorted by Nation (");
    });

    it("recovers a failed dynamic-column replacement without false missing values", async () => {
      const user = userEvent.setup();
      await resolveLoadDataIpcMock();
      renderStaffRoute();

      const table = await screen.findByRole("table", {
        name: "Staff search results",
      });
      expect(
        within(table).getByRole("columnheader", { name: "CA" }),
      ).toHaveAttribute("aria-sort", "descending");
      // Baseline truthful-missing markers (the fixture never scores
      // role.manager, which the backend returns as null when requested).
      const baselineMissing = within(table).queryAllByText("—");
      expect(baselineMissing).not.toHaveLength(0);

      // Drop one committed role column so the failed replacement below also
      // covers an unresolved role field with a retained numeric score (72).
      await user.click(screen.getByRole("button", { name: "Columns" }));
      const dropDialog = screen.getByRole("dialog", { name: "Columns" });
      await user.click(
        within(dropDialog).getByRole("checkbox", {
          name: "Coach: Goalkeeping",
        }),
      );
      await user.keyboard("{Escape}");
      await waitFor(() => {
        expect(
          within(table).queryByRole("columnheader", {
            name: "Coach: Goalkeeping",
          }),
        ).toBeNull();
      });

      setStaffSearchIpcMockMode("error");
      await user.click(screen.getByRole("button", { name: "Columns" }));
      const dialog = screen.getByRole("dialog", { name: "Columns" });
      await user.click(
        within(dialog).getByRole("checkbox", { name: "Authority" }),
      );
      await user.click(
        within(dialog).getByRole("checkbox", {
          name: "Coach: Goalkeeping",
        }),
      );
      await user.keyboard("{Escape}");

      expect(
        within(table).getByRole("columnheader", { name: "Authority" }),
      ).toBeInTheDocument();
      expect(
        within(table).getByRole("columnheader", {
          name: "Coach: Goalkeeping",
        }),
      ).toBeInTheDocument();
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Could not load staff columns.");
      expect(
        within(alert).getByRole("button", { name: "Retry" }),
      ).toBeInTheDocument();
      // Committed rows stay mounted with loading placeholders, never new
      // truthful-missing markers for values the failed query never fetched.
      expect(within(table).getAllByText("…")).toHaveLength(4);
      expect(within(table).queryAllByText("—")).toHaveLength(
        baselineMissing.length,
      );
      expect(within(table).getByText("Alex Coach")).toBeInTheDocument();
      // The unresolved role field hides its retained numeric score instead
      // of showing a stale ScoreBadge while the replacement is unresolved.
      expect(
        within(table).queryAllByRole("img", {
          name: "Coach: Goalkeeping role score: 72, Good",
        }),
      ).toHaveLength(0);

      setStaffSearchIpcMockMode("success");
      await user.click(within(alert).getByRole("button", { name: "Retry" }));
      await waitFor(() => {
        expect(screen.queryByRole("alert")).toBeNull();
      });
      expect(within(table).getAllByText("15")).not.toHaveLength(0);
      expect(
        within(table).getAllByRole("img", {
          name: "Coach: Goalkeeping role score: 72, Good",
        }),
      ).toHaveLength(2);
    });
  });
});
