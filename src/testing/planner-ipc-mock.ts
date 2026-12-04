import type {
  ManagedClubOption,
  ManagedClubStatus,
} from "@/features/managed-club/types/managed-club";
import type {
  PlannerDepth,
  PlannerLoanCandidate,
  PlannerSlotCandidate,
  PlannerUnassignedPlayer,
} from "@/features/planner/types/depth";
import type { PlannerDevelopment } from "@/features/planner/types/development";
import type {
  PlannerRoleReference,
  PlannerRoleReferencePhase,
  PlannerRoleReferenceScoreBasis,
} from "@/features/planner/types/role-reference";
import type {
  PlannerTactic,
  RecruitmentFilter,
  TacticOptions,
  TacticRoleOption,
} from "@/features/planner/types/tactic";
import {
  PLANNER_TEAM_DEFAULT_MAX_AGE,
  PLANNER_TEAMS,
  type PlannerTeam,
} from "@/features/planner/types/team";
import type { PlannerTeamRemovalImpact } from "@/features/planner/types/team-removal-impact";
import { resolveListSavesIpcMock } from "@/testing/snapshot-ipc-mock";

const DEFAULT_MANAGED_CLUB: ManagedClubStatus = {
  clubName: null,
  clubUid: null,
  status: "unconfigured",
  unclassifiedPlayerCount: 0,
};

const DEFAULT_TACTIC: PlannerTactic = {
  lanes: [
    ["goalkeeper", "GK", "goalkeeper_ip", "GK", "line_holding_keeper_oop"],
    ["left_back", "DL", "full_back_ip", "DL", "holding_full_back_oop"],
    [
      "left_centre_back",
      "DCR",
      "centre_back_ip",
      "DCR",
      "covering_centre_back_oop",
    ],
    [
      "right_centre_back",
      "DCL",
      "centre_back_ip",
      "DCL",
      "covering_centre_back_oop",
    ],
    ["right_back", "DR", "full_back_ip", "DR", "holding_full_back_oop"],
    [
      "defensive_midfielder",
      "DM",
      "defensive_midfielder_ip",
      "DM",
      "screening_defensive_midfielder_oop",
    ],
    [
      "left_central_midfielder",
      "MCR",
      "central_midfielder_ip",
      "MCR",
      "pressing_central_midfielder_oop",
    ],
    [
      "right_central_midfielder",
      "MCL",
      "central_midfielder_ip",
      "MCL",
      "pressing_central_midfielder_oop",
    ],
    ["left_winger", "AML", "winger_ip", "ML", "tracking_wide_midfielder_oop"],
    ["right_winger", "AMR", "winger_ip", "MR", "tracking_wide_midfielder_oop"],
    [
      "centre_forward",
      "STC",
      "centre_forward_ip",
      "STC",
      "central_outlet_centre_forward_oop",
    ],
  ].map(([laneId, ipPosition, ipRoleId, oopPosition, oopRoleId]) => ({
    laneId,
    ipWeight: 0.5,
    importanceRank: null,
    preferredFoot: "any",
    footPreference: "preferred",
    ipPosition,
    ipRoleId,
    oopPosition,
    oopRoleId,
    customMetricKeys:
      laneId === "goalkeeper" ? ["save_ratio", "clean_sheets_ratio"] : [],
    recruitmentFilters: [],
  })),
};

