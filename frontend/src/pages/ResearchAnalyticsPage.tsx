import React, { useEffect, useState } from "react";
import { BarChart3, ShieldAlert, ShieldCheck } from "lucide-react";
import { fetchResearchResults, type ResearchResultsResponse } from "../services/api";

export const ResearchAnalyticsPage: React.FC = () => {
  const [data, setData] = useState<ResearchResultsResponse | null>(null);
  const [congestionFilter, setCongestionFilter] = useState<"LOW" | "MEDIUM" | "HIGH">("MEDIUM");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchResearchResults()
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load research data"));
  }, []);

  const filteredRows =
    data?.modelsComparison?.rows.filter((r) => r.congestion === congestionFilter) ?? [];
  const maxAvgGas = Math.max(1, ...filteredRows.map((r) => r.avgGasPerPayment));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">
          Research Evaluation &amp; Experimental Results
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Comparative benchmarks for Models A, B, C, and D, conflicting offline authorization tests,
          and smart contract line coverage.
        </p>
      </div>

      {error && (
        <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-sm text-rose-800">
          {error}
        </div>
      )}

      <div className="rounded-lg bg-indigo-50 border border-indigo-200 p-3 text-xs text-indigo-900">
        <strong>Data Provenance:</strong> Gas consumption, revert/rejection rates, and line coverage
        are <strong>Measured</strong> directly on Hardhat EVM / solidity-coverage. Network
        congestion base fees (10 / 25 / 60 Gwei) and block inclusion delays use documented{" "}
        <strong>Simulated</strong> congestion profiles.
      </div>

      {/* Model A-D Comparison */}
      {data?.modelsComparison && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-indigo-600" />
              Model A–D Comparative Performance ({data.modelsComparison.workloadPerCongestionLevel}{" "}
              payments / workload)
            </h2>
            <div className="flex gap-1.5">
              {(["LOW", "MEDIUM", "HIGH"] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setCongestionFilter(lvl)}
                  className={`px-3 py-1 rounded-lg text-xs font-medium border ${
                    congestionFilter === lvl
                      ? "bg-indigo-600 text-white border-indigo-600"
                      : "bg-white text-slate-700 border-slate-200"
                  }`}
                >
                  {lvl} Congestion
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5">
            {filteredRows.map((row) => {
              const widthPct = Math.max(8, Math.round((row.avgGasPerPayment / maxAvgGas) * 100));
              return (
                <div key={row.model} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-800">{row.model}</span>
                    <span className="font-mono text-slate-700">
                      {row.avgGasPerPayment.toLocaleString()} gas/tx ({row.gasSavingsVsModelAPct}%
                      saved)
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden">
                    <div
                      style={{ width: `${widthPct}%` }}
                      className="h-3 rounded-full bg-indigo-600"
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="overflow-x-auto pt-2">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Model</th>
                  <th className="py-2 pr-3">Avg Gas / Pay</th>
                  <th className="py-2 pr-3">Total Fee (ETH)</th>
                  <th className="py-2 pr-3">Gas Savings</th>
                  <th className="py-2 pr-3">Avg Delay (s)</th>
                  <th className="py-2 pr-3">Deadline Miss %</th>
                  <th className="py-2">Success %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((row) => (
                  <tr key={row.model}>
                    <td className="py-2.5 pr-3 font-medium text-slate-800">{row.model}</td>
                    <td className="py-2.5 pr-3 font-mono">
                      {row.avgGasPerPayment.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 font-mono">{row.totalFeeEth.toFixed(6)}</td>
                    <td className="py-2.5 pr-3 font-semibold text-emerald-700">
                      {row.gasSavingsVsModelAPct}%
                    </td>
                    <td className="py-2.5 pr-3">{row.avgSettlementDelaySec}s</td>
                    <td className="py-2.5 pr-3 font-semibold text-amber-700">
                      {row.deadlineMissRatePct}%
                    </td>
                    <td className="py-2.5 font-semibold text-emerald-700">
                      {row.successRatePct}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Conflict & Replay Evaluation */}
        {data?.conflictEvaluation && (
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-600" />
              Double-Spend &amp; Replay Experiment ({data.conflictEvaluation.trials} Trials)
            </h2>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-600">Offline Provisional Equivocation Accepted</span>
                <span className="font-semibold text-amber-700">
                  {data.conflictEvaluation.offlineProvisionalEquivocationAcceptedPct}% (Limitation)
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-600">On-Chain Double-Settlement Prevented</span>
                <span className="font-semibold text-emerald-700">
                  {data.conflictEvaluation.onChainDoubleSpendPreventionPct}%
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-600">Duplicate Replay Rejection Rate</span>
                <span className="font-semibold text-emerald-700">
                  {data.conflictEvaluation.replayRejectionPct}%
                </span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-slate-600">Expired Authorization Rejection Rate</span>
                <span className="font-semibold text-emerald-700">
                  {data.conflictEvaluation.expiredRejectionPct}%
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Coverage Summary */}
        {data?.coverageSummary && (
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              Smart Contract Test Coverage ({data.coverageSummary.overallLinesPct}% Lines)
            </h2>
            <div className="space-y-2 text-xs">
              {data.coverageSummary.contracts.map((c) => (
                <div key={c.name} className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="font-mono text-slate-700">{c.name}</span>
                  <span className="font-semibold text-emerald-700">{c.linesPct}%</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
