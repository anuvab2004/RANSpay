import type { GasRecommendation } from "../gas-manager/adaptiveGasManager";

export type BatchDecisionAction =
  | "IDLE_NO_PENDING"
  | "SETTLE_NOW_URGENT"
  | "SETTLE_BATCH_READY"
  | "SETTLE_LOW_GAS"
  | "WAIT_FOR_BATCH_OR_LOWER_GAS";

export interface BatchScheduleConfig {
  maxBatchSize: number;
  maxWaitSeconds: number;
  urgencyWindowSeconds: number;
  favorableBaseFeeGwei: number;
}

export interface BatchScheduleInput {
  pendingCount: number;
  earliestDeadlineRemainingSec: number | null;
  oldestQueuedAgeSec: number;
  gasRecommendation: GasRecommendation;
  config?: Partial<BatchScheduleConfig>;
}

export interface BatchScheduleDecision {
  action: BatchDecisionAction;
  recommendedBatchSize: number;
  reason: string;
}

export const DEFAULT_BATCH_CONFIG: BatchScheduleConfig = {
  maxBatchSize: 20,
  maxWaitSeconds: 180,
  urgencyWindowSeconds: 300,
  favorableBaseFeeGwei: 20,
};

export function evaluateBatchSchedule(input: BatchScheduleInput): BatchScheduleDecision {
  const cfg: BatchScheduleConfig = { ...DEFAULT_BATCH_CONFIG, ...(input.config ?? {}) };

  if (input.pendingCount <= 0) {
    return {
      action: "IDLE_NO_PENDING",
      recommendedBatchSize: 0,
      reason: "No pending offline authorizations in the synchronization queue.",
    };
  }

  const batchCount = Math.min(input.pendingCount, cfg.maxBatchSize);

  if (
    input.earliestDeadlineRemainingSec !== null &&
    input.earliestDeadlineRemainingSec <= cfg.urgencyWindowSeconds
  ) {
    return {
      action: "SETTLE_NOW_URGENT",
      recommendedBatchSize: batchCount,
      reason: `Authorization expiring in ${Math.max(
        0,
        input.earliestDeadlineRemainingSec
      )}s; settling immediately to prevent deadline miss.`,
    };
  }

  if (input.pendingCount >= cfg.maxBatchSize || input.oldestQueuedAgeSec >= cfg.maxWaitSeconds) {
    return {
      action: "SETTLE_BATCH_READY",
      recommendedBatchSize: batchCount,
      reason: `Batch threshold reached (${input.pendingCount} pending, oldest age ${input.oldestQueuedAgeSec}s).`,
    };
  }

  if (
    input.gasRecommendation.baseFeeGwei <= cfg.favorableBaseFeeGwei &&
    input.gasRecommendation.strategy !== "EXCEEDS_BUDGET"
  ) {
    return {
      action: "SETTLE_LOW_GAS",
      recommendedBatchSize: batchCount,
      reason: `Base fee (${input.gasRecommendation.baseFeeGwei} Gwei) is within favorable threshold (${cfg.favorableBaseFeeGwei} Gwei).`,
    };
  }

  return {
    action: "WAIT_FOR_BATCH_OR_LOWER_GAS",
    recommendedBatchSize: 0,
    reason: `Deferring batch (${input.pendingCount}/${cfg.maxBatchSize} items) while base fee is ${input.gasRecommendation.baseFeeGwei} Gwei and no deadline is urgent.`,
  };
}