const DEFAULT_TACTIC_OPTIONS: TacticOptions = {
  placements: [
    "GK",
    "DL",
    "DCR",
    "DC",
    "DCL",
    "DR",
    "WBR",
    "WBL",
    "DMCR",
    "DM",
    "DMCL",
    "MCR",
    "MC",
    "MCL",
    "ML",
    "MR",
    "AML",
    "AMCR",
    "AMC",
    "AMCL",
    "AMR",
    "STCR",
    "STC",
    "STCL",
  ],
  roles: [
    tacticRole("goalkeeper_ip", "Goalkeeper", "in_possession", ["GK"]),
    tacticRole(
      "ball_playing_goalkeeper_ip",
      "Ball-Playing Goalkeeper",
      "in_possession",
      ["GK"],
    ),
    tacticRole(
      "line_holding_keeper_oop",
      "Line-Holding Keeper",
      "out_of_possession",
      ["GK"],
    ),
    tacticRole("sweeper_keeper_oop", "Sweeper Keeper", "out_of_possession", [
      "GK",
    ]),
    tacticRole("full_back_ip", "Full-Back", "in_possession", ["DL", "DR"]),
    tacticRole("inside_full_back_ip", "Inside Full-Back", "in_possession", [
      "DL",
      "DR",
    ]),
    tacticRole(
      "holding_full_back_oop",
      "Holding Full-Back",
      "out_of_possession",
      ["DL", "DR"],
    ),
    tacticRole(
      "pressing_full_back_oop",
      "Pressing Full-Back",
      "out_of_possession",
      ["DL", "DR"],
    ),
    tacticRole("centre_back_ip", "Centre-Back", "in_possession", ["DC"]),
    tacticRole(
      "ball_playing_centre_back_ip",
      "Ball-Playing Centre-Back",
      "in_possession",
      ["DC"],
    ),
    tacticRole(
      "covering_centre_back_oop",
      "Covering Centre-Back",
      "out_of_possession",
      ["DC"],
    ),
    tacticRole(
      "stopping_centre_back_oop",
      "Stopping Centre-Back",
      "out_of_possession",
      ["DC"],
    ),
    tacticRole(
      "defensive_midfielder_ip",
      "Defensive Midfielder",
      "in_possession",
      ["DM"],
    ),
    tacticRole(
      "box_to_box_midfielder_ip",
      "Box-to-Box Midfielder",
      "in_possession",
      ["DM", "MC"],
    ),
    tacticRole(
      "deep_lying_playmaker_ip",
      "Deep-Lying Playmaker",
      "in_possession",
      ["DM", "MC"],
    ),
    tacticRole(
      "screening_defensive_midfielder_oop",
      "Screening Defensive Midfielder",
      "out_of_possession",
      ["DM"],
    ),
    tacticRole(
      "pressing_defensive_midfielder_oop",
      "Pressing Defensive Midfielder",
      "out_of_possession",
      ["DM"],
    ),
    tacticRole("central_midfielder_ip", "Central Midfielder", "in_possession", [
      "MC",
    ]),
    tacticRole("advanced_playmaker_ip", "Advanced Playmaker", "in_possession", [
      "MC",
    ]),
    tacticRole(
      "pressing_central_midfielder_oop",
      "Pressing Central Midfielder",
      "out_of_possession",
      ["MC"],
    ),
    tacticRole("wide_midfielder_ip", "Wide Midfielder", "in_possession", [
      "ML",
      "MR",
    ]),
    tacticRole("winger_ip", "Winger", "in_possession", [
      "ML",
      "MR",
      "AML",
      "AMR",
    ]),
    tacticRole(
      "tracking_wide_midfielder_oop",
      "Tracking Wide Midfielder",
      "out_of_possession",
      ["ML", "MR"],
    ),
    tacticRole("inside_winger_ip", "Inside Winger", "in_possession", [
      "ML",
      "MR",
      "AML",
      "AMR",
    ]),
    tacticRole(
      "inside_outlet_winger_oop",
      "Inside Outlet Winger",
      "out_of_possession",
      ["AML", "AMR"],
    ),
    tacticRole("tracking_winger_oop", "Tracking Winger", "out_of_possession", [
      "AML",
      "AMR",
    ]),
    tacticRole("centre_forward_ip", "Centre Forward", "in_possession", ["ST"]),
    tacticRole("deep_lying_forward_ip", "Deep-Lying Forward", "in_possession", [
      "ST",
    ]),
    tacticRole(
      "central_outlet_centre_forward_oop",
      "Central Outlet Centre Forward",
      "out_of_possession",
      ["ST"],
    ),
  ],
};

function tacticRole(
  roleId: string,
  displayName: string,
  phase: TacticRoleOption["phase"],
  positionTags: string[],
): TacticRoleOption {
  return { roleId, displayName, phase, positionTags };
}

let managedClub: ManagedClubStatus = { ...DEFAULT_MANAGED_CLUB };
let availableClubs: ManagedClubOption[] = [];
let managedClubOptionsError: Error | null = null;
let managedClubSaveCalls = 0;
let lastManagedClubSaveArgs: { clubName: unknown; clubUid: unknown } | null =
  null;
let onManagedClubSaveCall: (() => void) | undefined;
let managedClubSavePending = false;
let pendingManagedClubSave: {
  result: ManagedClubStatus;
  resolve: (result: ManagedClubStatus) => void;
} | null = null;
const tacticStore = new Map<string, PlannerTactic>([
  [`1:save-token-1`, cloneTactic(DEFAULT_TACTIC)],
]);
let tacticReadCalls: Array<{ saveId: number; contextToken: string }> = [];
let tacticOptionsReadCalls: Array<{ saveId: number; contextToken: string }> =
  [];
let tacticSaveCalls: Array<{ saveId: number; contextToken: string }> = [];
let recruitmentScope: RecruitmentFilter[] = [];
let recruitmentScopeSaveCalls: RecruitmentFilter[][] = [];
let depth: PlannerDepth = buildDefaultDepth();
let depthError: string | null = null;
let roleReference: PlannerRoleReference = buildDefaultRoleReference();
let roleReferenceError: string | null = null;
let roleReferenceCalls: Array<{
  phase: PlannerRoleReferencePhase;
  scoreBasis: PlannerRoleReferenceScoreBasis;
}> = [];
let depthFetchCount = 0;
let tacticSaveError: string | null = null;
let slotCandidates: PlannerSlotCandidate[] = [];
let unassignedPlayers: PlannerUnassignedPlayer[] = [];
let loanCandidates: PlannerLoanCandidate[] = [];
const DEFAULT_DEVELOPMENT: PlannerDevelopment = {
  optimizeFor: "strongest",
  maxAge: 23,
  players: [],
};
let development: PlannerDevelopment = { ...DEFAULT_DEVELOPMENT };
let assignmentError: string | null = null;
let clearAllError: string | null = null;
let clearAllPending = false;
let clearAllCalls = 0;
let slotCandidateFetchCount = 0;
let optimizeDepth: PlannerDepth | null = null;
let optimizeError: string | null = null;
let optimizePending = false;
let optimizeCalls = 0;
let lastOptimizeArgs: unknown;
let teamSaveError: string | null = null;
let teamSavePending = false;
let teamRemovalImpactOverride: PlannerTeamRemovalImpact[] | null = null;
let teamRemovalImpactPending = false;
let pendingTeamRemovalImpact: (() => void) | null = null;
type TeamSaveInput = {
  team: PlannerTeam;
  displayName: string;
  maxAge: number | null;
};

