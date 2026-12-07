import React, { useCallback, useEffect, useState } from "react";
import { ethers } from "ethers";
import { Download, ExternalLink, RefreshCw, Search } from "lucide-react";
import { useWallet } from "../hooks/useWallet";
import {
  fetchTransactions,
  getTransactionsCsvUrl,
  syncBlockchainEvents,
  type IndexedTransaction,
} from "../services/api";
import { formatAddress } from "../utils/walletErrors";

export const TransactionHistoryPage: React.FC = () => {
  const { address, chainId } = useWallet();
  const [transactions, setTransactions] = useState<IndexedTransaction[]>([]);
  const [search, setSearch] = useState("");
  const [paymentMode, setPaymentMode] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [onlyMyWallet, setOnlyMyWallet] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      const res = await fetchTransactions({
        address: onlyMyWallet && address ? address : undefined,
        paymentMode: paymentMode || undefined,
        chainId: chainId ?? undefined,
        search: search || undefined,
      });
      const filtered = statusFilter
        ? res.transactions.filter((t) => t.status === statusFilter)
        : res.transactions;
      setTransactions(filtered);
    } catch {
      setTransactions([]);
    }
  }, [address, chainId, onlyMyWallet, paymentMode, search, statusFilter]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handleIndexerSync = async () => {
    setSyncing(true);
    setSyncNotice(null);
    try {
      const res = await syncBlockchainEvents();
      setSyncNotice(
        `Indexed block #${res.latestBlock}: ${res.indexedPayments} P2P, ${res.indexedEscrows} Escrows, ${res.indexedOfflineSettlements} Offline settlements.`
      );
      await loadHistory();
    } catch (err) {
      setSyncNotice(err instanceof Error ? err.message : "Failed to index blockchain events");
    } finally {
      setSyncing(false);
    }
  };

  const csvUrl = getTransactionsCsvUrl({
    address: onlyMyWallet && address ? address : undefined,
    paymentMode: paymentMode || undefined,
    status: statusFilter || undefined,
    chainId: chainId ?? undefined,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Transaction History</h1>
          <p className="text-sm text-slate-500 mt-1">
            Off-chain SQLite index of on-chain Direct P2P, Escrow, Withdrawal, and Offline
            settlement transactions.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleIndexerSync()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {syncing ? "Indexing..." : "Sync Chain Events"}
          </button>
          <a
            href={csvUrl}
            download="transactions.csv"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </a>
        </div>
      </div>

      {syncNotice && (
        <div className="rounded-lg bg-indigo-50 border border-indigo-200 p-3 text-xs text-indigo-900">
          {syncNotice}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by tx hash or wallet address..."
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-sm"
          />
        </div>

        <select
          value={paymentMode}
          onChange={(e) => setPaymentMode(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm bg-white"
        >
          <option value="">All Modes</option>
          <option value="DIRECT_P2P">Direct P2P</option>
          <option value="ESCROW">Escrow</option>
          <option value="OFFLINE_SETTLEMENT">Offline Settlement</option>
          <option value="WITHDRAWAL">Withdrawal</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm bg-white"
        >
          <option value="">All Statuses</option>
          <option value="CONFIRMED">Confirmed</option>
          <option value="PENDING">Pending</option>
          <option value="FAILED">Failed</option>
          <option value="REJECTED">Rejected</option>
        </select>

        <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={onlyMyWallet}
            onChange={(e) => setOnlyMyWallet(e.target.checked)}
            className="rounded border-slate-300"
          />
          My Wallet Only
        </label>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-5">
        {transactions.length === 0 ? (
          <p className="text-sm text-slate-500">
            No transactions match the current filter. Click <strong>Sync Chain Events</strong> to
            index on-chain activity.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Mode</th>
                  <th className="py-2 pr-3">Sender</th>
                  <th className="py-2 pr-3">Recipient</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2 pr-3">Gas Used</th>
                  <th className="py-2 pr-3">Fee (ETH)</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Tx Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.map((tx) => (
                  <tr key={tx.tx_hash}>
                    <td className="py-2.5 pr-3 text-slate-600">
                      {new Date(tx.created_at * 1000).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-slate-800">{tx.payment_mode}</td>
                    <td className="py-2.5 pr-3 font-mono">{formatAddress(tx.sender)}</td>
                    <td className="py-2.5 pr-3 font-mono">{formatAddress(tx.recipient)}</td>
                    <td className="py-2.5 pr-3 font-semibold">
                      {Number(ethers.formatEther(tx.amount_wei)).toFixed(4)} ETH
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-600">
                      {tx.gas_used ?? "—"}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-600">
                      {tx.fee_wei ? Number(ethers.formatEther(tx.fee_wei)).toFixed(6) : "—"}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded font-semibold ${
                          tx.status === "CONFIRMED"
                            ? "bg-emerald-100 text-emerald-800"
                            : tx.status === "PENDING"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-rose-100 text-rose-800"
                        }`}
                      >
                        {tx.status}
                      </span>
                    </td>
                    <td className="py-2.5 font-mono">
                      {tx.chain_id === 11155111 ? (
                        <a
                          href={`https://sepolia.etherscan.io/tx/${tx.tx_hash}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
                        >
                          {formatAddress(tx.tx_hash)}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        <span className="text-slate-600">{formatAddress(tx.tx_hash)}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
