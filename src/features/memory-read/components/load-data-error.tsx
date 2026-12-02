import { TauriCommandError } from "@/lib/tauri-client";

export function loadDataErrorCopy(error: Error) {
  if (error instanceof TauriCommandError) {
    if (error.phase === "scan") {
      switch (error.kind) {
        case "unsupportedPlatform":
          return {
            title: "Windows required",
            body: "FM27 memory read is only supported on Windows. Run the app on your Windows host to load data.",
          };
        case "missing":
          return {
            title: "Bridge not detected",
            body: "Football Manager 27 must be running on Windows with the FmDataBridge plugin installed before Load Data can scan players.",
          };
        case "timeout":
          // The scan never finished: FM27 is closed or at its start screen,
          // the plugin is missing, or the scan outran the wait.
          return {
            title: "Football Manager did not answer",
            body: "Open your save in FM27 with the bridge plugin installed (Settings, Bridge), then use Load Data again.",
          };
        case "unsupportedVersion":
          return {
            title: "Bridge plugin out of date",
            body: "Update the plugin under Settings, Bridge, restart FM27, then use Load Data again.",
          };
        default:
          return {
            title: "Scan failed",
            body: error.message,
          };
      }
    }

    if (error.phase === "ingest") {
      return {
        title: "Ingest failed",
        body: error.message,
      };
    }
  }

  return {
    title: "Could not load data",
    body: error.message,
  };
}