let teamSaveCalls: Array<{
  teams: TeamSaveInput[];
  confirmPopulatedRemoval: boolean;
}> = [];
let pendingPlannerTeamSave: {
  teams: TeamSaveInput[];
  confirmPopulatedRemoval: boolean;
  resolve: (depth: PlannerDepth) => void;
} | null = null;

function ordinalStringLabel(stringOrder: number): string {
  const number = stringOrder + 1;
  const suffix =
    number % 100 >= 11 && number % 100 <= 13
      ? "th"
      : number % 10 === 1
        ? "st"
        : number % 10 === 2
          ? "nd"
          : number % 10 === 3
            ? "rd"
            : "th";
  return `${number}${suffix} string`;
}

function cloneTactic(value: PlannerTactic): PlannerTactic {
  return {
    lanes: value.lanes.map((lane) => ({
      ...lane,
      customMetricKeys: [...lane.customMetricKeys],
      recruitmentFilters: structuredClone(lane.recruitmentFilters),
    })),
  };
}

function cloneDepth(value: PlannerDepth): PlannerDepth {
  return {
    tactic: cloneTactic(value.tactic),
    teams: value.teams.map((team) => ({
      team: team.team,
      displayName: team.displayName,
      maxAge: team.maxAge,
      strings: team.strings.map((plannerString) => ({
        id: plannerString.id,
        stringOrder: plannerString.stringOrder,
        displayName: plannerString.displayName,
        assignments: plannerString.assignments.map((assignment) => ({
          ...assignment,
        })),
      })),
    })),
    ...(value.starterComparison
      ? { starterComparison: { ...value.starterComparison } }
      : {}),
  };
}

function cloneRoleReference(value: PlannerRoleReference): PlannerRoleReference {
  return {
    lanes: value.lanes.map((lane) => ({
      laneId: lane.laneId,
      players: lane.players.map((player) => ({ ...player })),
    })),
    noEligible: value.noEligible.map((player) => ({ ...player })),
  };
}

function buildDefaultRoleReference(): PlannerRoleReference {
  return {
    lanes: DEFAULT_TACTIC.lanes.map((lane) => ({
      laneId: lane.laneId,
      players:
        lane.laneId === "goalkeeper"
          ? [
              {
                playerUid: 42,
                name: "Alex Scout",
                currentScore: 80,
                potentialScore: 90,
              },
            ]
          : [],
    })),
    noEligible: [],
  };
}

function cloneSlotCandidates(value: PlannerSlotCandidate[]) {
  return value.map((candidate) => ({
    ...candidate,
    assignmentLocation: candidate.assignmentLocation
      ? { ...candidate.assignmentLocation }
      : null,
  }));
}

/** The strings a team starts with: the senior squad's fixed three, or one. */
function defaultStringNames(team: PlannerTeam): string[] {
  return team === "senior"
    ? ["Starter", "Backup", "Rotation"]
    : [ordinalStringLabel(0)];
}

function buildDefaultDepth(): PlannerDepth {
  const displayNames = {
    senior: "Senior",
    reserves: "Reserves",
    youth: "Youth",
  } as const;
  // Each team's first string keeps IDs 1 to 3; the senior Backup and Rotation
  // follow as 4 and 5.
  let laterStringId = PLANNER_TEAMS.length + 1;
  return {
    tactic: cloneTactic(DEFAULT_TACTIC),
    teams: PLANNER_TEAMS.map((team, index) => ({
      team,
      displayName: displayNames[team],
      maxAge: PLANNER_TEAM_DEFAULT_MAX_AGE[team],
      strings: defaultStringNames(team).map((displayName, stringOrder) => ({
        id: stringOrder === 0 ? index + 1 : laterStringId++,
        stringOrder,
        displayName,
        assignments: [],
      })),
    })),
  };
}

function plannerContextKey(saveId: number, contextToken: string) {
  return `${saveId}:${contextToken}`;
}

function validatePlannerTacticContext(args: unknown): {
  saveId: number;
  contextToken: string;
} {
  if (
    typeof args !== "object" ||
    args === null ||
    !("saveId" in args) ||
    !("contextToken" in args) ||
    typeof (args as { saveId: unknown }).saveId !== "number" ||
    typeof (args as { contextToken: unknown }).contextToken !== "string"
  ) {
    throw new Error("Invalid planner tactic request");
  }
  return {
    saveId: (args as { saveId: number }).saveId,
    contextToken: (args as { contextToken: string }).contextToken,
  };
}

