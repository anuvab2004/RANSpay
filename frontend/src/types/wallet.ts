export interface NetworkConfig {
  chainId: number;
  chainIdHex: string;
  name: string;
  shortName: string;
  rpcUrls: string[];
  nativeCurrency: {
    name: string;
    symbol: string;
    decimals: number;
  };
  blockExplorerUrls?: string[];
  isTestnet: boolean;
}

export interface AuthSession {
  address: string;
  chainId: number;
  issuedAt: number;
  expiresAt: number;
}

export interface WalletState {
  isMetaMaskAvailable: boolean;
  isConnected: boolean;
  isConnecting: boolean;
  isAuthenticating: boolean;
  address: string | null;
  balanceEth: string | null;
  chainId: number | null;
  networkName: string;
  isSupportedNetwork: boolean;
  authToken: string | null;
  authSession: AuthSession | null;
  error: string | null;
}

export interface BackendHealth {
  status: string;
  service: string;
  database: string;
  blockchain: {
    connected: boolean;
    chainId?: number;
    blockNumber?: number;
    error?: string;
  };
  timestamp: string;
}
