import type { InvokeArgs } from "@tauri-apps/api/core";

type ManagedClubBoostIpcArgs = {
  onProgress?: {
    onmessage?: (progress: Record<string, unknown>) => void;
  };
};

let calls: Array<InvokeArgs | undefined> = [];
let errorMessage: string | null = null;
let recoveryRequired = false;
let dynamicPaUnavailableReason: string | null = null;
let held: Promise<void> | null = null;

export function resetManagedClubBoostIpcMock() {
  calls = [];
  errorMessage = null;
  recoveryRequired = false;
  dynamicPaUnavailableReason = null;
  held = null;
}

export function setManagedClubBoostDynamicPaUnavailable(reason: string) {
  dynamicPaUnavailableReason = reason;
}

/** Holds the next run in its dynamic PA phase until the returned function is called. */
export function holdManagedClubBoostInDynamicPa() {
  let release = () => {};
  held = new Promise((resolve) => {
    release = resolve;
  });
  return release;
}

export function setManagedClubBoostError(message: string) {
  errorMessage = message;
}

export function setManagedClubBoostRecoveryRequired(value: boolean) {
  recoveryRequired = value;
}

export function getManagedClubBoostIpcMockCalls() {
  return calls;
}

export function resolveManagedClubBoostIpcMock(args: InvokeArgs | undefined) {
  if (!args || !("onProgress" in args)) {
    throw new Error("Managed club boost progress channel is required");
  }
  calls = [...calls, args];
  if (errorMessage) {
    return Promise.reject({
      phase: "eligibility",
      kind: "noSnapshot",
      message: errorMessage,
    });
  }

  const { onProgress } = args as ManagedClubBoostIpcArgs;
  if (recoveryRequired) {
    onProgress?.onmessage?.({
      phase: "wonderkids",
      processed: 1,
      total: 3,
      updated: 1,
      skipped: 0,
      failed: 0,
    });
    return Promise.resolve({
      wonderkids: {
        updated: 1,
        skipped: 0,
        failed: 0,
        recoveryRequired: true,
        recoveryMessage: "Load Data again",
      },
      dynamicPa: null,
      playerCurrentAbility: null,
      staffCurrentAbility: null,
    });
  }

  return completedRun(onProgress);
}

async function completedRun(onProgress: ManagedClubBoostIpcArgs["onProgress"]) {
  if (held) {
    onProgress?.onmessage?.({
      phase: "dynamicPa",
      processed: 1,
      total: 3,
      updated: 1,
      skipped: 0,
      failed: 0,
    });
    await held;
  }
  onProgress?.onmessage?.({
    phase: "staffCurrentAbility",
    processed: 3,
    total: 3,
    updated: 3,
    skipped: 0,
    failed: 0,
  });
  const dynamicPaUnavailable = dynamicPaUnavailableReason !== null;
  return {
    wonderkids: {
      updated: 2,
      skipped: 0,
      failed: 0,
      recoveryRequired: false,
      recoveryMessage: null,
    },
    dynamicPa: {
      updated: dynamicPaUnavailable ? 0 : 2,
      skipped: dynamicPaUnavailable ? 3 : 1,
      failed: 0,
      recoveryRequired: false,
      recoveryMessage: null,
      unavailableReason: dynamicPaUnavailableReason,
      recipients: dynamicPaUnavailable
        ? []
        : [
            {
              uid: 42,
              name: "Potential Scout",
              previousPotentialAbility: 150,
              potentialAbility: 154,
            },
            {
              uid: 7,
              name: "Young Striker",
              previousPotentialAbility: 168,
              potentialAbility: 170,
            },
          ],
    },
    playerCurrentAbility: {
      updated: 2,
      skipped: 1,
      failed: 0,
      recoveryRequired: false,
      recoveryMessage: null,
    },
    staffCurrentAbility: {
      updated: 3,
      skipped: 1,
      failed: 0,
      recoveryRequired: false,
      recoveryMessage: null,
    },
  };
}