function ensurePlannerSaveContext(saveId: number, contextToken: string) {
  const save = resolveListSavesIpcMock().find(
    (candidate) => candidate.id === saveId,
  );
  if (!save) {
    throw new Error(`Save ${saveId} not found`);
  }
  if (save.contextToken !== contextToken) {
    throw new Error("Save changed or no longer exists");
  }
}

export function resetPlannerIpcMock() {
  development = { ...DEFAULT_DEVELOPMENT };
  managedClub = { ...DEFAULT_MANAGED_CLUB };
  availableClubs = [];
  managedClubOptionsError = null;
  managedClubSaveCalls = 0;
  lastManagedClubSaveArgs = null;
  onManagedClubSaveCall = undefined;
  managedClubSavePending = false;
  pendingManagedClubSave = null;
  tacticStore.clear();
  tacticStore.set(`1:save-token-1`, cloneTactic(DEFAULT_TACTIC));
  tacticReadCalls = [];
  tacticOptionsReadCalls = [];
  tacticSaveCalls = [];
  recruitmentScope = [];
  recruitmentScopeSaveCalls = [];
  depth = buildDefaultDepth();
  depthError = null;
  roleReference = buildDefaultRoleReference();
  roleReferenceError = null;
  roleReferenceCalls = [];
  depthFetchCount = 0;
  tacticSaveError = null;
  slotCandidates = [];
  unassignedPlayers = [];
  loanCandidates = [];
  assignmentError = null;
  clearAllError = null;
  clearAllPending = false;
  clearAllCalls = 0;
  slotCandidateFetchCount = 0;
  optimizeDepth = null;
  optimizeError = null;
  optimizePending = false;
  optimizeCalls = 0;
  lastOptimizeArgs = undefined;
  teamSaveError = null;
  teamSavePending = false;
  pendingPlannerTeamSave = null;
  teamRemovalImpactOverride = null;
  teamRemovalImpactPending = false;
  pendingTeamRemovalImpact = null;
  teamSaveCalls = [];
}

export function setPlannerAvailableClubs(clubs: ManagedClubOption[]) {
  availableClubs = clubs.map((club) => ({ ...club }));
}

export function setManagedClubOptionsError(message: string | null) {
  managedClubOptionsError = message ? new Error(message) : null;
}

export function setManagedClubIpcMock(status: ManagedClubStatus) {
  managedClub = { ...status };
}

export function setManagedClubSavePending(pending: boolean) {
  managedClubSavePending = pending;
}

export function resolvePendingManagedClubSave() {
  const pending = pendingManagedClubSave;
  if (!pending) {
    throw new Error("No managed-club save is pending");
  }
  pendingManagedClubSave = null;
  pending.resolve(pending.result);
}

export function resolveManagedClubIpcMock(): ManagedClubStatus {
  return { ...managedClub };
}

export function getManagedClubSaveCalls() {
  return managedClubSaveCalls;
}

export function getLastManagedClubSaveArgs() {
  return lastManagedClubSaveArgs;
}

export function observeManagedClubSaveCall(observer: (() => void) | undefined) {
  onManagedClubSaveCall = observer;
}

export function resolveManagedClubOptionsIpcMock() {
  if (managedClubOptionsError) {
    throw managedClubOptionsError;
  }
  return availableClubs.map((club) => ({ ...club }));
}

export function resolvePlannerTacticIpcMock(args?: unknown) {
  if (args !== undefined) {
    const { saveId, contextToken } = validatePlannerTacticContext(args);
    tacticReadCalls.push({ saveId, contextToken });
    ensurePlannerSaveContext(saveId, contextToken);
    const key = plannerContextKey(saveId, contextToken);
    const stored = tacticStore.get(key);
    if (stored) {
      return cloneTactic(stored);
    }
    return cloneTactic(DEFAULT_TACTIC);
  }
  return cloneTactic(tacticStore.get(`1:save-token-1`) ?? DEFAULT_TACTIC);
}

export function resolveRecruitmentScopeIpcMock(args: unknown) {
  const { saveId, contextToken } = validatePlannerTacticContext(args);
  ensurePlannerSaveContext(saveId, contextToken);
  return recruitmentScope.map((filter) => ({ ...filter }));
}

export function resolveSaveRecruitmentScopeIpcMock(args: unknown) {
  const { saveId, contextToken } = validatePlannerTacticContext(args);
  ensurePlannerSaveContext(saveId, contextToken);
  const { filters } = args as { filters: RecruitmentFilter[] };
  recruitmentScopeSaveCalls.push(filters.map((filter) => ({ ...filter })));
  recruitmentScope = filters.map((filter) => ({ ...filter }));
  return null;
}

export function setRecruitmentScopeIpcMock(filters: RecruitmentFilter[]) {
  recruitmentScope = filters.map((filter) => ({ ...filter }));
}

export function getRecruitmentScopeSaveCalls() {
  return recruitmentScopeSaveCalls.map((filters) => [...filters]);
}

export function getPlannerTacticIpcMockCalls() {
  return tacticReadCalls.map((call) => ({ ...call }));
}

export function getPlannerTacticOptionsIpcMockCalls() {
  return tacticOptionsReadCalls.map((call) => ({ ...call }));
}

