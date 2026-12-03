import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { DatabaseZap, UsersRound } from "lucide-react";
import { Suspense, useCallback, useRef, useState } from "react";
import { dashboardGraphics } from "@/app/components/dashboard-graphics";
import {
  ManagedClubLogo,
  ManagedClubSetup,
} from "@/app/components/managed-club-setup";
import { slotSearchFilters } from "@/app/slot-search-filters";
import { playerResultContextMutationKey } from "@/components/player-table/player-result-context";
import { Button } from "@/components/ui/button/button";
import { EmptyState } from "@/components/ui/empty-state/empty-state";
import { Panel } from "@/components/ui/panel/panel";
import {
  LoadingRegion,
  Skeleton,
  TableSkeleton,
} from "@/components/ui/skeleton/skeleton";
import { academyKeys } from "@/features/academy/api/academy-keys";
import { clubDnaKeys } from "@/features/club-dna/api/club-dna-keys";
import { clubDnaQueryOptions } from "@/features/club-dna/api/club-dna-query-options";
import { ClubDnaDefinition } from "@/features/club-dna/components/club-dna-definition";
import type {
  ClubDnaContext,
  ClubDnaRemoveResult,
  ClubDnaUpsertResult,
} from "@/features/club-dna/types/club-dna";
import { dashboardProspectsQueryOptions } from "@/features/dashboard/api/dashboard-query-options";
import { YouthXiAction } from "@/features/dashboard/components/youth-xi-action";
import type { DashboardContext } from "@/features/dashboard/types/dashboard";
import { GraphicsImage } from "@/features/graphics/components/graphics-image";
import { managedClubKeys } from "@/features/managed-club/api/managed-club-keys";
import { managedClubQueryOptions } from "@/features/managed-club/api/managed-club-query-options";
import type { ManagedClubStatus } from "@/features/managed-club/types/managed-club";
import { plannerDepthQueryOptions } from "@/features/planner/api/planner-depth-query-options";
import { plannerDevelopmentQueryOptions } from "@/features/planner/api/planner-development";
import { plannerKeys } from "@/features/planner/api/planner-keys";
import { plannerLoanCandidatesQueryOptions } from "@/features/planner/api/planner-loan-candidates-query-options";
import { plannerTacticOptionsQueryOptions } from "@/features/planner/api/planner-tactic-options-query-options";
import { plannerTacticQueryOptions } from "@/features/planner/api/planner-tactic-query-options";
import { plannerUnassignedPlayersQueryOptions } from "@/features/planner/api/planner-unassigned-players-query-options";
import { PlannerDepthMatrix } from "@/features/planner/components/planner-depth-matrix";
import { PlannerTacticEditor } from "@/features/planner/components/planner-tactic-editor";
import { TacticContextBoundary } from "@/features/planner/components/tactic-context-boundary";
import type { PlannerTactic } from "@/features/planner/types/tactic";
import { playerKeys } from "@/features/player-profile/api/player-keys";
import { searchKeys } from "@/features/search/api/search-keys";
import { RecruitmentFilterEditor } from "@/features/search/components/recruitment-filter-editor";
import {
  DEFAULT_SEARCH_SORT_FIELD,
  defaultDirForSortField,
  isSearchSortField,
} from "@/features/search/types/search-sort";
import { withRecruitingDefaults } from "@/features/search/utils/recruiting-defaults";
import { SEARCH_TABLE_GROUPS } from "@/features/search/utils/search-table-groups";
import { searchFiltersForUrl } from "@/features/search/utils/search-url-search";
import { currentSnapshotQueryOptions } from "@/features/snapshot/api/current-snapshot-query-options";
import { savesQueryOptions } from "@/features/snapshot/api/saves-query-options";
import { snapshotKeys } from "@/features/snapshot/api/snapshot-keys";
import type { SaveSummary } from "@/features/snapshot/types/save";
import type { SnapshotSummary } from "@/features/snapshot/types/snapshot";
import { boostSquadCurrentAbility } from "@/features/squad/api/boost-squad-current-ability";
import { boostSquadWonderkidMentality } from "@/features/squad/api/boost-squad-wonderkid-mentality";
import {
  type SquadPlayerPageContext,
  squadKeys,
} from "@/features/squad/api/squad-keys";
import { squadFirstPageQueryOptions } from "@/features/squad/api/squad-players-query-options";
import { SquadOverviewPanel } from "@/features/squad/components/squad-overview-panel";
import {
  SquadBoostOutcome,
  SquadCurrentAbilityBoost,
  type SquadPlayerBoostAction,
  SquadWonderkidMentalityBoost,
} from "@/features/squad/components/squad-player-boost";
import type { SquadPlayer } from "@/features/squad/types/squad-player";
import type { SquadPlayerBoostProgress } from "@/features/squad/types/squad-player-boost";
import type {
  SquadSortDir,
  SquadSortField,
} from "@/features/squad/types/squad-sort";
import {
  DEFAULT_SQUAD_SORT_DIR,
  DEFAULT_SQUAD_SORT_FIELD,
  defaultDirForSquadSortField,
  isSquadSortDir,
  isSquadSortField,
} from "@/features/squad/types/squad-sort";
import {
  DEFAULT_STAFF_SORT_FIELD,
  defaultDirForStaffSortField,
  isStaffShortlistSortField,
  isStaffSortDir,
  isStaffSortField,
} from "@/features/staff/types/staff-sort";
import { fmTrainingQueryOptions } from "@/features/training/api/fm-training";
import { TrainingWorkspace } from "@/features/training/components/training-workspace";
import { useIsRefetchingInvalidated } from "@/lib/use-is-refetching-invalidated";
import { warmQuery } from "@/lib/warm-query";
import { usePlayerTableStore } from "@/stores/use-player-table-store";
import { isValidTacticLaneId, tacticColumnId } from "@/utils/tactic-ids";

