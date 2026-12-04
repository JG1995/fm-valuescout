import "@testing-library/jest-dom/vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import {
  resetGraphicsIpcMock,
  resolveGraphicsMutationIpcMock,
  resolveGraphicsStatusIpcMock,
} from "@/features/graphics/api/graphics-ipc-mock";
import {
  resetBridgeInstallIpcMock,
  resolveBridgeInstallStatusIpcMock,
  resolveInstallBridgePluginIpcMock,
  resolveRemoveBridgePluginIpcMock,
} from "@/features/memory-read/api/bridge-install-ipc-mock";
import {
  resolveBridgeStatusIpcMock,
  resolveBusyDumpRequest,
  resolveDumpRequestIpcMock,
  setBridgeStatusIpcMockMode,
  setDumpRequestIpcMockMode,
} from "@/features/memory-read/api/bridge-status-ipc-mock";
import { useOptimizeOptions } from "@/features/planner/stores/use-optimize-options";
import { usePlayerShortlistSelectionStore } from "@/stores/use-player-shortlist-selection-store";
import {
  defaultPlayerTableLayouts,
  usePlayerTableStore,
} from "@/stores/use-player-table-store";
import { useShortlistFilterStore } from "@/stores/use-shortlist-filter-store";
import {
  resetAcademyIpcMock,
  resolveAssignAcademyMemberIpcMock,
  resolveCreateAcademyClassIpcMock,
  resolveDeleteAcademyClassIpcMock,
  resolveGetAcademyClassIpcMock,
  resolveListAcademyCandidatesIpcMock,
  resolveListAcademyClassesIpcMock,
  resolveRemoveAcademyMemberIpcMock,
  resolveSetAcademyMemberOutcomeIpcMock,
} from "@/testing/academy-ipc-mock";
import {
  resetClubDnaIpcMock,
  resolveBusyClubDnaGetRequest,
  resolveBusyClubDnaRemoveRequest,
  resolveBusyClubDnaSetRequest,
  resolveClubDnaGetIpcMock,
  resolveClubDnaRemoveIpcMock,
  resolveClubDnaSetIpcMock,
} from "@/testing/club-dna-ipc-mock";
import {
  resetDashboardIpcMock,
  resolveDashboardExpiringContractsIpcMock,
  resolveDashboardFmShortlistIpcMock,
  resolveDashboardProspectsIpcMock,
  resolveDashboardSigningsIpcMock,
} from "@/testing/dashboard-ipc-mock";
import {
  resetManagedClubBoostIpcMock,
  resolveManagedClubBoostIpcMock,
} from "@/testing/managed-club-boost-ipc-mock";
import {
  resetPlayerMoneyballOverride,
  resolveGetMoneyballLeagueAdjustmentIpcMock,
  resolveGetPlayerMoneyballIpcMock,
  resolvePendingRefreshSeasonStats,
  resolveRefreshSeasonStatsIpcMock,
  resolveSetMoneyballLeagueAdjustmentIpcMock,
} from "@/testing/moneyball-ipc-mock";
import {
  resetPlannerIpcMock,
  resolveAssignPlannerPlayerIpcMock,
  resolveClearPlannerAssignmentIpcMock,
  resolveClearPlannerDepthIpcMock,
  resolveManagedClubIpcMock,
  resolveManagedClubOptionsIpcMock,
  resolveMovePlannerPlayerIpcMock,
  resolveOptimizePlannerDepthIpcMock,
  resolvePlannerDepthIpcMock,
  resolvePlannerDevelopmentIpcMock,
  resolvePlannerLoanCandidatesIpcMock,
  resolvePlannerRoleReferenceIpcMock,
  resolvePlannerSlotCandidatesIpcMock,
  resolvePlannerTacticIpcMock,
  resolvePlannerTacticOptionsIpcMock,
  resolvePlannerTeamRemovalImpactsIpcMock,
  resolvePlannerUnassignedPlayersIpcMock,
  resolveRecruitmentScopeIpcMock,
  resolveSavePlannerTacticIpcMock,
  resolveSavePlannerTeamsIpcMock,
  resolveSaveRecruitmentScopeIpcMock,
  resolveSetManagedClubIpcMock,
  resolveSetPlannerAssignmentPinnedIpcMock,
  resolveSetPlannerOptimizeForIpcMock,
} from "@/testing/planner-ipc-mock";
import {
  resetGetPlayerOverride,
  resolveBoostCurrentAbilityIpcMock,
  resolveBoostWonderkidMentalityIpcMock,
  resolveGetPlayerIpcMock,
  resolveSetPlayerHiddenInformationRevealedIpcMock,
} from "@/testing/player-ipc-mock";
import {
  resetSearchPlayersOverride,
  resolveSearchPlayersIpcMock,
  resolveSuggestPlayersIpcMock,
} from "@/testing/search-ipc-mock";
import {
  resetSnapshotIpcMock,
  resolveBusyLoadDataRequest,
  resolveBusySnapshotDateEditRequest,
  resolveBusySnapshotDeleteRequest,
  resolveCreateSaveIpcMock,
  resolveDeleteSaveIpcMock,
  resolveDeleteSnapshotIpcMock,
  resolveGetCurrentSnapshotIpcMock,
  resolveListSavesIpcMock,
  resolveListSnapshotsIpcMock,
  resolveLoadDataIpcMock,
  resolveRenameSaveIpcMock,
  resolveRenameSnapshotIpcMock,
  resolveSetActiveSaveIpcMock,
  resolveSetSaveFileLinkIpcMock,
  resolveSetSnapshotKeptIpcMock,
  resolveUpdateSnapshotDateIpcMock,
  setLoadDataIpcMockMode,
} from "@/testing/snapshot-ipc-mock";
import {
  resetSquadPlayersOverride,
  resolveSquadCurrentAbilityBoostIpcMock,
  resolveSquadPlayersIpcMock,
  resolveSquadWonderkidMentalityBoostIpcMock,
} from "@/testing/squad-ipc-mock";
import {
  resetStaffIpcMock,
  resolveBoostMyStaffCurrentAbilityIpcMock,
  resolveBoostStaffCurrentAbilityIpcMock,
  resolveGetStaffAssignmentTargetsIpcMock,
  resolveGetStaffIpcMock,
  resolveListMyStaffIpcMock,
  resolveOptimizeStaffAssignmentsIpcMock,
  resolveSaveStaffAssignmentTargetsIpcMock,
  resolveSearchStaffIpcMock,
  resolveSetStaffAssignmentSkipIpcMock,
} from "@/testing/staff-ipc-mock";

