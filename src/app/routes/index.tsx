import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { DatabaseZap } from "lucide-react";
import { dashboardGraphics } from "@/app/components/dashboard-graphics";
import {
  ManagedClubLogo,
  ManagedClubSetup,
} from "@/app/components/managed-club-setup";
import { RecruitmentScopeControl } from "@/app/components/recruitment-scope-control";
import { EmptyState } from "@/components/ui/empty-state/empty-state";
import { Panel } from "@/components/ui/panel/panel";
import {
  dashboardExpiringContractsQueryOptions,
  dashboardFirstSigningsQueryOptions,
  dashboardProspectsQueryOptions,
  signingsMode,
} from "@/features/dashboard/api/dashboard-query-options";
import { DashboardGrid } from "@/features/dashboard/components/dashboard-grid";
import {
  type DashboardSetupNote,
  DashboardSetupNotes,
} from "@/features/dashboard/components/dashboard-setup-notes";
import { DevelopmentProspectsPanel } from "@/features/dashboard/components/development-prospects-panel";
import { ExpiringContractsPanel } from "@/features/dashboard/components/expiring-contracts-panel";
import { SigningsWorkspace } from "@/features/dashboard/components/signings-workspace";
import type {
  DashboardContext,
  DashboardScoreMode,
} from "@/features/dashboard/types/dashboard";
import { managedClubQueryOptions } from "@/features/managed-club/api/managed-club-query-options";
import type { ManagedClubStatus } from "@/features/managed-club/types/managed-club";
import { formatRecruitmentFilter } from "@/features/search/utils/recruitment-filters";
import { currentSnapshotQueryOptions } from "@/features/snapshot/api/current-snapshot-query-options";
import { savesQueryOptions } from "@/features/snapshot/api/saves-query-options";
import type { SaveSummary } from "@/features/snapshot/types/save";
import type { SnapshotSummary } from "@/features/snapshot/types/snapshot";
import { warmQuery } from "@/lib/warm-query";
import { useMoneyballPreferences } from "@/stores/use-moneyball-preferences";
import {
  formatAbsoluteUtc,
  formatLongGameDate,
  formatRelativeAge,
} from "@/utils/format";

type DashboardSearch = {
  /** The score mode; absent uses the configured default analysis view. */
  mode?: DashboardScoreMode;
  /** `false` turns season stats off for General mode; absent keeps them on. */
  stats?: false;
  /** Turns the save's recruitment scope off for the signings, as in Search; absent keeps it on. */
  scopeOff?: true;
  /** Shows future signings in place of those who improve the XI now. */
  future?: true;
};

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): DashboardSearch => ({
    ...(search.mode === "general" || search.mode === "moneyball"
      ? { mode: search.mode }
      : {}),
    ...(search.stats === false || search.stats === "false"
      ? { stats: false as const }
      : {}),
    ...(search.scopeOff === true || search.scopeOff === "true"
      ? { scopeOff: true as const }
      : {}),
    ...(search.future === true || search.future === "true"
      ? { future: true as const }
      : {}),
  }),
  loaderDeps: ({ search }) => ({
    mode: search.mode,
    stats: search.stats,
    scopeOff: search.scopeOff,
    future: search.future,
  }),
  // Waits for the fast reads the header and the panels' context need, and
  // starts the panel reads without waiting: the signings read can take
  // seconds. A hover on the Dashboard link runs this too, and a cached result
  // is never read again here.
  loader: async ({ context: { queryClient }, deps }) => {
    const [saves, snapshot, managedClub] = await Promise.all([
      // The page reads a failed save list again itself.
      queryClient.ensureQueryData(savesQueryOptions).catch(() => undefined),
      queryClient.ensureQueryData(currentSnapshotQueryOptions),
      queryClient.ensureQueryData(managedClubQueryOptions),
    ]);
    const { context } = dashboardContext(saves, snapshot, managedClub);
    if (!context || managedClub.status !== "available") {
      return;
    }
    const future = deps.future === true;
    warmQuery(
      queryClient,
      dashboardFirstSigningsQueryOptions(context, {
        mode: signingsMode(
          deps.mode ?? useMoneyballPreferences.getState().defaultAnalysisView,
          future,
        ),
        seasonStats: deps.stats !== false,
        recruitmentScope: deps.scopeOff !== true,
        future,
      }),
    );
    warmQuery(queryClient, dashboardProspectsQueryOptions(context));
    warmQuery(queryClient, dashboardExpiringContractsQueryOptions(context));
  },
  component: DashboardPage,
});

/**
 * The panels' context, once the snapshot and the save list describe the same
 * save: they refresh separately.
 */
function dashboardContext(
  saves: readonly SaveSummary[] | undefined,
  snapshot: SnapshotSummary | null,
  managedClub: ManagedClubStatus,
): { save: SaveSummary | undefined; context: DashboardContext | null } {
  const activeSave = saves?.find((save) => save.isActive);
  const save = activeSave?.id === snapshot?.saveId ? activeSave : undefined;
  return {
    save,
    context:
      snapshot && save && managedClub.clubName !== null
        ? {
            saveId: save.id,
            contextToken: save.contextToken,
            snapshotId: snapshot.id,
            clubName: managedClub.clubName,
          }
        : null,
  };
}

const setupLinkClass =
  "inline-flex h-8 shrink-0 items-center rounded-md border border-outline px-4 text-label-lg text-on-surface transition-colors duration-150 ease-out hover:bg-surface-container-high active:bg-surface-container-highest";