export function getPlannerTacticSaveIpcMockCalls() {
  return tacticSaveCalls.map((call) => ({ ...call }));
}

export function setPlannerTacticIpcMock(value: PlannerTactic) {
  tacticStore.set(`1:save-token-1`, cloneTactic(value));
}

export function setPlannerTacticForContext(
  context: { saveId: number; contextToken: string },
  value: PlannerTactic,
) {
  tacticStore.set(
    plannerContextKey(context.saveId, context.contextToken),
    cloneTactic(value),
  );
}

export function setPlannerRoleReference(value: PlannerRoleReference) {
  roleReference = cloneRoleReference(value);
}

export function setPlannerRoleReferenceError(message: string | null) {
  roleReferenceError = message;
}

export function getPlannerRoleReferenceCalls() {
  return roleReferenceCalls.map((call) => ({ ...call }));
}

export function resolvePlannerRoleReferenceIpcMock(args: unknown) {
  if (
    typeof args !== "object" ||
    args === null ||
    !("phase" in args) ||
    !("scoreBasis" in args) ||
    (args.phase !== "in_possession" && args.phase !== "out_of_possession") ||
    (args.scoreBasis !== "current" && args.scoreBasis !== "potential")
  ) {
    throw new Error("Invalid planner role reference request");
  }
  roleReferenceCalls.push({
    phase: args.phase,
    scoreBasis: args.scoreBasis,
  });
  if (roleReferenceError) {
    throw roleReferenceError;
  }
  return cloneRoleReference(roleReference);
}

export function resolvePlannerTacticOptionsIpcMock(args?: unknown) {
  if (args !== undefined) {
    const { saveId, contextToken } = validatePlannerTacticContext(args);
    tacticOptionsReadCalls.push({ saveId, contextToken });
    ensurePlannerSaveContext(saveId, contextToken);
  }
  return {
    placements: [...DEFAULT_TACTIC_OPTIONS.placements],
    roles: [...DEFAULT_TACTIC_OPTIONS.roles],
  };
}

export function resolvePlannerDepthIpcMock(): PlannerDepth {
  depthFetchCount += 1;
  if (depthError) throw new Error(depthError);
  return cloneDepth(depth);
}

export function getPlannerDepthIpcMockCalls() {
  return depthFetchCount;
}

export function setPlannerDepthIpcMock(value: PlannerDepth) {
  depth = cloneDepth(value);
}

export function setPlannerDepthError(message: string | null) {
  depthError = message;
}

export function setPlannerSlotCandidates(value: PlannerSlotCandidate[]) {
  slotCandidates = cloneSlotCandidates(value);
}

export function setPlannerAssignmentError(message: string | null) {
  assignmentError = message;
}

export function setPlannerClearAllError(message: string | null) {
  clearAllError = message;
}

export function setPlannerClearAllPending(value: boolean) {
  clearAllPending = value;
}

export function getPlannerClearAllIpcMockCalls() {
  return clearAllCalls;
}

export function getPlannerSlotCandidateFetchCount() {
  return slotCandidateFetchCount;
}

export function setPlannerOptimizeDepth(value: PlannerDepth | null) {
  optimizeDepth = value ? cloneDepth(value) : null;
}

export function setPlannerOptimizeError(message: string | null) {
  optimizeError = message;
}

export function setPlannerOptimizePending(value: boolean) {
  optimizePending = value;
}

export function setPlannerTeamSaveError(message: string | null) {
  teamSaveError = message;
}

export function setPlannerTeamSavePending(value: boolean) {
  teamSavePending = value;
}

export function setPlannerTeamRemovalImpacts(
  impacts: PlannerTeamRemovalImpact[] | null,
) {
  teamRemovalImpactOverride = impacts;
}

export function setPlannerTeamRemovalImpactPending(value: boolean) {
  teamRemovalImpactPending = value;
}

export function resolvePendingPlannerTeamRemovalImpact() {
  if (!pendingTeamRemovalImpact) {
    throw new Error("No planner team removal impact request is pending");
  }
  const resolve = pendingTeamRemovalImpact;
  pendingTeamRemovalImpact = null;
  teamRemovalImpactPending = false;
  resolve();
}

export function getPlannerTeamSaveIpcMockCalls() {
  return teamSaveCalls.map((call) => ({
    teams: call.teams.map((team) => ({ ...team })),
    confirmPopulatedRemoval: call.confirmPopulatedRemoval,
  }));
}

export function getPlannerOptimizeIpcMockCalls() {
  return optimizeCalls;
}

export function getLastPlannerOptimizeArgs() {
  return lastOptimizeArgs;
}

export function resolvePlannerSlotCandidatesIpcMock(args: unknown) {
  slotCandidateFetchCount += 1;
  const search =
    typeof args === "object" &&
    args !== null &&
    "search" in args &&
    typeof args.search === "string"
      ? args.search.trim().toLowerCase()
      : "";
  return cloneSlotCandidates(
    slotCandidates
      .filter((candidate) => candidate.name.toLowerCase().includes(search))
      .map((candidate) => ({
        ...candidate,
        assignmentLocation: assignmentLocation(candidate.playerUid),
      })),
  );
}

