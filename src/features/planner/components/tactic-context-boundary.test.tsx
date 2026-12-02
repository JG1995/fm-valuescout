import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { invokeCommand } from "@/lib/tauri-client";
import {
  resolvePlannerTacticIpcMock,
  resolvePlannerTacticOptionsIpcMock,
} from "@/testing/planner-ipc-mock";
import { moneyballMetric } from "@/utils/moneyball-metrics";
import { type PlannerContext, plannerKeys } from "../api/planner-keys";
import type { PlannerTactic } from "../types/tactic";
import { PlannerTacticEditor } from "./planner-tactic-editor";
import type { RenderRecruitmentFilters } from "./planner-tactic-inspector";
import {
  TacticContextBoundary,
  type TacticContextBoundaryState,
} from "./tactic-context-boundary";

vi.mock("@/lib/tauri-client", () => ({ invokeCommand: vi.fn() }));

const contextA = { saveId: 1, contextToken: "token-a" };
const contextB = { saveId: 2, contextToken: "token-b" };

function queryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function provider(client: QueryClient, children: ReactNode) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function BoundaryState({ state }: { state: TacticContextBoundaryState }) {
  return (
    <>
      <output>
        {JSON.stringify({
          hasTactic: state.tactic !== undefined,
          hasOptions: state.options !== undefined,
          isPending: state.isPending,
          initialError: state.initialError?.message ?? null,
          isRefetchError: state.isRefetchError,
          refreshError: state.refreshError?.message ?? null,
          readOnly: state.readOnly,
        })}
      </output>
      <button type="button" onClick={state.retryBoth}>
        Retry both
      </button>
    </>
  );
}

describe("TacticContextBoundary", () => {
  it.each(["get_planner_tactic", "get_planner_tactic_options"])(
    "reports an initial error when %s fails without data",
    async (failedCommand) => {
      vi.mocked(invokeCommand).mockImplementation(async (command) => {
        if (command === failedCommand) {
          throw new Error(`${failedCommand} failed`);
        }
        return command === "get_planner_tactic"
          ? resolvePlannerTacticIpcMock()
          : resolvePlannerTacticOptionsIpcMock();
      });

      render(
        provider(
          queryClient(),
          <TacticContextBoundary context={contextA}>
            {(state) => <BoundaryState state={state} />}
          </TacticContextBoundary>,
        ),
      );

      await waitFor(() =>
        expect(screen.getByRole("status")).toHaveTextContent(
          `"initialError":"${failedCommand} failed"`,
        ),
      );
      expect(screen.getByRole("status")).toHaveTextContent(
        '"isRefetchError":false',
      );
      expect(screen.getByRole("status")).toHaveTextContent('"readOnly":false');
      const callsBeforeRetry = vi.mocked(invokeCommand).mock.calls.length;

      await userEvent.click(screen.getByRole("button", { name: "Retry both" }));

      await waitFor(() =>
        expect(vi.mocked(invokeCommand).mock.calls).toHaveLength(
          callsBeforeRetry + 2,
        ),
      );
      expect(
        vi
          .mocked(invokeCommand)
          .mock.calls.slice(-2)
          .map(([command]) => command),
      ).toEqual(["get_planner_tactic", "get_planner_tactic_options"]);
    },
  );

  it("reports refresh failure only while both cached values remain available", async () => {
    const client = queryClient();
    client.setQueryData(
      plannerKeys.tactic(contextA),
      resolvePlannerTacticIpcMock(),
    );
    client.setQueryData(
      plannerKeys.tacticOptions(contextA),
      resolvePlannerTacticOptionsIpcMock(),
    );
    vi.mocked(invokeCommand).mockRejectedValue(new Error("refresh failed"));

    render(
      provider(
        client,
        <TacticContextBoundary context={contextA}>
          {(state) => <BoundaryState state={state} />}
        </TacticContextBoundary>,
      ),
    );

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        '"isRefetchError":true',
      ),
    );
    expect(screen.getByRole("status")).toHaveTextContent('"hasTactic":true');
    expect(screen.getByRole("status")).toHaveTextContent('"hasOptions":true');
    expect(screen.getByRole("status")).toHaveTextContent('"initialError":null');
    expect(screen.getByRole("status")).toHaveTextContent('"readOnly":true');
  });
});

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function contextKey(context: PlannerContext) {
  return `${context.saveId}:${context.contextToken}`;
}

