import { invokeCommand } from "@/lib/tauri-client";
import type {
  DashboardFmShortlist,
  DashboardSigningsRequest,
} from "../types/dashboard";

/**
 * Creates a player shortlist in FM holding every recommended signing of the
 * request: the whole ranking, not only the cards a read returns.
 */
export function sendSigningsToFm(request: DashboardSigningsRequest) {
  return invokeCommand<DashboardFmShortlist>("send_dashboard_signings_to_fm", {
    mode: request.mode,
    shortlistId: request.shortlistId,
    laneId: request.laneId,
    seasonStats: request.seasonStats,
    recruitmentScope: request.recruitmentScope,
    future: request.future,
  });
}