export const MY_CLUB_WORKSPACES = [
  "squad",
  "planner",
  "tactic",
  "training",
] as const;
export type MyClubWorkspace = (typeof MY_CLUB_WORKSPACES)[number];

/** Each workspace's page heading, which is its navigation label. */
const WORKSPACE_TITLES: Record<MyClubWorkspace, string> = {
  squad: "Squad",
  planner: "Planner",
  tactic: "Tactic",
  training: "Training",
};

export function parseMyClubWorkspace(raw: unknown): MyClubWorkspace | null {
  return typeof raw === "string" && isMyClubWorkspace(raw) ? raw : null;
}

function isMyClubWorkspace(raw: string): raw is MyClubWorkspace {
  return (MY_CLUB_WORKSPACES as readonly string[]).includes(raw);
}

export type MyClubSearch = {
  view?: MyClubWorkspace;
  squadSort?: SquadSortField;
  squadDir?: SquadSortDir;
  /** A tactic slot to open with its recruitment filters in the Tactic editor. */
  slot?: string;
};

function squadSortForSearch(search: MyClubSearch): {
  sort: SquadSortField;
  dir: SquadSortDir;
} {
  const sort = isSquadSortField(search.squadSort)
    ? search.squadSort
    : DEFAULT_SQUAD_SORT_FIELD;
  const dir = isSquadSortDir(search.squadDir)
    ? search.squadDir
    : isSquadSortField(search.squadSort)
      ? defaultDirForSquadSortField(sort)
      : DEFAULT_SQUAD_SORT_DIR;
  return { sort, dir };
}

/** The context Squad's page reads are keyed by, for the table and the loader. */
function squadPageContext(
  activeSave: Pick<SaveSummary, "id" | "contextToken"> | undefined,
  snapshot: Pick<SnapshotSummary, "id" | "saveId">,
  managedClub: Pick<ManagedClubStatus, "clubName" | "status">,
): SquadPlayerPageContext {
  return {
    activeSave: activeSave
      ? { id: activeSave.id, contextToken: activeSave.contextToken }
      : null,
    currentSnapshot: { id: snapshot.id, saveId: snapshot.saveId },
    managedClub: {
      clubName: managedClub.clubName,
      status: managedClub.status,
    },
  };
}

type SquadBoostMutationVariables = {
  snapshotId: number;
  onProgress: (progress: SquadPlayerBoostProgress) => void;
};

function SquadIdentityGraphics({
  player,
  kind,
}: {
  player: SquadPlayer | undefined;
  kind: "portrait" | "crest";
}) {
  return (
    <GraphicsImage
      kind={kind === "portrait" ? "personPortrait" : "clubLogo"}
      uid={
        kind === "portrait" ? (player?.uid ?? 0) : (player?.currentClubUid ?? 0)
      }
      slot={{
        alt: "",
        className:
          kind === "portrait"
            ? "size-7 rounded-sm object-contain"
            : "size-3 object-contain",
      }}
    />
  );
}

// Module-level so Squad's memoized rows keep their identity cell input while
// the route re-renders for every Squad window fetch.
function squadIdentityGraphics(player: SquadPlayer | undefined) {
  return {
    portrait: <SquadIdentityGraphics player={player} kind="portrait" />,
    crest: <SquadIdentityGraphics player={player} kind="crest" />,
  };
}