function assignmentLocation(playerUid: number) {
  for (const team of depth.teams) {
    for (const plannerString of team.strings) {
      const assignment = plannerString.assignments.find(
        (candidate) => candidate.playerUid === playerUid,
      );
      if (assignment) {
        return {
          team: team.team,
          stringId: plannerString.id,
          stringName: plannerString.displayName,
          laneId: assignment.laneId,
        };
      }
    }
  }
  return null;
}

type PlannerAssignmentIpcArgs = {
  stringId: number;
  laneId: string;
  playerUid: number;
};

type PlannerSlotIpcArgs = {
  stringId: number;
  laneId: string;
};

function plannerSlotArgs(args: unknown): PlannerSlotIpcArgs {
  if (
    typeof args !== "object" ||
    args === null ||
    !("stringId" in args) ||
    !("laneId" in args) ||
    typeof args.stringId !== "number" ||
    typeof args.laneId !== "string"
  ) {
    throw new Error("Invalid planner slot");
  }
  return { stringId: args.stringId, laneId: args.laneId };
}

function plannerAssignmentArgs(args: unknown): PlannerAssignmentIpcArgs {
  if (
    typeof args !== "object" ||
    args === null ||
    !("stringId" in args) ||
    !("laneId" in args) ||
    !("playerUid" in args) ||
    typeof args.stringId !== "number" ||
    typeof args.laneId !== "string" ||
    typeof args.playerUid !== "number"
  ) {
    throw new Error("Invalid planner assignment");
  }
  return {
    stringId: args.stringId,
    laneId: args.laneId,
    playerUid: args.playerUid,
  };
}

function resolvePlannerAssignmentIpcMock(args: unknown, move: boolean) {
  if (assignmentError) {
    throw assignmentError;
  }
  const { stringId, laneId, playerUid } = plannerAssignmentArgs(args);
  const target = depth.teams
    .flatMap((team) => team.strings)
    .find((plannerString) => plannerString.id === stringId);
  if (!target) {
    throw new Error("Planner string not found");
  }
  const existing = depth.teams
    .flatMap((team) => team.strings)
    .flatMap((plannerString) => plannerString.assignments)
    .find((assignment) => assignment.playerUid === playerUid);
  if (existing && !move) {
    throw `Player ${playerUid} is already assigned`;
  }
  if (!existing && move) {
    throw `Player ${playerUid} is not assigned`;
  }
  if (existing) {
    for (const team of depth.teams) {
      for (const plannerString of team.strings) {
        plannerString.assignments = plannerString.assignments.filter(
          (assignment) => assignment.playerUid !== playerUid,
        );
      }
    }
  }
  const candidate = slotCandidates.find(
    (slotCandidate) => slotCandidate.playerUid === playerUid,
  );
  // The cell's player, if any, is left unassigned.
  target.assignments = target.assignments.filter(
    (assignment) => assignment.laneId !== laneId,
  );
  target.assignments.push({
    id: -playerUid,
    laneId,
    playerUid,
    lastKnownName: candidate?.name ?? `Player ${playerUid}`,
    currentName: candidate?.name ?? `Player ${playerUid}`,
    state: "resolved",
    age: null,
    pinned: true,
    overAge: false,
    outOfPosition: false,
    combinedScore: candidate?.combinedScore ?? null,
    expectedCombinedScore: null,
    potentialCombinedScore: null,
  });
  return cloneDepth(depth);
}

export function resolveAssignPlannerPlayerIpcMock(args: unknown) {
  return resolvePlannerAssignmentIpcMock(args, false);
}

export function resolveMovePlannerPlayerIpcMock(args: unknown) {
  return resolvePlannerAssignmentIpcMock(args, true);
}

export function resolveClearPlannerAssignmentIpcMock(args: unknown) {
  if (assignmentError) {
    throw assignmentError;
  }
  const { stringId, laneId } = plannerSlotArgs(args);
  const target = depth.teams
    .flatMap((team) => team.strings)
    .find((plannerString) => plannerString.id === stringId);
  if (!target) {
    throw new Error("Planner string not found");
  }
  target.assignments = target.assignments.filter(
    (assignment) => assignment.laneId !== laneId,
  );
  return cloneDepth(depth);
}

export function setPlannerUnassignedPlayersIpcMock(
  players: PlannerUnassignedPlayer[],
) {
  unassignedPlayers = players.map((player) => ({ ...player }));
}

export function resolvePlannerUnassignedPlayersIpcMock() {
  return unassignedPlayers.map((player) => ({ ...player }));
}

export function setPlannerLoanCandidatesIpcMock(
  candidates: PlannerLoanCandidate[],
) {
  loanCandidates = candidates.map((candidate) => ({ ...candidate }));
}

export function resolvePlannerLoanCandidatesIpcMock() {
  return loanCandidates.map((candidate) => ({ ...candidate }));
}

export function setPlannerDevelopmentIpcMock(next: PlannerDevelopment) {
  development = structuredClone(next);
}

export function resolvePlannerDevelopmentIpcMock() {
  return structuredClone(development);
}

