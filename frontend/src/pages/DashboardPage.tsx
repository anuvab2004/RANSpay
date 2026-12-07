import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Activity, ArrowRight, Database, Lock, Server, WifiOff } from "lucide-react";
import { BrowserProvider, Contract, ethers } from "ethers";
import { WalletConnectCard } from "../components/WalletConnectCard";
import { fetchBackendHealth, fetchTransactions, type IndexedTransaction } from "../services/api";
import type { BackendHealth } from "../types/wallet";
import { useWallet } from "../hooks/useWallet";
import { ESCROW_ABI, ESCROW_STATE_LABELS, getDeploymentForChain } from "../blockchain/contracts";
import { formatAddress, formatEth } from "../utils/walletErrors";

export const DashboardPage: React.FC = () => {
  const { isConnected, address, balanceEth, chainId } = useWallet();
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [activeEscrowsCount, setActiveEscrowsCount] = useState<number>(0);
  const [recentTxs, setRecentTxs] = useState<IndexedTransaction[]>([]);

  useEffect(() => {
    fetchBackendHealth()
      .then((res) => {
        setHealth(res);
        setHealthError(null);
      })
      .catch((err) => {
        setHealthError(err instanceof Error ? err.message : "Backend unavailable");
      });
  }, []);

  useEffect(() => {
    const deployment = getDeploymentForChain(chainId);
    if (window.ethereum && deployment) {
      const provider = new BrowserProvider(window.ethereum);
      const escrow = new Contract(deployment.contracts.Escrow, ESCROW_ABI, provider);
      escrow
        .totalEscrows()
        .then(async (total: bigint) => {
          let active = 0;
          for (let i = 1; i <= Number(total); i++) {
            const item = await escrow.getEscrow(i);
            const label = ESCROW_STATE_LABELS[Number(item.state)];
            if (label === "CREATED" || label === "FUNDED" || label === "DISPUTED") {
              active++;
            }
          }
          setActiveEscrowsCount(active);
        })
        .catch(() => setActiveEscrowsCount(0));
    }

    if (address && chainId) {
      fetchTransactions({ address, chainId })
        .then((res) => setRecentTxs(res.transactions.slice(0, 5)))
        .catch(() => setRecentTxs([]));
    }
  }, [address, chainId]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Payment System Dashboard</h1>
        <p className="text-sm text-slate-500 mt-1">
          Phase 1 Foundation: Wallet authentication, local Hardhat/Sepolia connectivity, and
          off-chain SQLite health monitoring.
        </p>
      </div>

      <WalletConnectCard />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Wallet Balance</p>
          <p className="text-xl font-semibold text-slate-900 mt-1">
            {isConnected ? `${formatEth(balanceEth)} ETH` : "Not Connected"}
          </p>
          <p className="text-xs text-slate-400 mt-1">Live on-chain balance</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Offline Collateral</p>
          <p className="text-xl font-semibold text-slate-900 mt-1">0.0000 ETH</p>
          <p className="text-xs text-slate-400 mt-1">Activates in Phase 3</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Active Escrows</p>
          <p className="text-xl font-semibold text-slate-900 mt-1">{activeEscrowsCount}</p>
          <p className="text-xs text-slate-400 mt-1">On-chain active agreements</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Pending Offline Vouchers</p>
          <p className="text-xl font-semibold text-slate-900 mt-1">0</p>
          <p className="text-xs text-slate-400 mt-1">Activates in Phase 3</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Server className="h-4 w-4 text-indigo-600" />
            Backend &amp; Blockchain Node Status
          </h3>
          {healthError ? (
            <div className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3">
              Backend health check failed: {healthError}
            </div>
          ) : health ? (
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-600 flex items-center gap-2">
                  <Activity className="h-4 w-4 text-slate-400" /> API Service
                </span>
                <span className="font-medium text-emerald-700">{health.status}</span>
              </div>
              <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-600 flex items-center gap-2">
                  <Database className="h-4 w-4 text-slate-400" /> SQLite Index
                </span>
                <span className="font-medium text-emerald-700">{health.database}</span>
              </div>
              <div className="flex items-center justify-between py-1.5">
                <span className="text-slate-600">RPC Node (Hardhat/Sepolia)</span>
                {health.blockchain.connected ? (
                  <span className="font-medium text-emerald-700">
                    Connected (Chain {health.blockchain.chainId}, Block #{health.blockchain.blockNumber})
                  </span>
                ) : (
                  <span className="font-medium text-amber-700">
                    Disconnected ({health.blockchain.error || "Start Hardhat node"})
                  </span>
                )}
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-500">Checking backend connectivity...</p>
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Quick Payment Modules</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Link
              to="/send"
              className="p-3 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 transition-colors"
            >
              <p className="text-sm font-medium text-slate-900 flex items-center justify-between">
                Direct P2P <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
              </p>
              <p className="text-xs text-slate-500 mt-1">Instant ETH transfer (Live)</p>
            </Link>
            <Link
              to="/escrow"
              className="p-3 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 transition-colors"
            >
              <p className="text-sm font-medium text-slate-900 flex items-center justify-between">
                Escrow <Lock className="h-3.5 w-3.5 text-slate-400" />
              </p>
              <p className="text-xs text-slate-500 mt-1">Arbiter-backed funds (Live)</p>
            </Link>
            <Link
              to="/offline"
              className="p-3 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 transition-colors"
            >
              <p className="text-sm font-medium text-slate-900 flex items-center justify-between">
                Offline QR <WifiOff className="h-3.5 w-3.5 text-slate-400" />
              </p>
              <p className="text-xs text-slate-500 mt-1">EIP-712 vouchers (Phase 3)</p>
            </Link>
          </div>
          {recentTxs.length > 0 && (
            <div className="pt-2 border-t border-slate-100 space-y-1.5">
              <p className="text-xs font-medium text-slate-500">Recent Transactions</p>
              {recentTxs.map((tx) => (
                <div key={tx.tx_hash} className="flex items-center justify-between text-xs">
                  <span className="font-mono text-slate-600">{formatAddress(tx.tx_hash)}</span>
                  <span className="font-medium text-slate-800">
                    {Number(ethers.formatEther(tx.amount_wei)).toFixed(4)} ETH ({tx.status})
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