describe("PlannerTacticEditor captured context", () => {
  it("remounts local state and settles a delayed save only into its originating context", async () => {
    const user = userEvent.setup();
    const client = queryClient();
    const tacticA = resolvePlannerTacticIpcMock();
    const tacticB = resolvePlannerTacticIpcMock();
    tacticB.lanes[0].ipWeight = 0.3;
    client.setQueryData(plannerKeys.tactic(contextA), tacticA);
    client.setQueryData(plannerKeys.tactic(contextB), tacticB);
    const persisted = new Map<string, PlannerTactic>([
      [contextKey(contextA), tacticA],
      [contextKey(contextB), tacticB],
    ]);
    const pendingByContext = new Map<string, Deferred<PlannerTactic>>([
      [contextKey(contextA), deferred<PlannerTactic>()],
    ]);
    vi.mocked(invokeCommand).mockImplementation((command, args) => {
      if (command !== "save_planner_tactic") {
        throw new Error(`Unexpected command ${command}`);
      }
      const request = args as PlannerContext & { tactic: PlannerTactic };
      const pending = pendingByContext.get(contextKey(request));
      if (!pending) {
        throw new Error("No test-local response for context");
      }
      return pending.promise.then((saved) => {
        persisted.set(contextKey(request), saved);
        return saved;
      });
    });
    const options = resolvePlannerTacticOptionsIpcMock();
    const editor = (context: PlannerContext, tactic: PlannerTactic) => (
      <PlannerTacticEditor
        key={contextKey(context)}
        context={context}
        activeSaveRefreshError={false}
        renderRecruitmentFilters={() => null}
        isActiveSaveUnavailable={false}
        tactic={tactic}
        options={options}
      />
    );
    const { rerender } = render(provider(client, editor(contextA, tacticA)));

    const weightA = screen.getByRole("slider", {
      name: "IP/OOP score weight",
    });
    weightA.focus();
    await user.keyboard(
      "{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}",
    );
    expect(weightA).toHaveValue("55");
    await user.click(screen.getByRole("button", { name: "Save tactic" }));

    rerender(provider(client, editor(contextB, tacticB)));
    expect(
      screen.getByRole("slider", { name: "IP/OOP score weight" }),
    ).toHaveValue("30");
    expect(screen.queryByText("Tactic saved.")).not.toBeInTheDocument();

    const savedA = resolvePlannerTacticIpcMock();
    savedA.lanes[0].ipWeight = 0.55;
    await act(async () => {
      pendingByContext.get(contextKey(contextA))?.resolve(savedA);
      await pendingByContext.get(contextKey(contextA))?.promise;
    });

    await waitFor(() =>
      expect(
        client.getQueryData<PlannerTactic>(plannerKeys.tactic(contextA))
          ?.lanes[0].ipWeight,
      ).toBe(0.55),
    );
    expect(
      client.getQueryData<PlannerTactic>(plannerKeys.tactic(contextB))?.lanes[0]
        .ipWeight,
    ).toBe(0.3);
    expect(persisted.get(contextKey(contextA))?.lanes[0].ipWeight).toBe(0.55);
    expect(persisted.get(contextKey(contextB))?.lanes[0].ipWeight).toBe(0.3);
    expect(
      screen.getByRole("slider", { name: "IP/OOP score weight" }),
    ).toHaveValue("30");
    expect(screen.queryByText("Tactic saved.")).not.toBeInTheDocument();
  });
});