export function resolveSetPlannerOptimizeForIpcMock(args: unknown) {
  if (
    typeof args !== "object" ||
    args === null ||
    !("optimizeFor" in args) ||
    (args.optimizeFor !== "strongest" && args.optimizeFor !== "development")
  ) {
    throw new Error("Invalid Optimize goal");
  }
  development = { ...development, optimizeFor: args.optimizeFor };
  return null;
}

export function resolveSetPlannerAssignmentPinnedIpcMock(args: unknown) {
  if (assignmentError) {
    throw assignmentError;
  }
  const { stringId, laneId } = plannerSlotArgs(args);
  const assignment = depth.teams
    .flatMap((team) => team.strings)
    .find((plannerString) => plannerString.id === stringId)
    ?.assignments.find((candidate) => candidate.laneId === laneId);
  if (
    !assignment ||
    typeof args !== "object" ||
    args === null ||
    !("pinned" in args) ||
    typeof args.pinned !== "boolean"
  ) {
    throw new Error("Planner cell is empty");
  }
  assignment.pinned = args.pinned;
  return cloneDepth(depth);
}

export function resolveClearPlannerDepthIpcMock(args: unknown) {
  clearAllCalls += 1;
  if (
    typeof args !== "object" ||
    args === null ||
    !("confirmed" in args) ||
    typeof args.confirmed !== "boolean"
  ) {
    throw new Error("Invalid planner clear request");
  }
  if (!args.confirmed) {
    throw new Error("Clearing all squads requires confirmation");
  }
  if (clearAllError) {
    throw clearAllError;
  }
  if (clearAllPending) {
    return new Promise<PlannerDepth>(() => {});
  }
  depth.teams = depth.teams.map((team) => ({
    ...team,
    strings: team.strings.map((plannerString) => ({
      ...plannerString,
      assignments: [],
    })),
  }));
  return cloneDepth(depth);
}

export function resolveOptimizePlannerDepthIpcMock(args: unknown) {
  optimizeCalls += 1;
  lastOptimizeArgs = args;
  if (optimizeError) {
    throw optimizeError;
  }
  if (optimizePending) {
    return new Promise<PlannerDepth>(() => {});
  }
  if (optimizeDepth) {
    // The comparison belongs to the Optimize result, not to the board.
    const { starterComparison, ...board } = cloneDepth(optimizeDepth);
    depth = board;
    return {
      ...cloneDepth(board),
      starterComparison: starterComparison ?? null,
    };
  }
  return cloneDepth(depth);
}

export function resolvePlannerTeamRemovalImpactsIpcMock(args: unknown) {
  if (
    typeof args !== "object" ||
    args === null ||
    !("teams" in args) ||
    !Array.isArray(args.teams)
  ) {
    throw new Error("Invalid planner team settings");
  }
  const impacts = teamRemovalImpactOverride
    ? teamRemovalImpactOverride.map((impact) => ({
        ...impact,
        staffingTargets: [...impact.staffingTargets],
      }))
    : removalImpactsForTeams({ teams: args.teams });
  if (teamRemovalImpactPending) {
    return new Promise<PlannerTeamRemovalImpact[]>((resolve) => {
      pendingTeamRemovalImpact = () => resolve(impacts);
    });
  }
  return impacts;
}

function removalImpactsForTeams(args: { teams: unknown[] }) {
  const included = new Set(
    args.teams
      .filter(
        (team): team is { team: PlannerTeam } =>
          typeof team === "object" &&
          team !== null &&
          "team" in team &&
          typeof team.team === "string" &&
          PLANNER_TEAMS.includes(team.team as PlannerTeam),
      )
      .map((team) => team.team),
  );
  return depth.teams
    .filter((team) => !included.has(team.team))
    .map(
      (team): PlannerTeamRemovalImpact => ({
        team: team.team,
        displayName: team.displayName,
        assignmentCount: team.strings.reduce(
          (count, plannerString) => count + plannerString.assignments.length,
          0,
        ),
        staffingTargets: [],
      }),
    );
}

export function resolveSavePlannerTeamsIpcMock(args: unknown) {
  if (
    typeof args !== "object" ||
    args === null ||
    !("teams" in args) ||
    !("confirmPopulatedRemoval" in args) ||
    !Array.isArray(args.teams) ||
    typeof args.confirmPopulatedRemoval !== "boolean"
  ) {
    throw new Error("Invalid planner team settings");
  }
  const teams = args.teams as Array<{
    team: unknown;
    displayName: unknown;
    maxAge: unknown;
  }>;
  if (teams.length < 1 || teams.length > PLANNER_TEAMS.length) {
    throw new Error("Planner configuration must contain one to three teams");
  }
  const inputs = teams.map((team) => {
    if (
      typeof team.team !== "string" ||
      !PLANNER_TEAMS.includes(team.team as PlannerTeam) ||
      typeof team.displayName !== "string" ||
      (team.maxAge !== null && typeof team.maxAge !== "number")
    ) {
      throw new Error("Invalid planner team settings");
    }
    return {
      team: team.team as PlannerTeam,
      displayName: team.displayName.trim(),
      maxAge: team.maxAge as number | null,
    };
  });
  teamSaveCalls.push({
    teams: inputs,
    confirmPopulatedRemoval: args.confirmPopulatedRemoval,
  });
  if (teamSaveError) {
    throw teamSaveError;
  }
  if (teamSavePending) {
    return new Promise<PlannerDepth>((resolve) => {
      pendingPlannerTeamSave = {
        teams: inputs,
        confirmPopulatedRemoval: args.confirmPopulatedRemoval as boolean,
        resolve,
      };
    });
  }

  return applyPlannerTeamSave(inputs, args.confirmPopulatedRemoval);
}