export const Route = createFileRoute("/my-club")({
  loaderDeps: ({ search }) => {
    const { sort, dir } = squadSortForSearch(search);
    return {
      view: parseMyClubWorkspace(search.view) ?? "squad",
      sort,
      dir,
    };
  },
  // Waits only for the fast reads the workspace's first paint needs and starts
  // its slow reads without waiting. The managed-club picker reads its club list
  // when it opens.
  loader: async ({ context: { queryClient }, deps, cause }) => {
    const [saves, snapshot, managedClub] = await Promise.all([
      // The page shows a failed save list itself.
      queryClient.ensureQueryData(savesQueryOptions).catch(() => undefined),
      queryClient.ensureQueryData(currentSnapshotQueryOptions),
      queryClient.ensureQueryData(managedClubQueryOptions),
      queryClient.ensureQueryData(plannerDepthQueryOptions),
    ]);
    const activeSave = saves?.find((save) => save.isActive);
    if (!snapshot || !activeSave) {
      return;
    }
    const context = {
      saveId: activeSave.id,
      contextToken: activeSave.contextToken,
    };
    // Each read below shows its own failure on the page.
    const reads: Promise<unknown>[] = [
      queryClient.ensureQueryData(clubDnaQueryOptions(context)),
    ];
    if (managedClub.clubName) {
      // Development slots rank the whole snapshot once, which the Training
      // page and the board then reuse. The background warm-up of this route
      // gets that done before the user asks.
      warmQuery(queryClient, plannerDevelopmentQueryOptions(snapshot.saveId));
    }
    if (deps.view === "squad") {
      // A sort change on the page stays on this route: the table requests the
      // new order itself and keeps the current rows until it arrives.
      if (managedClub.clubName && cause !== "stay") {
        warmQuery(
          queryClient,
          squadFirstPageQueryOptions(
            deps.sort,
            deps.dir,
            usePlayerTableStore.getState().layouts.squad.columnIds,
            squadPageContext(activeSave, snapshot, managedClub),
          ),
        );
      }
    } else if (deps.view === "training") {
      if (managedClub.clubName) {
        warmQuery(queryClient, fmTrainingQueryOptions(snapshot.saveId));
      }
    } else if (snapshot.saveId === activeSave.id) {
      reads.push(
        queryClient.ensureQueryData(plannerTacticQueryOptions(context)),
        queryClient.ensureQueryData(plannerTacticOptionsQueryOptions(context)),
      );
      if (deps.view === "planner") {
        reads.push(
          queryClient.ensureQueryData(
            plannerUnassignedPlayersQueryOptions(activeSave.id),
          ),
          queryClient.ensureQueryData(
            plannerLoanCandidatesQueryOptions(activeSave.id),
          ),
        );
        if (managedClub.clubName !== null) {
          warmQuery(
            queryClient,
            dashboardProspectsQueryOptions({
              ...context,
              snapshotId: snapshot.id,
              clubName: managedClub.clubName,
            }),
          );
        }
      }
    }
    await Promise.all(reads.map((read) => read.catch(() => undefined)));
  },
  beforeLoad: ({ location }) => {
    // Legacy Club Staff links replace the history entry with the canonical
    // My Staff URL, mapping staffSort/staffDir onto myStaffSort/myStaffDir.
    // location.search is the raw query.
    const raw = location.search as Record<string, unknown> | undefined;
    if (raw?.view === "staff") {
      const myStaffSort = isStaffSortField(raw.staffSort)
        ? raw.staffSort
        : DEFAULT_STAFF_SORT_FIELD;
      throw Route.redirect({
        to: "/staff",
        search: {
          view: "my-staff",
          sort: myStaffSort,
          dir: isStaffSortDir(raw.staffDir)
            ? raw.staffDir
            : defaultDirForStaffSortField(myStaffSort),
          searchSort: DEFAULT_STAFF_SORT_FIELD,
          searchDir: defaultDirForStaffSortField(DEFAULT_STAFF_SORT_FIELD),
          myStaffSort,
          myStaffDir: isStaffSortDir(raw.staffDir)
            ? raw.staffDir
            : defaultDirForStaffSortField(myStaffSort),
          shortlistSort: DEFAULT_STAFF_SORT_FIELD,
          shortlistDir: defaultDirForStaffSortField(DEFAULT_STAFF_SORT_FIELD),
          unemployedOnly: false,
          filters: [],
          combine: "and",
        },
        replace: true,
      });
    }
    if (raw?.view === "staff-shortlist") {
      const shortlistSort = isStaffShortlistSortField(raw.shortlistSort)
        ? raw.shortlistSort
        : DEFAULT_STAFF_SORT_FIELD;
      throw Route.redirect({
        to: "/staff",
        search: {
          view: "search",
          sort: DEFAULT_STAFF_SORT_FIELD,
          dir: defaultDirForStaffSortField(DEFAULT_STAFF_SORT_FIELD),
          searchSort: DEFAULT_STAFF_SORT_FIELD,
          searchDir: defaultDirForStaffSortField(DEFAULT_STAFF_SORT_FIELD),
          myStaffSort: DEFAULT_STAFF_SORT_FIELD,
          myStaffDir: defaultDirForStaffSortField(DEFAULT_STAFF_SORT_FIELD),
          shortlistSort,
          shortlistDir: isStaffSortDir(raw.shortlistDir)
            ? raw.shortlistDir
            : defaultDirForStaffSortField(shortlistSort),
          ...(isStaffShortlistSortField(raw.shortlistContextSort) &&
          isStaffSortDir(raw.shortlistContextDir)
            ? {
                shortlistContextSort: raw.shortlistContextSort,
                shortlistContextDir: raw.shortlistContextDir,
              }
            : {}),
          shortlistOnly: true,
          ...(typeof raw.preferredJob === "string" && raw.preferredJob
            ? { preferredJob: raw.preferredJob }
            : {}),
          unemployedOnly: raw.unemployedOnly === true,
          filters: [],
          combine: "and",
        },
        replace: true,
      });
    }
  },
  validateSearch: (search: Record<string, unknown>): MyClubSearch => {
    const view = parseMyClubWorkspace(search.view);
    const squadSort = isSquadSortField(search.squadSort)
      ? search.squadSort
      : undefined;
    const squadDir = isSquadSortDir(search.squadDir)
      ? search.squadDir
      : undefined;
    const slot =
      typeof search.slot === "string" && isValidTacticLaneId(search.slot)
        ? search.slot
        : undefined;
    return {
      ...(view ? { view } : {}),
      ...(squadSort ? { squadSort } : {}),
      ...(squadDir ? { squadDir } : {}),
      ...(slot ? { slot } : {}),
    };
  },
  component: MyClubPage,
});