/** What the active save still needs before Moneyball mode has data. */
function setupNotes(
  save: SaveSummary,
  snapshot: SnapshotSummary,
): DashboardSetupNote[] {
  const notes: DashboardSetupNote[] = [];
  if (save.linkedSaveFileName === null) {
    notes.push({
      id: "save-file",
      text: "Link your FM save file to read season stats and shortlists.",
      action: (
        <Link to="/settings" className={setupLinkClass}>
          Open Settings
        </Link>
      ),
    });
  } else if (snapshot.moneyballStatsGameDate === null) {
    notes.push({
      id: "season-stats",
      text: "No season stats in this snapshot yet. Use Load Data to read them.",
    });
  }
  return notes;
}

function Fact({
  label,
  value,
  title,
}: {
  label: string;
  value: string;
  title?: string;
}) {
  return (
    <div>
      <dt className="text-label-sm text-on-surface-variant uppercase">
        {label}
      </dt>
      <dd className="text-body-sm text-on-surface" title={title}>
        {value}
      </dd>
    </div>
  );
}

function DashboardPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const defaultMode = useMoneyballPreferences(
    (state) => state.defaultAnalysisView,
  );
  const rememberMode = useMoneyballPreferences(
    (state) => state.setDefaultAnalysisView,
  );
  const mode = search.mode ?? defaultMode;
  const { data: snapshot } = useSuspenseQuery(currentSnapshotQueryOptions);
  const { data: managedClub } = useSuspenseQuery(managedClubQueryOptions);
  const { data: saves } = useQuery(savesQueryOptions);
  const { save, context } = dashboardContext(saves, snapshot, managedClub);

  const header = (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <div className="flex min-w-0 flex-wrap items-center gap-4">
        <h1 className="text-headline-md text-on-surface">Dashboard</h1>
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
      {snapshot ? (
        <dl className="flex flex-wrap gap-x-6 gap-y-1">
          <Fact
            label="Snapshot loaded"
            value={formatRelativeAge(snapshot.loadedAtUtc)}
            title={formatAbsoluteUtc(snapshot.loadedAtUtc)}
          />
          <Fact
            label="Season stats"
            value={
              snapshot.moneyballStatsGameDate === null
                ? "Not loaded"
                : `As of ${formatLongGameDate(snapshot.moneyballStatsGameDate)}`
            }
          />
          {save ? (
            <Fact
              label="Shortlists"
              value={String(save.playerShortlists.length)}
            />
          ) : null}
        </dl>
      ) : null}
    </header>
  );

  if (!snapshot) {
    return (
      <div className="space-y-gutter">
        {header}
        <Panel flush>
          <EmptyState icon={DatabaseZap} title="No data loaded for this save">
            Use Load Data to read it from Football Manager.
          </EmptyState>
        </Panel>
      </div>
    );
  }

  if (managedClub.status !== "available") {
    return (
      <div className="space-y-gutter">
        {header}
        <Panel
          title={
            managedClub.status === "missing"
              ? "Your club is not in this snapshot"
              : "Choose your club"
          }
        >
          <p className="max-w-prose pb-4 text-body-md text-on-surface-variant">
            {managedClub.status === "missing"
              ? "Load Data from the save where you manage this club, or choose another club."
              : "Choose the club you manage. You can change it later on the Squad page."}
          </p>
          <ManagedClubSetup />
        </Panel>
      </div>
    );
  }

  if (!context || !save) {
    return (
      <div className="space-y-gutter">
        {header}
        <p role="status" className="text-body-md text-on-surface-variant">
          Loading dashboard…
        </p>
      </div>
    );
  }

  return (
    // The panels share the window's height, so the page fits one screen. A
    // window too short for them scrolls the page rather than squeezing them.
    <div className="flex min-h-full flex-col gap-gutter">
      {header}
      <DashboardSetupNotes notes={setupNotes(save, snapshot)} />
      <DashboardGrid>
        <SigningsWorkspace
          key={`${context.saveId}:${context.contextToken}:${context.snapshotId}:${context.clubName}`}
          context={context}
          mode={mode}
          onModeChange={(nextMode) => {
            rememberMode(nextMode);
            void navigate({
              search: (previous) => ({ ...previous, mode: nextMode }),
              replace: true,
            });
          }}
          future={search.future === true}
          onFutureChange={(future) =>
            void navigate({
              search: ({ future: _future, ...previous }) =>
                future ? { ...previous, future: true as const } : previous,
              replace: true,
            })
          }
          seasonStats={search.stats !== false}
          onSeasonStatsChange={(on) =>
            void navigate({
              search: ({ stats: _stats, ...previous }) =>
                on ? previous : { ...previous, stats: false as const },
              replace: true,
            })
          }
          shortlists={save.playerShortlists}
          graphics={dashboardGraphics}
          describeRecruitmentFilter={formatRecruitmentFilter}
          recruitmentScope={search.scopeOff !== true}
          scopeControl={
            <RecruitmentScopeControl
              context={{
                saveId: context.saveId,
                contextToken: context.contextToken,
              }}
              off={search.scopeOff === true}
              onOffChange={(off) =>
                void navigate({
                  search: ({ scopeOff: _scopeOff, ...previous }) =>
                    off ? { ...previous, scopeOff: true as const } : previous,
                  replace: true,
                })
              }
              compact
            />
          }
        />
        <DevelopmentProspectsPanel
          context={context}
          graphics={dashboardGraphics}
        />
        <ExpiringContractsPanel
          context={context}
          graphics={dashboardGraphics}
        />
      </DashboardGrid>
    </div>
  );
}