describe("PlannerTacticEditor slot metrics", () => {
  const addTrigger = () =>
    screen.queryByRole("button", {
      name: "Add Moneyball metric: Choose a metric",
    });
  const removeButtonNames = () =>
    screen
      .getAllByRole("button", { name: /^Remove / })
      .map((button) => button.getAttribute("aria-label"));
  const removeNames = (keys: string[]) =>
    keys.map((key) => `Remove ${moneyballMetric(key).label}`);

  async function searchMetric(
    user: ReturnType<typeof userEvent.setup>,
    key: string,
  ) {
    const trigger = addTrigger();
    if (!trigger) {
      throw new Error("Add Moneyball metric is not available");
    }
    await user.click(trigger);
    await user.type(
      screen.getByRole("combobox", { name: "Search Moneyball metrics" }),
      moneyballMetric(key).label,
    );
  }

  it("adds metrics in order, stops at five, removes in place, and saves them", async () => {
    const user = userEvent.setup();
    const tactic = resolvePlannerTacticIpcMock();
    tactic.lanes[0].customMetricKeys = [];
    const saveRequests: PlannerTactic[] = [];
    vi.mocked(invokeCommand).mockImplementation(async (command, args) => {
      if (command !== "save_planner_tactic") {
        throw new Error(`Unexpected command ${command}`);
      }
      const request = args as PlannerContext & { tactic: PlannerTactic };
      saveRequests.push(request.tactic);
      return request.tactic;
    });
    render(
      provider(
        queryClient(),
        <PlannerTacticEditor
          context={contextA}
          activeSaveRefreshError={false}
          renderRecruitmentFilters={() => null}
          isActiveSaveUnavailable={false}
          tactic={tactic}
          options={resolvePlannerTacticOptionsIpcMock()}
        />,
      ),
    );
    await user.click(screen.getByRole("tab", { name: "Scoring" }));
    expect(screen.getByText("No metrics chosen.")).toBeInTheDocument();
    expect(screen.getByText("0/5")).toBeInTheDocument();

    const keys = ["save_ratio", "goals", "assists", "xg", "xa"];
    for (const [index, key] of keys.entries()) {
      await searchMetric(user, key);
      await user.click(
        screen.getByRole("option", { name: moneyballMetric(key).label }),
      );
      if (index === 0) {
        await searchMetric(user, key);
        expect(
          screen.queryByRole("option", { name: moneyballMetric(key).label }),
        ).toBeNull();
        await user.keyboard("{Escape}");
      }
    }

    expect(removeButtonNames()).toEqual(removeNames(keys));
    expect(screen.getByText("5/5")).toBeInTheDocument();
    expect(addTrigger()).toBeNull();

    await user.click(
      screen.getByRole("button", {
        name: `Remove ${moneyballMetric("goals").label}`,
      }),
    );
    const remaining = ["save_ratio", "assists", "xg", "xa"];
    expect(removeButtonNames()).toEqual(removeNames(remaining));
    expect(addTrigger()).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Save tactic" }));

    await waitFor(() => expect(saveRequests).toHaveLength(1));
    expect(saveRequests[0].lanes.map((lane) => lane.customMetricKeys)).toEqual(
      tactic.lanes.map((lane, index) =>
        index === 0 ? remaining : lane.customMetricKeys,
      ),
    );
  });

  it("disables the metric controls when the tactic is read-only", async () => {
    const user = userEvent.setup();
    const tactic = resolvePlannerTacticIpcMock();
    tactic.lanes[0].customMetricKeys = ["save_ratio"];
    render(
      provider(
        queryClient(),
        <PlannerTacticEditor
          context={contextA}
          activeSaveRefreshError={false}
          renderRecruitmentFilters={() => null}
          isActiveSaveUnavailable={false}
          readOnly
          tactic={tactic}
          options={resolvePlannerTacticOptionsIpcMock()}
        />,
      ),
    );

    await user.click(screen.getByRole("tab", { name: /^Scoring/ }));
    expect(screen.getByRole("button", { name: /^Remove / })).toBeDisabled();
    expect(addTrigger()).toBeDisabled();
  });
});

