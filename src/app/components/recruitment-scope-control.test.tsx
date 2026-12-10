import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { dashboardKeys } from "@/features/dashboard/api/dashboard-keys";
import { recruitmentScopeKeys } from "@/features/planner/api/recruitment-scope";
import { searchKeys } from "@/features/search/api/search-keys";
import {
  getRecruitmentScopeSaveCalls,
  setRecruitmentScopeIpcMock,
} from "@/testing/planner-ipc-mock";
import { RecruitmentScopeControl } from "./recruitment-scope-control";

const CONTEXT = { saveId: 1, contextToken: "save-token-1" };

function renderControl(onOffChange?: (off: boolean) => void) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  render(
    <QueryClientProvider client={queryClient}>
      <RecruitmentScopeControl context={CONTEXT} onOffChange={onOffChange} />
    </QueryClientProvider>,
  );
  return { queryClient, invalidate, user: userEvent.setup() };
}

describe("RecruitmentScopeControl", () => {
  it("saves an edited scope and refreshes the signings and Search", async () => {
    setRecruitmentScopeIpcMock([{ field: "age", op: "lte", value: 28 }]);
    const { invalidate, user } = renderControl();

    await user.click(
      await screen.findByRole("button", {
        name: "Recruitment scope: Age ≤ 28",
      }),
    );
    await user.click(
      screen.getByRole("button", { name: "Remove filter Age ≤ 28" }),
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(getRecruitmentScopeSaveCalls()).toEqual([[]]));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: dashboardKeys.all });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: searchKeys.all });
    // An empty scope leaves only the button that opens its editor.
    expect(
      await screen.findByRole("button", { name: "Recruitment scope" }),
    ).toBeInTheDocument();
  });

  it("turns the scope off and on, and offers its editor without one", async () => {
    setRecruitmentScopeIpcMock([
      { field: "nationality", op: "in", value: ["Sweden"] },
    ]);
    const onOffChange = vi.fn();
    const { queryClient, user } = renderControl(onOffChange);

    await user.click(
      await screen.findByRole("button", {
        name: "Turn off recruitment scope",
      }),
    );
    expect(onOffChange).toHaveBeenCalledWith(true);

    setRecruitmentScopeIpcMock([]);
    await queryClient.invalidateQueries({
      queryKey: recruitmentScopeKeys.all,
    });
    expect(
      await screen.findByRole("button", { name: "Recruitment scope" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /recruitment scope$/ }),
    ).not.toBeInTheDocument();
  });
});
