import React from "react";
import { AlertCircle, CheckCircle2, KeyRound, RefreshCw, Shield, Wallet } from "lucide-react";
import { useWallet } from "../hooks/useWallet";
import { formatEth } from "../utils/walletErrors";

export const WalletConnectCard: React.FC = () => {
  const {
    isMetaMaskAvailable,
    isConnected,
    isConnecting,
    isAuthenticating,
    address,
    balanceEth,
    chainId,
    networkName,
    isSupportedNetwork,
    authSession,
    error,
    connectWallet,
    disconnectWallet,
    switchNetwork,
    authenticateBackend,
    refreshBalance,
    clearError,
  } = useWallet();

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Wallet className="h-5 w-5 text-indigo-600" />
            Wallet &amp; Backend Authentication
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Connect MetaMask, switch between Hardhat Local and Sepolia, and sign a single-use
            challenge to verify wallet ownership.
          </p>
        </div>

        {isConnected && (
          <button
            type="button"
            onClick={() => void refreshBalance()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        )}
      </div>

      {!isMetaMaskAvailable && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-800">
          MetaMask browser extension is not installed or unavailable in this browser. Install
          MetaMask to sign transactions and authentication challenges.
        </div>
      )}

      {error && (
        <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-sm text-rose-800 flex items-start justify-between gap-2">
          <span className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </span>
          <button
            type="button"
            onClick={clearError}
            className="text-xs font-medium underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {!isConnected ? (
        <div className="pt-1">
          <button
            type="button"
            onClick={() => void connectWallet()}
            disabled={isConnecting}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
          >
            <Wallet className="h-4 w-4" />
            {isConnecting ? "Connecting to MetaMask..." : "Connect MetaMask Wallet"}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Connected Address</p>
              <p className="text-xs font-mono text-slate-900 mt-1 break-all">{address}</p>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Available ETH Balance</p>
              <p className="text-lg font-semibold text-slate-900 mt-0.5">
                {formatEth(balanceEth)} ETH
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <p className="text-xs text-slate-500">Connected Network</p>
              <p className="text-sm font-medium text-slate-900 mt-1">{networkName}</p>
              <p className="text-xs text-slate-500">Chain ID: {chainId}</p>
            </div>
          </div>

          {!isSupportedNetwork && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>
                Switch to Hardhat Local (31337) or Ethereum Sepolia (11155111) to use the
                application.
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void switchNetwork(31337)}
                  className="px-3 py-1 rounded bg-amber-600 text-white text-xs font-medium hover:bg-amber-700"
                >
                  Switch to Hardhat
                </button>
                <button
                  type="button"
                  onClick={() => void switchNetwork(11155111)}
                  className="px-3 py-1 rounded bg-slate-800 text-white text-xs font-medium hover:bg-slate-900"
                >
                  Switch to Sepolia
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="flex items-center gap-2 text-sm">
              {authSession ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                  <CheckCircle2 className="h-4 w-4" />
                  Backend session verified (single-use nonce, replay-protected)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-slate-600">
                  <Shield className="h-4 w-4 text-slate-400" />
                  Optional: Sign authentication challenge for backend session
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void authenticateBackend()}
                disabled={isAuthenticating}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {isAuthenticating
                  ? "Waiting for Signature..."
                  : authSession
                    ? "Re-authenticate"
                    : "Sign Auth Challenge"}
              </button>
              <button
                type="button"
                onClick={disconnectWallet}
                className="px-3.5 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Disconnect
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