function registerIpcMocks() {
  mockIPC((cmd, args) => {
    if (cmd === "get_graphics_status") {
      return resolveGraphicsStatusIpcMock();
    }

    if (
      cmd === "choose_graphics_root" ||
      cmd === "clear_graphics_root" ||
      cmd === "rescan_graphics"
    ) {
      return resolveGraphicsMutationIpcMock(cmd);
    }

    if (cmd === "get_bridge_status") {
      return resolveBridgeStatusIpcMock();
    }

    if (cmd === "boost_managed_club") {
      return resolveManagedClubBoostIpcMock(args);
    }

    if (cmd === "request_player_dump") {
      return resolveDumpRequestIpcMock();
    }

    if (cmd === "list_saves") {
      return resolveListSavesIpcMock();
    }

    if (cmd === "create_save") {
      return resolveCreateSaveIpcMock(args);
    }

    if (cmd === "set_save_file_link") {
      return resolveSetSaveFileLinkIpcMock(args);
    }

    if (cmd === "rename_save") {
      return resolveRenameSaveIpcMock(args);
    }

    if (cmd === "set_active_save") {
      return resolveSetActiveSaveIpcMock(args);
    }

    if (cmd === "list_snapshots") {
      return resolveListSnapshotsIpcMock(args);
    }

    if (cmd === "rename_snapshot") {
      return resolveRenameSnapshotIpcMock(args);
    }
    if (cmd === "set_snapshot_kept") {
      return resolveSetSnapshotKeptIpcMock(args);
    }

    if (cmd === "delete_snapshot") {
      return resolveDeleteSnapshotIpcMock(args);
    }

    if (cmd === "update_snapshot_game_date") {
      return resolveUpdateSnapshotDateIpcMock(args);
    }

    if (cmd === "delete_save") {
      return resolveDeleteSaveIpcMock(args);
    }

    if (cmd === "get_current_snapshot") {
      return resolveGetCurrentSnapshotIpcMock();
    }

    if (cmd === "get_club_dna") {
      return resolveClubDnaGetIpcMock(args);
    }

    if (cmd === "set_club_dna") {
      return resolveClubDnaSetIpcMock(args);
    }

    if (cmd === "remove_club_dna") {
      return resolveClubDnaRemoveIpcMock(args);
    }

    if (cmd === "search_players") {
      return resolveSearchPlayersIpcMock(args);
    }

    if (cmd === "search_staff") {
      return resolveSearchStaffIpcMock(args);
    }

    if (cmd === "list_my_staff") {
      return resolveListMyStaffIpcMock(args);
    }

    if (cmd === "get_staff_assignment_targets") {
      return resolveGetStaffAssignmentTargetsIpcMock(args);
    }

    if (cmd === "save_staff_assignment_targets") {
      return resolveSaveStaffAssignmentTargetsIpcMock(args);
    }

    if (cmd === "optimize_staff_assignments") {
      return resolveOptimizeStaffAssignmentsIpcMock(args);
    }

    if (cmd === "set_staff_assignment_skip") {
      return resolveSetStaffAssignmentSkipIpcMock(args);
    }

    if (cmd === "get_staff") {
      return resolveGetStaffIpcMock(args);
    }

    if (cmd === "boost_staff_current_ability") {
      return resolveBoostStaffCurrentAbilityIpcMock(args);
    }

    if (cmd === "boost_my_staff_current_ability") {
      return resolveBoostMyStaffCurrentAbilityIpcMock(args);
    }

    if (cmd === "suggest_players") {
      return resolveSuggestPlayersIpcMock(args);
    }

    if (cmd === "get_player") {
      return resolveGetPlayerIpcMock(args);
    }

    if (cmd === "get_player_moneyball") {
      return resolveGetPlayerMoneyballIpcMock(args);
    }

    if (cmd === "refresh_season_stats") {
      return resolveRefreshSeasonStatsIpcMock(args);
    }

    if (cmd === "get_moneyball_league_adjustment") {
      return resolveGetMoneyballLeagueAdjustmentIpcMock();
    }

    if (cmd === "set_moneyball_league_adjustment") {
      return resolveSetMoneyballLeagueAdjustmentIpcMock(args);
    }

    if (cmd === "set_hidden_information_revealed") {
      return resolveSetPlayerHiddenInformationRevealedIpcMock(args);
    }

    if (cmd === "boost_current_ability") {
      return resolveBoostCurrentAbilityIpcMock(args);
    }

    if (cmd === "boost_wonderkid_mentality") {
      return resolveBoostWonderkidMentalityIpcMock(args);
    }

    if (cmd === "list_academy_classes") {
      return resolveListAcademyClassesIpcMock();
    }

    if (cmd === "create_academy_class") {
      return resolveCreateAcademyClassIpcMock(args);
    }

    if (cmd === "delete_academy_class") {
      return resolveDeleteAcademyClassIpcMock(args);
    }

    if (cmd === "get_academy_class") {
      return resolveGetAcademyClassIpcMock(args);
    }

    if (cmd === "list_academy_candidates") {
      return resolveListAcademyCandidatesIpcMock(args);
    }

    if (cmd === "assign_academy_member") {
      return resolveAssignAcademyMemberIpcMock(args);
    }

    if (cmd === "remove_academy_member") {
      return resolveRemoveAcademyMemberIpcMock(args);
    }

    if (cmd === "set_academy_member_outcome") {
      return resolveSetAcademyMemberOutcomeIpcMock(args);
    }

    if (cmd === "get_managed_club") {
      return resolveManagedClubIpcMock();
    }

    if (cmd === "get_dashboard_signings") {
      return resolveDashboardSigningsIpcMock(args);
    }

    if (cmd === "send_dashboard_signings_to_fm") {
      return resolveDashboardFmShortlistIpcMock(args);
    }

    if (cmd === "get_dashboard_expiring_contracts") {
      return resolveDashboardExpiringContractsIpcMock();
    }

    if (cmd === "get_dashboard_prospects") {
      return resolveDashboardProspectsIpcMock();
    }

    if (cmd === "list_squad_players") {
      return resolveSquadPlayersIpcMock(args);
    }

    if (cmd === "boost_squad_current_ability") {
      return resolveSquadCurrentAbilityBoostIpcMock(args);
    }

    if (cmd === "boost_squad_wonderkid_mentality") {
      return resolveSquadWonderkidMentalityBoostIpcMock(args);
    }

    if (cmd === "list_managed_club_options") {
      return resolveManagedClubOptionsIpcMock();
    }

    if (cmd === "set_managed_club") {
      return resolveSetManagedClubIpcMock(args);
    }

    if (cmd === "get_planner_team_removal_impacts") {
      return resolvePlannerTeamRemovalImpactsIpcMock(args);
    }

    if (cmd === "save_planner_teams") {
      return resolveSavePlannerTeamsIpcMock(args);
    }

    if (cmd === "get_planner_tactic") {
      return resolvePlannerTacticIpcMock(args);
    }

    if (cmd === "get_recruitment_scope") {
      return resolveRecruitmentScopeIpcMock(args);
    }

    if (cmd === "save_recruitment_scope") {
      return resolveSaveRecruitmentScopeIpcMock(args);
    }

    if (cmd === "get_planner_tactic_options") {
      return resolvePlannerTacticOptionsIpcMock(args);
    }

    if (cmd === "get_planner_depth") {
      return resolvePlannerDepthIpcMock();
    }

    if (cmd === "clear_planner_depth") {
      return resolveClearPlannerDepthIpcMock(args);
    }

    if (cmd === "optimize_planner_depth") {
      return resolveOptimizePlannerDepthIpcMock(args);
    }

    if (cmd === "get_planner_slot_candidates") {
      return resolvePlannerSlotCandidatesIpcMock(args);
    }

    if (cmd === "get_planner_role_reference") {
      return resolvePlannerRoleReferenceIpcMock(args);
    }

    if (cmd === "save_planner_tactic") {
      return resolveSavePlannerTacticIpcMock(args);
    }

    if (cmd === "assign_planner_player") {
      return resolveAssignPlannerPlayerIpcMock(args);
    }

    if (cmd === "clear_planner_assignment") {
      return resolveClearPlannerAssignmentIpcMock(args);
    }

    if (cmd === "set_planner_assignment_pinned") {
      return resolveSetPlannerAssignmentPinnedIpcMock(args);
    }

    if (cmd === "get_planner_unassigned_players") {
      return resolvePlannerUnassignedPlayersIpcMock();
    }

    if (cmd === "get_planner_loan_candidates") {
      return resolvePlannerLoanCandidatesIpcMock();
    }

    if (cmd === "get_planner_development") {
      return resolvePlannerDevelopmentIpcMock();
    }

    if (cmd === "set_planner_optimize_for") {
      return resolveSetPlannerOptimizeForIpcMock(args);
    }

    if (cmd === "move_planner_player") {
      return resolveMovePlannerPlayerIpcMock(args);
    }

    if (cmd === "load_data") {
      return resolveLoadDataIpcMock(args);
    }

    if (cmd === "get_bridge_install_status") {
      return resolveBridgeInstallStatusIpcMock();
    }

    if (cmd === "install_bridge_plugin") {
      return resolveInstallBridgePluginIpcMock();
    }

    if (cmd === "remove_bridge_plugin") {
      return resolveRemoveBridgePluginIpcMock();
    }

    throw new Error(`Unhandled IPC command: ${cmd}`);
  });
}