describe("PlannerTacticEditor recruitment filters", () => {
  const height = { field: "height", op: "gte", value: 183 };
  const renderFilters: RenderRecruitmentFilters = ({ filters, onChange }) => (
    <button type="button" onClick={() => onChange([...filters, height])}>
      Add height filter ({filters.length})
    </button>
  );

  it("edits the selected slot's filters in the Recruitment tab and saves them", async () => {
    const user = userEvent.setup();
    const tactic = resolvePlannerTacticIpcMock();
    const saveRequests: PlannerTactic[] = [];
    vi.mocked(invokeCommand).mockImplementation(async (command, args) => {
      if (command !== "save_planner_tactic") {
        throw new Error(`Unexpected command ${command}`);
      }
      const request = args as PlannerContext & { tactic: PlannerTactic };
      saveRequests.push(request.tactic);
      return request.tactic;
    });
    render(
      provider(
        queryClient(),
        <PlannerTacticEditor
          context={contextA}
          activeSaveRefreshError={false}
          isActiveSaveUnavailable={false}
          tactic={tactic}
          options={resolvePlannerTacticOptionsIpcMock()}
          renderRecruitmentFilters={renderFilters}
          recruitmentLaneId="right_back"
        />,
      ),
    );

    // The requested slot opens on its Recruitment tab.
    expect(screen.getByRole("tab", { name: "Recruitment" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("0/10")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Add height filter (0)" }),
    );
    expect(screen.getByText("1/10")).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /^IP: DR · .*, 1 recruitment filter$/,
      }),
    ).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "Save tactic" }));

    await waitFor(() => expect(saveRequests).toHaveLength(1));
    expect(
      saveRequests[0].lanes.map((lane) => lane.recruitmentFilters),
    ).toEqual(
      tactic.lanes.map((lane) =>
        lane.laneId === "right_back" ? [height] : [],
      ),
    );
  });

  it("disables the filter editor when the tactic is read-only", () => {
    render(
      provider(
        queryClient(),
        <PlannerTacticEditor
          context={contextA}
          activeSaveRefreshError={false}
          isActiveSaveUnavailable={false}
          readOnly
          tactic={resolvePlannerTacticIpcMock()}
          options={resolvePlannerTacticOptionsIpcMock()}
          renderRecruitmentFilters={renderFilters}
          recruitmentLaneId="goalkeeper"
        />,
      ),
    );

    expect(
      screen.getByRole("button", { name: "Add height filter (0)" }),
    ).toBeDisabled();
  });
});

describe("PlannerTacticEditor unsaved changes", () => {
  function renderEditor(hidden = false) {
    const saveRequests: PlannerTactic[] = [];
    vi.mocked(invokeCommand).mockImplementation(async (command, args) => {
      if (command !== "save_planner_tactic") {
        throw new Error(`Unexpected command ${command}`);
      }
      const request = args as PlannerContext & { tactic: PlannerTactic };
      saveRequests.push(request.tactic);
      return request.tactic;
    });
    render(
      provider(
        queryClient(),
        <div hidden={hidden}>
          <PlannerTacticEditor
            context={contextA}
            activeSaveRefreshError={false}
            isActiveSaveUnavailable={false}
            tactic={resolvePlannerTacticIpcMock()}
            options={resolvePlannerTacticOptionsIpcMock()}
            renderRecruitmentFilters={() => null}
          />
        </div>,
      ),
    );
    return saveRequests;
  }

  const pressSave = () =>
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });

  async function editWeight(user: ReturnType<typeof userEvent.setup>) {
    screen
      .getByRole("slider", { name: "IP/OOP score weight", hidden: true })
      .focus();
    await user.keyboard("{ArrowRight}");
  }

  it("enables Save and marks the draft unsaved only while it differs, and saves it with Ctrl+S", async () => {
    const user = userEvent.setup();
    const saveRequests = renderEditor();
    const save = screen.getByRole("button", { name: "Save tactic" });

    expect(save).toBeDisabled();
    expect(save).toHaveAttribute("aria-keyshortcuts", "Control+S");
    expect(save).toHaveAccessibleDescription("Ctrl+S");
    expect(screen.queryByText("Unsaved")).toBeNull();
    // Nothing to save, but the visible editor still takes the keystroke so the
    // WebView does not offer to save the page.
    expect(pressSave()).toBe(false);
    expect(saveRequests).toHaveLength(0);

    await editWeight(user);
    expect(save).toBeEnabled();
    expect(screen.getByText("Unsaved")).toBeInTheDocument();

    expect(pressSave()).toBe(false);
    await waitFor(() => expect(saveRequests).toHaveLength(1));
    expect(saveRequests[0].lanes[0].ipWeight).toBe(0.51);
    await waitFor(() => expect(screen.queryByText("Unsaved")).toBeNull());
    expect(save).toBeDisabled();
  });

  it("leaves Ctrl+S alone while its workspace is hidden", async () => {
    const user = userEvent.setup();
    const saveRequests = renderEditor(true);

    await editWeight(user);
    expect(
      screen.getByRole("button", { name: "Save tactic", hidden: true }),
    ).toBeEnabled();
    expect(pressSave()).toBe(true);
    await act(async () => {});
    expect(saveRequests).toHaveLength(0);
  });
});
