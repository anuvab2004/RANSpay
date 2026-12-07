import type { AuthSession, BackendHealth } from "../types/wallet";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "";

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${url}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      typeof data?.error === "string" ? data.error : `Request failed (${response.status})`
    );
  }
  return data as T;
}

export function fetchBackendHealth(): Promise<BackendHealth> {
  return requestJson<BackendHealth>("/api/health");
}

export function requestAuthChallenge(
  address: string,
  chainId: number
): Promise<{
  nonce: string;
  address: string;
  chainId: number;
  message: string;
  issuedAt: number;
  expiresAt: number;
}> {
  return requestJson("/api/auth/challenge", {
    method: "POST",
    body: JSON.stringify({ address, chainId }),
  });
}

export function verifyAuthChallenge(
  address: string,
  nonce: string,
  signature: string
): Promise<{ token: string; session: AuthSession }> {
  return requestJson("/api/auth/verify", {
    method: "POST",
    body: JSON.stringify({ address, nonce, signature }),
  });
}

export interface IndexedTransaction {
  id: number;
  tx_hash: string;
  payment_mode: string;
  sender: string;
  recipient: string;
  amount_wei: string;
  status: string;
  chain_id: number;
  block_number: number | null;
  gas_used: string | null;
  effective_gas_price: string | null;
  fee_wei: string | null;
  created_at: number;
  confirmed_at: number | null;
}

export function recordTransaction(payload: {
  txHash: string;
  paymentMode: "DIRECT_P2P" | "ESCROW" | "WITHDRAWAL" | "OFFLINE_SETTLEMENT";
  sender: string;
  recipient: string;
  amountWei: string;
  status: "PENDING" | "CONFIRMED" | "FAILED" | "REJECTED";
  chainId: number;
  blockNumber?: number;
  gasUsed?: string;
  effectiveGasPrice?: string;
  feeWei?: string;
  confirmedAt?: number;
}): Promise<{ transaction: IndexedTransaction }> {
  return requestJson("/api/transactions", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchTransactions(params?: {
  address?: string;
  paymentMode?: string;
  chainId?: number;
  search?: string;
}): Promise<{ transactions: IndexedTransaction[] }> {
  const qs = new URLSearchParams();
  if (params?.address) qs.set("address", params.address);
  if (params?.paymentMode) qs.set("paymentMode", params.paymentMode);
  if (params?.chainId) qs.set("chainId", String(params.chainId));
  if (params?.search) qs.set("search", params.search);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return requestJson(`/api/transactions${suffix}`);
}

export function recordEscrow(payload: {
  escrowId: number;
  chainId: number;
  payer: string;
  payee: string;
  arbiter: string;
  amountWei: string;
  state: string;
  delivered: boolean;
  createdAt: number;
  deadline: number;
  txHash?: string;
}): Promise<unknown> {
  return requestJson("/api/escrows", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function getTransactionsCsvUrl(params?: {
  address?: string;
  paymentMode?: string;
  status?: string;
  chainId?: number;
}): string {
  const qs = new URLSearchParams();
  if (params?.address) qs.set("address", params.address);
  if (params?.paymentMode) qs.set("paymentMode", params.paymentMode);
  if (params?.status) qs.set("status", params.status);
  if (params?.chainId) qs.set("chainId", String(params.chainId));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return `${API_BASE}/api/transactions/export${suffix}`;
}

export function syncBlockchainEvents(): Promise<{
  chainId: number;
  latestBlock: number;
  indexedPayments: number;
  indexedEscrows: number;
  indexedOfflineSettlements: number;
}> {
  return requestJson("/api/indexer/sync", { method: "POST" });
}

export function submitOfflineToRelayer(payload: {
  auth: {
    payer: string;
    payee: string;
    amountWei: string;
    nonce: string;
    requestId: string;
    issuedAt: number;
    expiresAt: number;
    chainId: number;
    verifyingContract: string;
  };
  signature: string;
  immediateRelay?: boolean;
}): Promise<{
  authorizationId: number;
  duplicate: boolean;
  status: string;
  conflictWarning?: string;
  relayerConfigured: boolean;
}> {
  return requestJson("/api/offline/submit", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function triggerBackendOfflineSync(): Promise<{
  relayerConfigured: boolean;
  summary: {
    processed: number;
    confirmed: number;
    rejected: number;
    expired: number;
    retrying: number;
  };
}> {
  return requestJson("/api/offline/sync", { method: "POST" });
}

export interface GasEstimateResponse {
  source: "live_rpc" | "fallback";
  chainId: number;
  blockNumber: number;
  recommendation: {
    strategy: string;
    effectiveUrgency: string;
    congestion: string;
    baseFeeGwei: number;
    recommendedPriorityFeeGwei: number;
    recommendedMaxFeeGwei: number;
    withinBudget: boolean;
    reason: string;
  };
}

export interface GasBenchmarksResponse {
  measuredAt: string;
  network: string;
  contractComparisons: Array<{
    operation: string;
    baselineGas: number;
    optimizedGas: number;
    savingsPct: number;
  }>;
  batchResults: Array<{
    batchSize: number;
    totalGas: number;
    avgGasPerPayment: number;
    savingsVsIndividualPct: number;
  }>;
}

export function fetchGasEstimate(params: {
  urgency: "LOW" | "MEDIUM" | "HIGH";
  deadlineSeconds?: number;
  maxBudgetGwei?: number;
}): Promise<GasEstimateResponse> {
  const qs = new URLSearchParams({ urgency: params.urgency });
  if (params.deadlineSeconds !== undefined) qs.set("deadlineSeconds", String(params.deadlineSeconds));
  if (params.maxBudgetGwei !== undefined) qs.set("maxBudgetGwei", String(params.maxBudgetGwei));
  return requestJson(`/api/gas/estimate?${qs.toString()}`);
}

export function fetchGasHistory(): Promise<{
  snapshots: Array<{
    id: number;
    block_number: number;
    base_fee_wei: string;
    priority_fee_wei: string;
    congestion_level: string;
    recorded_at: number;
  }>;
}> {
  return requestJson("/api/gas/history");
}

export function fetchGasBenchmarks(): Promise<GasBenchmarksResponse> {
  return requestJson("/api/gas/benchmarks");
}

export interface ResearchResultsResponse {
  modelsComparison: {
    measuredAt: string;
    workloadPerCongestionLevel: number;
    note: string;
    rows: Array<{
      model: string;
      congestion: string;
      paymentsCount: number;
      totalGasUsed: number;
      avgGasPerPayment: number;
      effectiveGasPriceGwei: number;
      totalFeeEth: number;
      avgFeeEth: number;
      gasSavingsVsModelAPct: number;
      avgSettlementDelaySec: number;
      deadlineMissRatePct: number;
      successRatePct: number;
    }>;
  } | null;
  conflictEvaluation: {
    measuredAt: string;
    trials: number;
    collateralPerTrialEth: string;
    conflictingVoucherAmountEth: string;
    offlineProvisionalEquivocationAcceptedPct: number;
    onChainFirstSettlementSuccessPct: number;
    onChainDoubleSpendPreventionPct: number;
    replayRejectionPct: number;
    expiredRejectionPct: number;
  } | null;
  gasBenchmarks: GasBenchmarksResponse | null;
  coverageSummary: {
    measuredTool: string;
    overallStatementsPct: number;
    overallLinesPct: number;
    contracts: Array<{ name: string; linesPct: number }>;
  };
}

export function fetchResearchResults(): Promise<ResearchResultsResponse> {
  return requestJson("/api/research/results");
}
