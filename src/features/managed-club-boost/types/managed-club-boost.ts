type BatchBoostResult = {
  updated: number;
  skipped: number;
  failed: number;
  recoveryRequired: boolean;
  recoveryMessage: string | null;
};

export type ManagedClubBoostPhase =
  | "wonderkids"
  | "dynamicPa"
  | "playerCurrentAbility"
  | "staffCurrentAbility";

export type DynamicPaUnavailableReason =
  | "seasonStats"
  | "leagueBaseline"
  | "evidenceUnreadable";

type DynamicPaRecipient = {
  uid: number;
  name: string;
  previousPotentialAbility: number;
  potentialAbility: number;
};

type DynamicPaBoostResult = BatchBoostResult & {
  unavailableReason: DynamicPaUnavailableReason | null;
  recipients: DynamicPaRecipient[];
};

export type ManagedClubBoostProgress = {
  phase: ManagedClubBoostPhase;
  processed: number;
  total: number;
  updated: number;
  skipped: number;
  failed: number;
};

export type ManagedClubBoostResult = {
  wonderkids: BatchBoostResult;
  dynamicPa: DynamicPaBoostResult | null;
  playerCurrentAbility: BatchBoostResult | null;
  staffCurrentAbility: BatchBoostResult | null;
};
