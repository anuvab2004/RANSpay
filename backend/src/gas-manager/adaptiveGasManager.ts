export type UrgencyLevel = "LOW" | "MEDIUM" | "HIGH";
export type CongestionLevel = "LOW" | "MEDIUM" | "HIGH";
export type FeeStrategy =
  | "DEFER"
  | "SUBMIT_STANDARD"
  | "SUBMIT_PRIORITY"
  | "EXCEEDS_BUDGET";

export interface GasRecommendationInput {
  baseFeeGwei: number;
  priorityFeeGwei: number;
  historicalBaseFeesGwei?: number[];
  urgency: UrgencyLevel;
  remainingDeadlineSeconds?: number;
  maxFeeBudgetGwei?: number;
}

export interface GasRecommendation {
  strategy: FeeStrategy;
  effectiveUrgency: UrgencyLevel;
  congestion: CongestionLevel;
  baseFeeGwei: number;
  recommendedPriorityFeeGwei: number;
  recommendedMaxFeeGwei: number;
  withinBudget: boolean;
  reason: string;
}

export function classifyCongestion(
  baseFeeGwei: number,
  historicalBaseFeesGwei: number[] = []
): CongestionLevel {
  if (historicalBaseFeesGwei.length >= 3) {
    const sorted = [...historicalBaseFeesGwei].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    if (median > 0) {
      if (baseFeeGwei > median * 1.6 || baseFeeGwei > 40) return "HIGH";
      if (baseFeeGwei > median * 1.15 || baseFeeGwei > 15) return "MEDIUM";
      return "LOW";
    }
  }
  if (baseFeeGwei > 40) return "HIGH";
  if (baseFeeGwei > 15) return "MEDIUM";
  return "LOW";
}

export function recommendFeeStrategy(input: GasRecommendationInput): GasRecommendation {
  const base = Math.max(0.01, input.baseFeeGwei);
  const priority = Math.max(0.1, input.priorityFeeGwei);
  const congestion = classifyCongestion(base, input.historicalBaseFeesGwei);

  // Escalate urgency if approaching escrow or offline voucher deadline (<= 5 minutes)
  let effectiveUrgency: UrgencyLevel = input.urgency;
  if (
    input.remainingDeadlineSeconds !== undefined &&
    input.remainingDeadlineSeconds <= 300 &&
    effectiveUrgency !== "HIGH"
  ) {
    effectiveUrgency = "HIGH";
  }

  let priorityMult = 1.0;
  let baseMult = 1.25;
  let strategy: FeeStrategy = "SUBMIT_STANDARD";
  let reason = "Standard EIP-1559 submission balanced for current network conditions.";

  if (effectiveUrgency === "LOW") {
    if (congestion === "HIGH") {
      strategy = "DEFER";
      priorityMult = 0.8;
      baseMult = 1.1;
      reason = "Network congestion is high and urgency is low; deferring submission to reduce fees.";
    } else {
      strategy = "SUBMIT_STANDARD";
      priorityMult = 0.9;
      baseMult = 1.15;
      reason = "Low-urgency submission using economical base-fee buffer.";
    }
  } else if (effectiveUrgency === "HIGH") {
    strategy = "SUBMIT_PRIORITY";
    priorityMult = congestion === "HIGH" ? 1.75 : 1.5;
    baseMult = 1.5;
    reason =
      input.remainingDeadlineSeconds !== undefined && input.remainingDeadlineSeconds <= 300
        ? "Deadline is approaching; prioritizing faster inclusion within fee budget."
        : "High urgency selected; using elevated priority fee for faster inclusion.";
  }

  const recommendedPriorityFeeGwei = Number((priority * priorityMult).toFixed(4));
  const recommendedMaxFeeGwei = Number((base * baseMult + recommendedPriorityFeeGwei).toFixed(4));

  const withinBudget =
    input.maxFeeBudgetGwei === undefined || recommendedMaxFeeGwei <= input.maxFeeBudgetGwei;

  if (!withinBudget) {
    strategy = effectiveUrgency === "LOW" ? "DEFER" : "EXCEEDS_BUDGET";
    reason = `Recommended max fee (${recommendedMaxFeeGwei} Gwei) exceeds configured budget (${input.maxFeeBudgetGwei} Gwei).`;
  }

  return {
    strategy,
    effectiveUrgency,
    congestion,
    baseFeeGwei: Number(base.toFixed(4)),
    recommendedPriorityFeeGwei,
    recommendedMaxFeeGwei,
    withinBudget,
    reason,
  };
}

/**
 * Computes safe EIP-1559 replacement fees (>= 12.5% bump required by Ethereum nodes).
 */
export function computeReplacementFees(
  previousMaxFeeWei: bigint,
  previousPriorityFeeWei: bigint
): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  return {
    maxFeePerGas: (previousMaxFeeWei * 115n) / 100n + 1n,
    maxPriorityFeePerGas: (previousPriorityFeeWei * 115n) / 100n + 1n,
  };
}
