import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Telescope, Undo2, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button/button";
import { Modal } from "@/components/ui/modal/modal";
import { Tooltip } from "@/components/ui/tooltip/tooltip";
import { dashboardKeys } from "@/features/dashboard/api/dashboard-keys";
import {
  type RecruitmentScopeContext,
  recruitmentScopeKeys,
  recruitmentScopeQueryOptions,
  saveRecruitmentScope,
} from "@/features/planner/api/recruitment-scope";
import { searchKeys } from "@/features/search/api/search-keys";
import { RecruitmentFilterEditor } from "@/features/search/components/recruitment-filter-editor";
import type { FilterRuleIpc } from "@/features/search/types/filter-rule";
import { formatRecruitmentFilter } from "@/features/search/utils/recruitment-filters";
import { cn } from "@/utils/cn";

const SCOPE_PERCENTILE_NOTE =
  "Ranked among each slot's position peers on the Dashboard, and as Percentiles vs sets in Search, with 450+ minutes and a rating of 15 or higher there.";

const CHIP_BUTTON =
  "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-highest hover:text-on-surface";

/** The scope's rules as one line, e.g. `Nationality: Sweden, Norway · Age ≤ 28`. */
export function recruitmentScopeSummary(
  filters: readonly FilterRuleIpc[],
): string {
  return filters.map(formatRecruitmentFilter).join(" · ");
}

/**
 * The save's recruitment scope: a chip naming its rules that opens their
 * editor, or an icon button while it has none. With `onOffChange`, as in
 * Search, the chip also turns the scope off for the page and back on, and
 * nothing shows while the save has no scope.
 */
export function RecruitmentScopeControl({
  context,
  off = false,
  onOffChange,
  compact = false,
}: {
  context: RecruitmentScopeContext;
  off?: boolean;
  onOffChange?: (off: boolean) => void;
  /** Keeps the chip narrow, for a row of other controls. */
  compact?: boolean;
}) {
  const queryClient = useQueryClient();
  const scope = useQuery(recruitmentScopeQueryOptions(context));
  const [draft, setDraft] = useState<FilterRuleIpc[] | null>(null);
  const save = useMutation({
    mutationFn: (filters: FilterRuleIpc[]) =>
      saveRecruitmentScope(context, filters),
    onSuccess: async (_, filters) => {
      queryClient.setQueryData(recruitmentScopeKeys.scope(context), filters);
      setDraft(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: dashboardKeys.all }),
        queryClient.invalidateQueries({ queryKey: searchKeys.all }),
      ]);
    },
  });
  const filters = scope.data ?? [];
  const open = () => {
    save.reset();
    setDraft(filters);
  };
  const close = () => {
    if (!save.isPending) {
      setDraft(null);
    }
  };
  const summary = recruitmentScopeSummary(filters);

  let trigger: React.ReactNode;
  if (filters.length === 0) {
    trigger = onOffChange ? null : (
      <Button
        variant="secondary"
        size="icon"
        icon={Telescope}
        aria-label="Recruitment scope"
        disabled={!scope.isSuccess}
        onClick={open}
      />
    );
  } else {
    trigger = (
      <span
        className={cn(
          "inline-flex h-7 min-w-0 max-w-full items-center rounded-full border bg-surface-container-high text-label-md",
          off
            ? "border-dashed border-outline text-on-surface-variant"
            : "border-primary text-on-surface",
        )}
      >
        <Tooltip content={summary} repeatsName>
          <button
            type="button"
            aria-label={`Recruitment scope: ${summary}`}
            className={cn(
              "inline-flex h-full min-w-0 items-center gap-1.5 rounded-l-full pr-1 pl-2.5 hover:bg-surface-container-highest",
              compact ? "max-w-52" : "max-w-80",
            )}
            onClick={open}
          >
            <Telescope
              aria-hidden="true"
              size={14}
              strokeWidth={2}
              className="shrink-0"
            />
            <span className={cn("truncate", off && "line-through")}>
              {summary}
            </span>
          </button>
        </Tooltip>
        {onOffChange ? (
          <button
            type="button"
            aria-label={
              off ? "Apply recruitment scope" : "Turn off recruitment scope"
            }
            aria-pressed={!off}
            className={CHIP_BUTTON}
            onClick={() => onOffChange(!off)}
          >
            {off ? (
              <Undo2 aria-hidden="true" size={14} strokeWidth={2} />
            ) : (
              <X aria-hidden="true" size={14} strokeWidth={2} />
            )}
          </button>
        ) : (
          <span aria-hidden="true" className="w-1.5" />
        )}
      </span>
    );
  }

  return (
    <>
      {trigger}
      <Modal
        open={draft !== null}
        title="Recruitment scope"
        onClose={close}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={save.isPending}
              onClick={close}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={save.isPending}
              loadingLabel="Saving…"
              onClick={() => {
                if (draft !== null) {
                  save.mutate(draft);
                }
              }}
            >
              Save
            </Button>
          </>
        }
      >
        <fieldset disabled={save.isPending} className="m-0 border-0 p-0">
          <legend className="sr-only">Recruitment scope filters</legend>
          <RecruitmentFilterEditor
            filters={draft ?? []}
            onChange={setDraft}
            percentileNote={SCOPE_PERCENTILE_NOTE}
          />
        </fieldset>
        {save.isError ? (
          <p role="alert" className="mt-3 text-body-sm text-error">
            {save.error instanceof Error
              ? save.error.message
              : String(save.error)}
          </p>
        ) : null}
      </Modal>
    </>
  );
}
