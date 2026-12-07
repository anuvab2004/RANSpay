interface Eip1193Provider {
  isMetaMask?: boolean;
  request: (args: { method: string; params?: unknown[] | object }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

export function formatAddress(address: string | null): string {
  if (!address) return "";
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export function formatEth(balanceEth: string | null): string {
  if (!balanceEth) return "0.0000";
  const num = Number(balanceEth);
  if (!Number.isFinite(num)) return balanceEth;
  return num.toFixed(4);
}

export function getFriendlyWalletError(err: unknown): string {
  if (!err || typeof err !== "object") {
    return "An unexpected wallet error occurred.";
  }

  const e = err as {
    code?: number | string;
    message?: string;
    error?: { code?: number };
    info?: { error?: { code?: number } };
  };
  const code = e.code ?? e.error?.code ?? e.info?.error?.code;

  if (code === 4001 || code === "ACTION_REJECTED") {
    return "Request rejected in MetaMask. Please approve the prompt to continue.";
  }
  if (code === 4100) {
    return "This MetaMask account is not authorized for this site yet. Open MetaMask, connect/authorize the active account, and retry.";
  }
  if (code === -32002) {
    return "A MetaMask request is already pending. Open the MetaMask extension to respond.";
  }
  if (code === 4902) {
    return "Selected network is not configured in MetaMask yet.";
  }
  if (e.message?.toLowerCase().includes("failed to fetch")) {
    return "Unable to reach the backend server. Ensure the Express backend is running.";
  }
  return e.message || "Wallet operation failed.";
}