// jsdom has no layout; Chromium smoke tests verify scrolling geometry.
HTMLElement.prototype.scrollIntoView = vi.fn();
registerIpcMocks();

afterEach(() => {
  resolveBusyDumpRequest();
  resolveBusyLoadDataRequest();
  resolveBusySnapshotDeleteRequest();
  resolveBusySnapshotDateEditRequest();
  resolveBusyClubDnaGetRequest();
  resolveBusyClubDnaSetRequest();
  resolveBusyClubDnaRemoveRequest();
  resolvePendingRefreshSeasonStats();
  cleanup();
  clearMocks();
  setBridgeStatusIpcMockMode("ready");
  setDumpRequestIpcMockMode("success");
  setLoadDataIpcMockMode("success");
  resetBridgeInstallIpcMock();
  resetGraphicsIpcMock();
  resetSnapshotIpcMock();
  resetDashboardIpcMock();
  resetClubDnaIpcMock();
  resetSearchPlayersOverride();
  resetStaffIpcMock();
  resetSquadPlayersOverride();
  resetGetPlayerOverride();
  resetPlayerMoneyballOverride();
  resetManagedClubBoostIpcMock();
  resetPlannerIpcMock();
  useOptimizeOptions.setState({ positionFamiliarity: true });
  resetAcademyIpcMock();
  usePlayerTableStore.setState({ layouts: defaultPlayerTableLayouts() });
  usePlayerTableStore.persist.clearStorage();
  useShortlistFilterStore.getState().reset();
  usePlayerShortlistSelectionStore.getState().reset();
  registerIpcMocks();
});