/** Fills a Planner or Tactic workspace while its context loads. */
function WorkspaceSkeleton({ label }: { label: string }) {
  return (
    <LoadingRegion
      label={label}
      className="flex h-full min-h-40 flex-1 flex-col gap-4 p-4"
    >
      <Skeleton className="h-8 w-full max-w-xl" />
      <Skeleton className="flex-1" />
    </LoadingRegion>
  );
}

function TacticQueryError({
  error,
  title,
  onRetry,
}: {
  error: Error;
  title: string;
  onRetry: () => void;
}) {
  return (
    <div
      className="m-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-error/40 bg-error-container p-3 text-on-error-container"
      role="alert"
    >
      <div>
        <p className="text-label-lg">{title}</p>
        <p className="text-body-sm">{error.message}</p>
      </div>
      <Button variant="secondary" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

/** Shown in place of a workspace that needs the managed club. */
function ChooseManagedClub({
  title,
  children,
}: {
  title: string;
  children: string;
}) {
  return (
    <Panel title={title} flush>
      <EmptyState
        icon={UsersRound}
        title="Choose your managed club"
        action={
          <Link
            to="/my-club"
            hash="managed-club"
            className="inline-flex h-8 items-center rounded-md border border-outline px-4 text-label-lg text-on-surface transition-colors duration-150 ease-out hover:bg-surface-container-high"
          >
            Open Managed Club
          </Link>
        }
      >
        {children}
      </EmptyState>
    </Panel>
  );
}

function MyClubPageContent() {
  const queryClient = useQueryClient();
  const addColumns = usePlayerTableStore((state) => state.addColumns);
  const savesQuery = useQuery(savesQueryOptions);
  const activeSave = savesQuery.data?.find((save) => save.isActive);
  const isSavesRefreshing = useIsRefetchingInvalidated(snapshotKeys.saves());
  const activeClubDnaContext =
    savesQuery.isSuccess && !isSavesRefreshing && activeSave
      ? { saveId: activeSave.id, contextToken: activeSave.contextToken }
      : null;
  const activeClubDnaContextRef = useRef<ClubDnaContext | null>(
    activeClubDnaContext,
  );
  activeClubDnaContextRef.current = activeClubDnaContext;
  const [latestSquadBoostAction, setLatestSquadBoostAction] =
    useState<SquadPlayerBoostAction | null>(null);
  const [openSquadBoostAction, setOpenSquadBoostAction] =
    useState<SquadPlayerBoostAction | null>(null);
  const squadBoostFeedbackRef = useRef<HTMLDivElement>(null);
  const { data: snapshot, isRefetchError: snapshotRefreshError } =
    useSuspenseQuery(currentSnapshotQueryOptions);
  const { data: managedClub, isRefetchError: managedClubRefreshError } =
    useSuspenseQuery(managedClubQueryOptions);
  const { data: depth, isRefetchError: depthRefreshError } = useSuspenseQuery(
    plannerDepthQueryOptions,
  );
  const plannerContext = activeClubDnaContext;
  const isMatchedSnapshot =
    snapshot !== null &&
    plannerContext !== null &&
    snapshot.saveId === plannerContext.saveId;
  const youthXiContext: DashboardContext | null =
    plannerContext && isMatchedSnapshot && managedClub.clubName !== null
      ? {
          ...plannerContext,
          snapshotId: snapshot.id,
          clubName: managedClub.clubName,
        }
      : null;
  const invalidateSquadBoostQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: snapshotKeys.all }),
      queryClient.invalidateQueries({ queryKey: searchKeys.all }),
      queryClient.invalidateQueries({ queryKey: playerKeys.all }),
      queryClient.invalidateQueries({ queryKey: plannerKeys.all }),
      queryClient.invalidateQueries({ queryKey: academyKeys.all }),
    ]);
  };
  const clubDnaContextIsCurrent = (context: ClubDnaContext) =>
    activeClubDnaContextRef.current?.saveId === context.saveId &&
    activeClubDnaContextRef.current?.contextToken === context.contextToken;
  const invalidateClubDnaConsumers = (context: ClubDnaContext) => {
    if (!clubDnaContextIsCurrent(context)) {
      return;
    }
    void queryClient.invalidateQueries({
      queryKey: clubDnaKeys.definition(context),
    });
    void queryClient.invalidateQueries({ queryKey: searchKeys.all });
    void queryClient.invalidateQueries({ queryKey: squadKeys.all });
  };
  const onClubDnaSaved = (
    result: ClubDnaUpsertResult,
    context: ClubDnaContext,
  ) => {
    if (!clubDnaContextIsCurrent(context)) {
      return;
    }
    if (result.created) {
      addColumns("search", ["club_dna"]);
      addColumns("squad", ["club_dna"]);
    }
    invalidateClubDnaConsumers(context);
  };
  const onClubDnaRemoved = (
    _result: ClubDnaRemoveResult,
    context: ClubDnaContext,
  ) => {
    invalidateClubDnaConsumers(context);
  };
  const squadCurrentAbilityBoost = useMutation({
    mutationFn: ({ onProgress }: SquadBoostMutationVariables) =>
      boostSquadCurrentAbility(onProgress),
    onSuccess: invalidateSquadBoostQueries,
  });
  const squadWonderkidMentalityBoost = useMutation({
    mutationFn: ({ onProgress }: SquadBoostMutationVariables) =>
      boostSquadWonderkidMentality(onProgress),
    onSuccess: invalidateSquadBoostQueries,
  });
  const isPlannerRefreshing = useIsRefetchingInvalidated(plannerKeys.all);
  const isSnapshotRefreshing = useIsRefetchingInvalidated(snapshotKeys.all);
  const isManagedClubRefreshing = useIsRefetchingInvalidated(
    managedClubKeys.all,
  );
  const activeSaveRefreshError =
    savesQuery.isError ||
    snapshotRefreshError ||
    managedClubRefreshError ||
    depthRefreshError;
  const isActiveSaveUnavailable =
    isPlannerRefreshing ||
    isSnapshotRefreshing ||
    isSavesRefreshing ||
    isManagedClubRefreshing ||
    activeSaveRefreshError;
  const isPlayerResultContextMutating =
    useIsMutating({ mutationKey: playerResultContextMutationKey }) > 0;
  const isSquadResultBlocked =
    !activeSave ||
    isSavesRefreshing ||
    isSnapshotRefreshing ||
    isManagedClubRefreshing ||
    savesQuery.isError ||
    snapshotRefreshError ||
    managedClubRefreshError ||
    isPlayerResultContextMutating;
  const clubDnaAvailable =
    activeClubDnaContext !== null &&
    snapshot?.saveId === activeClubDnaContext.saveId &&
    managedClub.clubName !== null &&
    !isActiveSaveUnavailable;
  const search = Route.useSearch();
  const { view } = search;
  const { sort: squadSort, dir: squadDir } = squadSortForSearch(search);
  const navigate = Route.useNavigate();
  // Search opens on a slot's signings: the players its positions let it score,
  // its recruitment filters, and the recruiting defaults, best fit first.
  const findSignings = (tactic: PlannerTactic, laneId: string) => {
    const lane = tactic.lanes.find((candidate) => candidate.laneId === laneId);
    if (!lane) {
      return;
    }
    const slot = slotSearchFilters(lane);
    const { rules } = withRecruitingDefaults({
      rules: slot.rules,
      combine: "and",
      realisticAvailable: true,
    });
    const roleScore = tacticColumnId("current", laneId);
    const sort = isSearchSortField(roleScore)
      ? roleScore
      : DEFAULT_SEARCH_SORT_FIELD;
    // The URL only keeps a tactic sort whose column is already shown.
    addColumns(
      "search",
      [...rules.map((rule) => rule.field), sort],
      SEARCH_TABLE_GROUPS,
    );
    void navigate({
      to: "/search",
      search: {
        sort,
        dir: defaultDirForSortField(sort),
        filters: searchFiltersForUrl(rules),
        combine: "and",
        comparison: slot.comparison === "own" ? undefined : slot.comparison,
      },
    });
  };
  const requestedWorkspace = parseMyClubWorkspace(view);
  const activeWorkspace = requestedWorkspace ?? "squad";
  // Workspaces mount on their first visit and stay mounted, so drafts survive.
  const [visitedWorkspaces, setVisitedWorkspaces] = useState<
    ReadonlySet<MyClubWorkspace>
  >(() => new Set([activeWorkspace]));
  if (!visitedWorkspaces.has(activeWorkspace)) {
    setVisitedWorkspaces(new Set([...visitedWorkspaces, activeWorkspace]));
  }
  const squadCurrentAbilityBoostContextIsCurrent =
    squadCurrentAbilityBoost.variables?.snapshotId === snapshot?.id;
  const squadWonderkidMentalityBoostContextIsCurrent =
    squadWonderkidMentalityBoost.variables?.snapshotId === snapshot?.id;
  const squadBoostPending =
    (squadCurrentAbilityBoostContextIsCurrent &&
      squadCurrentAbilityBoost.isPending) ||
    (squadWonderkidMentalityBoostContextIsCurrent &&
      squadWonderkidMentalityBoost.isPending);
  const squadBoostRecoveryRequired =
    (squadCurrentAbilityBoostContextIsCurrent &&
      squadCurrentAbilityBoost.data?.recoveryRequired === true) ||
    (squadWonderkidMentalityBoostContextIsCurrent &&
      squadWonderkidMentalityBoost.data?.recoveryRequired === true);
  const latestSquadBoostContextIsCurrent =
    latestSquadBoostAction === "currentAbility"
      ? squadCurrentAbilityBoostContextIsCurrent
      : latestSquadBoostAction === "wonderkidMentality"
        ? squadWonderkidMentalityBoostContextIsCurrent
        : false;
  const squadBoostFeedback =
    latestSquadBoostAction &&
    latestSquadBoostContextIsCurrent &&
    openSquadBoostAction === null ? (
      <SquadBoostOutcome
        action={latestSquadBoostAction}
        result={
          latestSquadBoostAction === "currentAbility"
            ? squadCurrentAbilityBoost.data
            : squadWonderkidMentalityBoost.data
        }
        error={
          latestSquadBoostAction === "currentAbility"
            ? (squadCurrentAbilityBoost.error ?? null)
            : (squadWonderkidMentalityBoost.error ?? null)
        }
      />
    ) : null;
  const onSquadSortChange = useCallback(
    (nextSort: SquadSortField, nextDir: SquadSortDir) => {
      void navigate({
        search: (previous) => ({
          ...previous,
          squadSort: nextSort,
          squadDir: nextDir,
        }),
        replace: true,
      });
    },
    [navigate],
  );
  const squadPanelKey = snapshot
    ? `${activeSave?.id}:${activeSave?.contextToken}:${snapshot.id}:${snapshot.saveId}:${managedClub.clubName}:${managedClub.status}`
    : "";
  // The once-a-season boosts sit in the page header, so the squad table keeps
  // the row they used to take. They mount with the squad they act on.
  const squadActions =
    snapshot &&
    visitedWorkspaces.has("squad") &&
    managedClub.clubName &&
    !isSquadResultBlocked ? (
      <fieldset
        key={squadPanelKey}
        hidden={activeWorkspace !== "squad"}
        className="m-0 flex min-w-0 flex-wrap justify-end gap-2 border-0 p-0"
      >
        <legend className="sr-only">Squad actions</legend>
        <SquadCurrentAbilityBoost
          key={`current-ability-${snapshot.id}`}
          pending={
            squadCurrentAbilityBoostContextIsCurrent &&
            squadCurrentAbilityBoost.isPending
          }
          disabled={squadBoostPending || squadBoostRecoveryRequired}
          error={
            squadCurrentAbilityBoostContextIsCurrent
              ? (squadCurrentAbilityBoost.error ?? null)
              : null
          }
          onBoost={(onProgress) =>
            squadCurrentAbilityBoost.mutateAsync({
              snapshotId: snapshot.id,
              onProgress,
            })
          }
          onOpenConfirmation={() => {
            squadCurrentAbilityBoost.reset();
            setLatestSquadBoostAction("currentAbility");
          }}
          onConfirmationChange={(open) =>
            setOpenSquadBoostAction(open ? "currentAbility" : null)
          }
          fallbackFocusTo={() => squadBoostFeedbackRef.current}
        />
        <SquadWonderkidMentalityBoost
          key={`wonderkid-mentality-${snapshot.id}`}
          pending={
            squadWonderkidMentalityBoostContextIsCurrent &&
            squadWonderkidMentalityBoost.isPending
          }
          disabled={squadBoostPending || squadBoostRecoveryRequired}
          error={
            squadWonderkidMentalityBoostContextIsCurrent
              ? (squadWonderkidMentalityBoost.error ?? null)
              : null
          }
          onBoost={(onProgress) =>
            squadWonderkidMentalityBoost.mutateAsync({
              snapshotId: snapshot.id,
              onProgress,
            })
          }
          onOpenConfirmation={() => {
            squadWonderkidMentalityBoost.reset();
            setLatestSquadBoostAction("wonderkidMentality");
          }}
          onConfirmationChange={(open) =>
            setOpenSquadBoostAction(open ? "wonderkidMentality" : null)
          }
          fallbackFocusTo={() => squadBoostFeedbackRef.current}
        />
      </fieldset>
    ) : null;
  const myClubHeader = (
    <header className="flex flex-col items-start gap-2">
      <div className="flex w-full flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-wrap items-center gap-4">
          <h1 className="text-headline-md text-on-surface">
            {WORKSPACE_TITLES[activeWorkspace]}
          </h1>
          {managedClub.clubName ? (
            <p className="flex min-w-0 items-center gap-2 text-body-sm text-on-surface-variant">
              <ManagedClubLogo
                clubUid={managedClub.clubUid}
                managedClubStatus={managedClub.status}
              />
              <span className="break-words">
                Managed club: {managedClub.clubName}
              </span>
            </p>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          {squadActions}
          <div className="min-w-0" id="managed-club">
            {snapshot ? (
              <ManagedClubSetup
                action={
                  activeClubDnaContext ? (
                    <ClubDnaDefinition
                      key={`${activeClubDnaContext.saveId}:${activeClubDnaContext.contextToken}`}
                      context={activeClubDnaContext}
                      available={clubDnaAvailable}
                      onSaved={onClubDnaSaved}
                      onRemoved={onClubDnaRemoved}
                    />
                  ) : (
                    <Button variant="secondary" disabled>
                      Define DNA
                    </Button>
                  )
                }
              />
            ) : null}
          </div>
        </div>
      </div>
    </header>
  );

  if (!snapshot) {
    return (
      <div className="space-y-2">
        {myClubHeader}
        <Panel title="Squad" flush>
          <EmptyState icon={DatabaseZap} title="No data loaded for this save">
            Use Load Data to read it from Football Manager.
          </EmptyState>
        </Panel>
      </div>
    );
  }

  return (
    <div className="flex h-full min-w-0 flex-col gap-4">
      {myClubHeader}
      {visitedWorkspaces.has("squad") ? (
        <div
          hidden={activeWorkspace !== "squad"}
          className="flex min-h-0 flex-1 flex-col"
        >
          {managedClub.clubName ? (
            isSquadResultBlocked ? (
              <Panel
                flush
                className="flex min-h-0 flex-1 flex-col"
                contentClassName="flex min-h-0 flex-1 flex-col"
              >
                <TableSkeleton label="Loading squad overview…" />
              </Panel>
            ) : (
              <SquadOverviewPanel
                key={squadPanelKey}
                identityGraphics={squadIdentityGraphics}
                pageContext={squadPageContext(
                  activeSave,
                  snapshot,
                  managedClub,
                )}
                feedback={squadBoostFeedback}
                feedbackRef={squadBoostFeedbackRef}
                sortBy={squadSort}
                sortDir={squadDir}
                onSortChange={onSquadSortChange}
              />
            )
          ) : (
            <ChooseManagedClub title="Squad">
              Choose your managed club before reviewing your squad.
            </ChooseManagedClub>
          )}
        </div>
      ) : null}
      {visitedWorkspaces.has("planner") ? (
        <div
          hidden={activeWorkspace !== "planner"}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          {plannerContext && isMatchedSnapshot ? (
            <TacticContextBoundary context={plannerContext}>
              {({
                tactic,
                options,
                isPending,
                initialError,
                refreshError,
                retryBoth,
              }) => {
                if (isPending) {
                  return <WorkspaceSkeleton label="Loading tactic…" />;
                }
                if (initialError) {
                  return (
                    <TacticQueryError
                      error={initialError}
                      title="Could not load tactic"
                      onRetry={retryBoth}
                    />
                  );
                }
                if (!tactic || !options) {
                  return null;
                }
                return (
                  <>
                    {refreshError ? (
                      <TacticQueryError
                        error={refreshError}
                        title="Could not refresh tactic"
                        onRetry={retryBoth}
                      />
                    ) : null}
                    <PlannerDepthMatrix
                      key={`${plannerContext.saveId}:${plannerContext.contextToken}`}
                      activeSaveId={plannerContext.saveId}
                      depth={depth}
                      tactic={tactic}
                      options={options}
                      onFindSignings={(laneId) => findSignings(tactic, laneId)}
                      actions={
                        youthXiContext ? (
                          <YouthXiAction
                            context={youthXiContext}
                            graphics={dashboardGraphics}
                          />
                        ) : null
                      }
                    />
                  </>
                );
              }}
            </TacticContextBoundary>
          ) : (
            <WorkspaceSkeleton label="Loading planner…" />
          )}
        </div>
      ) : null}
      {visitedWorkspaces.has("tactic") ? (
        <div
          hidden={activeWorkspace !== "tactic"}
          className="mx-auto flex min-h-0 w-full max-w-[1920px] flex-1 flex-col"
        >
          {plannerContext && isMatchedSnapshot ? (
            <TacticContextBoundary context={plannerContext}>
              {({
                tactic,
                options,
                isPending,
                initialError,
                refreshError,
                readOnly,
                retryBoth,
              }) => {
                if (isPending) {
                  return <WorkspaceSkeleton label="Loading tactic…" />;
                }
                if (initialError) {
                  return (
                    <TacticQueryError
                      error={initialError}
                      title="Could not load tactic"
                      onRetry={retryBoth}
                    />
                  );
                }
                if (!tactic || !options) {
                  return null;
                }
                return (
                  <>
                    {refreshError ? (
                      <TacticQueryError
                        error={refreshError}
                        title="Could not refresh tactic"
                        onRetry={retryBoth}
                      />
                    ) : null}
                    <PlannerTacticEditor
                      key={`${plannerContext.saveId}:${plannerContext.contextToken}`}
                      context={plannerContext}
                      activeSaveRefreshError={activeSaveRefreshError}
                      isActiveSaveUnavailable={isActiveSaveUnavailable}
                      readOnly={readOnly}
                      tactic={tactic}
                      options={options}
                      renderRecruitmentFilters={(props) => (
                        <RecruitmentFilterEditor {...props} />
                      )}
                      recruitmentLaneId={search.slot}
                      onSaved={() =>
                        Promise.all([
                          queryClient.invalidateQueries({
                            queryKey: searchKeys.all,
                          }),
                          queryClient.invalidateQueries({
                            queryKey: squadKeys.all,
                          }),
                        ])
                      }
                    />
                  </>
                );
              }}
            </TacticContextBoundary>
          ) : null}
        </div>
      ) : null}
      {/* The plan follows the Planner and FM, so each visit reads it again. */}
      {activeWorkspace === "training" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {!managedClub.clubName ? (
            <ChooseManagedClub title="Training">
              Choose your managed club before planning training.
            </ChooseManagedClub>
          ) : isSquadResultBlocked ? (
            <Panel
              flush
              className="flex min-h-0 flex-1 flex-col"
              contentClassName="flex min-h-0 flex-1 flex-col"
            >
              <TableSkeleton label="Planning training…" />
            </Panel>
          ) : (
            <TrainingWorkspace
              key={`${snapshot.id}:${managedClub.clubName}`}
              activeSaveId={snapshot.saveId}
              snapshotId={snapshot.id}
              clubName={managedClub.clubName}
              disabled={squadBoostPending}
              onDevelopmentChanged={() => {
                // Squad's Suggested Training and the board's development marks
                // follow what training follows and each development slot.
                void queryClient.invalidateQueries({ queryKey: squadKeys.all });
                void queryClient.invalidateQueries({
                  queryKey: plannerKeys.developments(),
                });
              }}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}

function MyClubPage() {
  const title =
    WORKSPACE_TITLES[parseMyClubWorkspace(Route.useSearch().view) ?? "squad"];
  return (
    <Suspense
      fallback={
        <div className="space-y-gutter">
          <h1 className="text-headline-md text-on-surface">{title}</h1>
          <div className="flex min-h-40 items-center justify-center rounded-lg border border-outline-variant bg-surface-container text-body-md text-on-surface-variant">
            Loading {title}…
          </div>
        </div>
      }
    >
      <MyClubPageContent />
    </Suspense>
  );
}
