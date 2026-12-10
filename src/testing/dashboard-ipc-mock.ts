import type {
  DashboardExpiringContracts,
  DashboardFmShortlist,
  DashboardProspects,
  DashboardSignings,
  DashboardSigningsRequest,
} from "@/features/dashboard/types/dashboard";

type SigningsResolver = (
  request: DashboardSigningsRequest,
) => DashboardSignings | null;

const NO_CONTRACTS: DashboardExpiringContracts = {
  windowMonths: 12,
  total: 0,
  players: [],
};
const NO_PROSPECTS: DashboardProspects = {
  players: [],
  youthXi: [],
  maxAge: 23,
};

let signingsResolver: SigningsResolver = () => null;
let signingsRequests: DashboardSigningsRequest[] = [];
let signingsError: string | null = null;
let expiringContracts: DashboardExpiringContracts | null = NO_CONTRACTS;
let prospects: DashboardProspects | null = NO_PROSPECTS;
let fmShortlist: DashboardFmShortlist | Error = new Error(
  "no FM shortlist set",
);
let fmShortlistRequests: DashboardSigningsRequest[] = [];

export function resetDashboardIpcMock() {
  signingsResolver = () => null;
  signingsRequests = [];
  signingsError = null;
  fmShortlist = new Error("no FM shortlist set");
  fmShortlistRequests = [];
  expiringContracts = NO_CONTRACTS;
  prospects = NO_PROSPECTS;
}

/** Answers every later `get_dashboard_signings` from the request it receives. */
export function setDashboardSigningsIpcMock(resolver: SigningsResolver) {
  signingsResolver = resolver;
}

export function setDashboardSigningsIpcMockError(message: string | null) {
  signingsError = message;
}

export function getDashboardSigningsIpcRequests() {
  return signingsRequests;
}

export function setDashboardExpiringContractsIpcMock(
  contracts: DashboardExpiringContracts | null,
) {
  expiringContracts = contracts;
}

export function setDashboardProspectsIpcMock(next: DashboardProspects | null) {
  prospects = next;
}

export function resolveDashboardSigningsIpcMock(args: unknown) {
  const request = args as DashboardSigningsRequest;
  signingsRequests.push({
    mode: request.mode,
    shortlistId: request.shortlistId ?? null,
    laneId: request.laneId ?? null,
    seasonStats: request.seasonStats,
    recruitmentScope: request.recruitmentScope,
    future: request.future,
  });
  if (signingsError !== null) {
    throw new Error(signingsError);
  }
  return signingsResolver(request);
}

/** What every later `send_dashboard_signings_to_fm` answers: the list FM holds, or its error. */
export function setDashboardFmShortlistIpcMock(
  next: DashboardFmShortlist | Error,
) {
  fmShortlist = next;
}

export function getDashboardFmShortlistIpcRequests() {
  return fmShortlistRequests;
}

export function resolveDashboardFmShortlistIpcMock(args: unknown) {
  const request = args as DashboardSigningsRequest;
  fmShortlistRequests.push({
    mode: request.mode,
    shortlistId: request.shortlistId ?? null,
    laneId: request.laneId ?? null,
    seasonStats: request.seasonStats,
    recruitmentScope: request.recruitmentScope,
    future: request.future,
  });
  if (fmShortlist instanceof Error) {
    throw fmShortlist;
  }
  return fmShortlist;
}

export function resolveDashboardExpiringContractsIpcMock() {
  return expiringContracts;
}

export function resolveDashboardProspectsIpcMock() {
  return prospects;
}
