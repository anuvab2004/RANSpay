import React from "react";
import { NavLink } from "react-router-dom";
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Clock,
  Lock,
  QrCode,
  ShieldCheck,
  Wifi,
  WifiOff,
  Wallet,
} from "lucide-react";
import { useWallet } from "../hooks/useWallet";
import { formatAddress, formatEth } from "../utils/walletErrors";

const navItems = [
  { to: "/", label: "Dashboard", icon: Activity, phase: "Live" },
  { to: "/send", label: "Send Payment", icon: ArrowLeftRight, phase: "Live" },
  { to: "/receive", label: "Receive / QR", icon: QrCode, phase: "Live" },
  { to: "/escrow", label: "Escrow", icon: Lock, phase: "Live" },
  { to: "/offline", label: "Offline Pay", icon: WifiOff, phase: "Live" },
  { to: "/gas", label: "Gas Analytics", icon: BarChart3, phase: "Live" },
  { to: "/history", label: "History", icon: Clock, phase: "Live" },
  { to: "/research", label: "Research", icon: ShieldCheck, phase: "Live" },
];

export const Layout: React.FC<{
  isOnline: boolean;
  children: React.ReactNode;
}> = ({ isOnline, children }) => {
  const {
    isConnected,
    isConnecting,
    address,
    balanceEth,
    chainId,
    networkName,
    isSupportedNetwork,
    connectWallet,
    disconnectWallet,
    switchNetwork,
  } = useWallet();

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      <aside className="w-full lg:w-64 bg-slate-900 text-slate-100 flex flex-col shrink-0">
        <div className="px-5 py-5 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-lg bg-indigo-600 flex items-center justify-center font-bold text-white">
              P2P
            </div>
            <div>
              <h1 className="font-semibold text-sm tracking-tight">RANSpay</h1>
              <p className="text-xs text-slate-400">Non-Custodial Ethereum</p>
            </div>
          </div>
        </div>

        <nav className="p-3 space-y-1 flex-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/"}
                className={({ isActive }) =>
                  `flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-indigo-600 text-white"
                      : "text-slate-300 hover:bg-slate-800 hover:text-white"
                  }`
                }
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                {item.phase !== "Live" && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                    {item.phase}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 text-xs text-slate-400 space-y-1">
          <p className="font-medium text-slate-300">Security Guarantee</p>
          <p>Private keys never leave MetaMask or the local browser session.</p>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
                isOnline
                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                  : "bg-amber-50 text-amber-800 border border-amber-200"
              }`}
            >
              {isOnline ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              {isOnline ? "Online" : "Offline Mode"}
            </span>

            {isConnected && (
              <span
                className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium border ${
                  isSupportedNetwork
                    ? "bg-slate-100 text-slate-700 border-slate-200"
                    : "bg-rose-50 text-rose-700 border-rose-200"
                }`}
              >
                {networkName}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {isConnected && (
              <>
                <button
                  type="button"
                  onClick={() => void switchNetwork(31337)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    chainId === 31337
                      ? "bg-indigo-50 border-indigo-300 text-indigo-700"
                      : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  Hardhat (31337)
                </button>
                <button
                  type="button"
                  onClick={() => void switchNetwork(11155111)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    chainId === 11155111
                      ? "bg-indigo-50 border-indigo-300 text-indigo-700"
                      : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  Sepolia (11155111)
                </button>
              </>
            )}

            {isConnected && address ? (
              <div className="flex items-center gap-2 bg-slate-100 border border-slate-200 rounded-lg px-3 py-1.5">
                <span className="text-xs font-semibold text-slate-800">
                  {formatEth(balanceEth)} ETH
                </span>
                <span className="text-slate-300">|</span>
                <span className="text-xs font-mono text-slate-600">
                  {formatAddress(address)}
                </span>
                <button
                  type="button"
                  onClick={disconnectWallet}
                  className="ml-1 text-xs font-medium text-rose-600 hover:text-rose-700"
                >
                  Disconnect
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void connectWallet()}
                disabled={isConnecting}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
              >
                <Wallet className="h-4 w-4" />
                {isConnecting ? "Connecting..." : "Connect MetaMask"}
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
};