export function resolvePendingPlannerTeamSaveIpcMock() {
  const pending = pendingPlannerTeamSave;
  if (!pending) {
    return;
  }
  pendingPlannerTeamSave = null;
  pending.resolve(
    applyPlannerTeamSave(pending.teams, pending.confirmPopulatedRemoval),
  );
}

function applyPlannerTeamSave(
  inputs: TeamSaveInput[],
  confirmPopulatedRemoval: boolean,
) {
  const removedPopulatedTeams = depth.teams.filter(
    (team) =>
      !inputs.some((input) => input.team === team.team) &&
      team.strings.some(
        (plannerString) => plannerString.assignments.length > 0,
      ),
  );
  if (removedPopulatedTeams.length > 0 && !confirmPopulatedRemoval) {
    throw `Removing populated planner teams requires confirmation: ${removedPopulatedTeams
      .map((team) => team.displayName)
      .join(", ")}`;
  }

  let nextStringId =
    Math.max(
      0,
      ...depth.teams.flatMap((candidate) =>
        candidate.strings.map((plannerString) => plannerString.id),
      ),
    ) + 1;
  // A kept team keeps its strings; a restored one starts with its defaults.
  depth.teams = PLANNER_TEAMS.flatMap((team) => {
    const input = inputs.find((candidate) => candidate.team === team);
    if (!input) {
      return [];
    }
    const current = depth.teams.find((candidate) => candidate.team === team);
    return [
      {
        team,
        displayName: input.displayName,
        maxAge: input.maxAge,
        strings:
          current?.strings ??
          defaultStringNames(team).map((displayName, stringOrder) => ({
            id: nextStringId++,
            stringOrder,
            displayName,
            assignments: [],
          })),
      },
    ];
  });
  return cloneDepth(depth);
}

export function setPlannerTacticSaveError(message: string | null) {
  tacticSaveError = message;
}

export function resolveSavePlannerTacticIpcMock(args: unknown) {
  if (tacticSaveError) {
    throw tacticSaveError;
  }
  const record = args as {
    saveId?: unknown;
    contextToken?: unknown;
    tactic?: PlannerTactic;
  };
  const { saveId, contextToken } = validatePlannerTacticContext(args);
  tacticSaveCalls.push({ saveId, contextToken });
  ensurePlannerSaveContext(saveId, contextToken);
  if (!record.tactic) {
    throw new Error("Tactic is required");
  }
  const key = plannerContextKey(saveId, contextToken);
  const next = cloneTactic(record.tactic);
  tacticStore.set(key, next);
  return cloneTactic(next);
}

export function resolveSetManagedClubIpcMock(
  args: unknown,
): ManagedClubStatus | Promise<ManagedClubStatus> {
  managedClubSaveCalls += 1;
  onManagedClubSaveCall?.();
  const record = args as { clubName?: unknown; clubUid?: unknown };
  lastManagedClubSaveArgs = {
    clubName: record.clubName,
    clubUid: record.clubUid,
  };
  const clubName = record.clubName;
  if (typeof clubName !== "string" || !clubName.trim()) {
    throw new Error("Managed club must not be empty");
  }
  const normalized = clubName.trim();
  const option = availableClubs.find(
    (club) => club.clubName === normalized && club.clubUid === record.clubUid,
  );
  const isLegacyMissingSelection =
    record.clubUid === null &&
    !availableClubs.some((club) => club.clubName === normalized);
  if (!option && !isLegacyMissingSelection) {
    throw new Error("Managed club identity does not match an available option");
  }
  const result: ManagedClubStatus = {
    clubName: normalized,
    clubUid: option ? option.clubUid : null,
    status: option ? "available" : "missing",
    unclassifiedPlayerCount: 0,
  };
  if (managedClubSavePending) {
    return new Promise<ManagedClubStatus>((resolve) => {
      pendingManagedClubSave = { result, resolve };
    });
  }
  managedClub = result;
  return resolveManagedClubIpcMock();
}

// Existing route tests use this setup helper to seed the selected club. The
// attached-source input is intentionally ignored because membership is now
// derived from the latest snapshot.
export function resolveSavePlannerClubFamilyIpcMock(args: unknown) {
  const primaryClub = (args as { primaryClub?: ManagedClubOption }).primaryClub;
  if (!primaryClub) {
    throw new Error("Managed club option is required");
  }
  managedClub = {
    clubName: primaryClub.clubName,
    clubUid: primaryClub.clubUid,
    status: "available",
    unclassifiedPlayerCount: 0,
  };
  return resolveManagedClubIpcMock();
}
