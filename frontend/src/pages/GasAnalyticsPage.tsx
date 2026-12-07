import React, { useCallback, useEffect, useState } from "react";
import { ethers } from "ethers";
import { BarChart3, Fuel, RefreshCw, TrendingDown } from "lucide-react";
import {
  fetchGasBenchmarks,
  fetchGasEstimate,
  fetchGasHistory,
  type GasBenchmarksResponse,
  type GasEstimateResponse,
} from "../services/api";

export const GasAnalyticsPage: React.FC = () => {
  const [urgency, setUrgency] = useState<"LOW" | "MEDIUM" | "HIGH">("MEDIUM");
  const [deadlineMinutes, setDeadlineMinutes] = useState("60");
  const [maxBudgetGwei, setMaxBudgetGwei] = useState("50");
  const [estimate, setEstimate] = useState<GasEstimateResponse | null>(null);
  const [benchmarks, setBenchmarks] = useState<GasBenchmarksResponse | null>(null);
  const [snapshots, setSnapshots] = useState<
    Array<{
      id: number;
      block_number: number;
      base_fee_wei: string;
      congestion_level: string;
      recorded_at: number;
    }>
  >([]);

  const loadData = useCallback(async () => {
    const dlSec = Number(deadlineMinutes) > 0 ? Number(deadlineMinutes) * 60 : undefined;
    const budget = Number(maxBudgetGwei) > 0 ? Number(maxBudgetGwei) : undefined;

    const [estRes, histRes, benchRes] = await Promise.allSettled([
      fetchGasEstimate({ urgency, deadlineSeconds: dlSec, maxBudgetGwei: budget }),
      fetchGasHistory(),
      fetchGasBenchmarks(),
    ]);

    if (estRes.status === "fulfilled") setEstimate(estRes.value);
    if (histRes.status === "fulfilled") setSnapshots(histRes.value.snapshots);
    if (benchRes.status === "fulfilled") setBenchmarks(benchRes.value);
  }, [urgency, deadlineMinutes, maxBudgetGwei]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const maxChartFee = Math.max(
    1,
    ...snapshots.map((s) => Number(ethers.formatUnits(s.base_fee_wei || "0", "gwei")))
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Gas &amp; Fee Analytics</h1>
          <p className="text-sm text-slate-500 mt-1">
            Deadline-aware EIP-1559 fee manager, measured baseline vs. optimized contract gas, and
            batch settlement efficiency.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Estimates
        </button>
      </div>

      {/* Adaptive Gas Fee Manager */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
          <Fuel className="h-4 w-4 text-indigo-600" />
          Deadline-Aware Adaptive EIP-1559 Gas Manager
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Transaction Urgency
            </label>
            <select
              value={urgency}
              onChange={(e) => setUrgency(e.target.value as "LOW" | "MEDIUM" | "HIGH")}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="LOW">LOW (Defer on high fees)</option>
              <option value="MEDIUM">MEDIUM (Balanced)</option>
              <option value="HIGH">HIGH (Priority inclusion)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Remaining Deadline (Minutes)
            </label>
            <input
              type="number"
              min="1"
              value={deadlineMinutes}
              onChange={(e) => setDeadlineMinutes(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Max Fee Budget (Gwei)
            </label>
            <input
              type="number"
              min="1"
              value={maxBudgetGwei}
              onChange={(e) => setMaxBudgetGwei(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        {estimate && (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Recommended Strategy</p>
              <p className="text-sm font-semibold text-indigo-700 mt-1">
                {estimate.recommendation.strategy}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Congestion: {estimate.recommendation.congestion} ({estimate.source})
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Current Base Fee</p>
              <p className="text-lg font-semibold text-slate-900 mt-0.5">
                {estimate.recommendation.baseFeeGwei} Gwei
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Recommended Priority Fee</p>
              <p className="text-lg font-semibold text-slate-900 mt-0.5">
                {estimate.recommendation.recommendedPriorityFeeGwei} Gwei
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Recommended Max Fee</p>
              <p className="text-lg font-semibold text-slate-900 mt-0.5">
                {estimate.recommendation.recommendedMaxFeeGwei} Gwei
              </p>
            </div>
            <div className="sm:col-span-4 rounded-lg bg-indigo-50 border border-indigo-200 p-3 text-xs text-indigo-900">
              {estimate.recommendation.reason}
            </div>
          </div>
        )}
      </div>

      {/* Measured Baseline vs Optimized */}
      {benchmarks && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <TrendingDown className="h-4 w-4 text-emerald-600" />
              Baseline vs. Optimized Contracts (Measured Gas)
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Operation</th>
                    <th className="py-2 pr-3">Baseline</th>
                    <th className="py-2 pr-3">Optimized</th>
                    <th className="py-2">Savings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {benchmarks.contractComparisons.map((row) => (
                    <tr key={row.operation}>
                      <td className="py-2.5 pr-3 font-medium text-slate-800">{row.operation}</td>
                      <td className="py-2.5 pr-3 font-mono">{row.baselineGas.toLocaleString()}</td>
                      <td className="py-2.5 pr-3 font-mono">{row.optimizedGas.toLocaleString()}</td>
                      <td className="py-2.5 font-semibold text-emerald-700">{row.savingsPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-indigo-600" />
              Batch Settlement Gas Efficiency (Measured)
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Batch Size</th>
                    <th className="py-2 pr-3">Total Gas</th>
                    <th className="py-2 pr-3">Avg Gas / Payment</th>
                    <th className="py-2">Savings vs Single</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {benchmarks.batchResults.map((row) => (
                    <tr key={row.batchSize}>
                      <td className="py-2.5 pr-3 font-semibold">{row.batchSize}</td>
                      <td className="py-2.5 pr-3 font-mono">{row.totalGas.toLocaleString()}</td>
                      <td className="py-2.5 pr-3 font-mono">
                        {row.avgGasPerPayment.toLocaleString()}
                      </td>
                      <td className="py-2.5 font-semibold text-emerald-700">
                        {row.savingsVsIndividualPct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Historical Base Fee Chart */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Recorded Base Fee History (Gwei)</h2>
        {snapshots.length === 0 ? (
          <p className="text-sm text-slate-500">No gas snapshots recorded yet.</p>
        ) : (
          <div className="flex items-end gap-1.5 h-32 pt-4">
            {snapshots.map((s) => {
              const gwei = Number(ethers.formatUnits(s.base_fee_wei || "0", "gwei"));
              const heightPct = Math.max(8, Math.round((gwei / maxChartFee) * 100));
              return (
                <div key={s.id} className="flex-1 flex flex-col items-center gap-1">
                  <div
                    title={`Block ${s.block_number}: ${gwei.toFixed(2)} Gwei (${s.congestion_level})`}
                    style={{ height: `${heightPct}%` }}
                    className="w-full max-w-[28px] rounded-t bg-indigo-500"
                  />
                  <span className="text-[10px] text-slate-400 font-mono">
                    {gwei.toFixed(1)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
