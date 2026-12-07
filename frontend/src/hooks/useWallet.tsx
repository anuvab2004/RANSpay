import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { BrowserProvider, ethers } from "ethers";
import type { WalletState } from "../types/wallet";
import { getNetworkMeta, SUPPORTED_NETWORKS } from "../blockchain/networks";
import { requestAuthChallenge, verifyAuthChallenge } from "../services/api";
import { getFriendlyWalletError } from "../utils/walletErrors";

interface WalletContextValue extends WalletState {
  connectWallet: () => Promise<void>;
  disconnectWallet: () => void;
  switchNetwork: (targetChainId: number) => Promise<void>;
  authenticateBackend: () => Promise<void>;
  refreshBalance: () => Promise<void>;
  clearError: () => void;
}

const initialState: WalletState = {
  isMetaMaskAvailable: typeof window !== "undefined" && Boolean(window.ethereum),
  isConnecting: false,
  isConnected: false,
  isAuthenticating: false,
  address: null,
  balanceEth: null,
  chainId: null,
  networkName: "Not Connected",
  isSupportedNetwork: false,
  authToken: null,
  authSession: null,
  error: null,
};

const WalletContext = createContext<WalletContextValue | undefined>(undefined);

const SESSION_STORAGE_KEY = "p2p_payment_auth_token";

export const WalletProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [state, setState] = useState<WalletState>(initialState);

  const syncAccountState = useCallback(async (accounts: string[]) => {
    if (!window.ethereum || accounts.length === 0) {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      setState((prev) => ({
        ...initialState,
        isMetaMaskAvailable: prev.isMetaMaskAvailable,
      }));
      return;
    }

    try {
      const provider = new BrowserProvider(window.ethereum);
      const address = ethers.getAddress(accounts[0]);
      const [network, balanceWei] = await Promise.all([
        provider.getNetwork(),
        provider.getBalance(address),
      ]);
      const chainId = Number(network.chainId);
      const meta = getNetworkMeta(chainId);

      setState((prev) => ({
        ...prev,
        isMetaMaskAvailable: true,
        isConnected: true,
        isConnecting: false,
        address,
        balanceEth: ethers.formatEther(balanceWei),
        chainId,
        networkName: meta.name,
        isSupportedNetwork: meta.isSupported,
        // Clear stale auth session if account or chain changed
        authToken:
          prev.authSession?.address === address && prev.authSession?.chainId === chainId
            ? prev.authToken
            : null,
        authSession:
          prev.authSession?.address === address && prev.authSession?.chainId === chainId
            ? prev.authSession
            : null,
        error: null,
      }));
    } catch (err) {
      setState((prev) => ({
        ...prev,
        isConnecting: false,
        error: getFriendlyWalletError(err),
      }));
    }
  }, []);

  const connectWallet = useCallback(async () => {
    if (!window.ethereum) {
      setState((prev) => ({
        ...prev,
        isMetaMaskAvailable: false,
        error:
          "MetaMask was not detected. Install the MetaMask browser extension to connect your wallet.",
      }));
      return;
    }

    setState((prev) => ({ ...prev, isConnecting: true, error: null }));
    try {
      const accounts = (await window.ethereum.request({
        method: "eth_requestAccounts",
      })) as string[];
      await syncAccountState(accounts);
    } catch (err) {
      setState((prev) => ({
        ...prev,
        isConnecting: false,
        error: getFriendlyWalletError(err),
      }));
    }
  }, [syncAccountState]);

  const disconnectWallet = useCallback(() => {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
    setState({
      ...initialState,
      isMetaMaskAvailable: typeof window !== "undefined" && Boolean(window.ethereum),
    });
  }, []);

  const refreshBalance = useCallback(async () => {
    if (!window.ethereum || !state.address) return;
    await syncAccountState([state.address]);
  }, [state.address, syncAccountState]);

  const switchNetwork = useCallback(
    async (targetChainId: number) => {
      if (!window.ethereum) {
        setState((prev) => ({
          ...prev,
          error: "MetaMask is required to switch networks.",
        }));
        return;
      }

      const target = SUPPORTED_NETWORKS[targetChainId];
      if (!target) {
        setState((prev) => ({
          ...prev,
          error: `Unsupported target chain ID: ${targetChainId}`,
        }));
        return;
      }

      setState((prev) => ({ ...prev, error: null }));
      try {
        await window.ethereum.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId: target.chainIdHex }],
        });
      } catch (err) {
        const code = (err as { code?: number })?.code;
        if (code === 4902) {
          try {
            await window.ethereum.request({
              method: "wallet_addEthereumChain",
              params: [
                {
                  chainId: target.chainIdHex,
                  chainName: target.name,
                  rpcUrls: target.rpcUrls,
                  nativeCurrency: target.nativeCurrency,
                  ...(target.blockExplorerUrls
                    ? { blockExplorerUrls: target.blockExplorerUrls }
                    : {}),
                },
              ],
            });
          } catch (addErr) {
            setState((prev) => ({
              ...prev,
              error: getFriendlyWalletError(addErr),
            }));
          }
          return;
        }
        setState((prev) => ({
          ...prev,
          error: getFriendlyWalletError(err),
        }));
      }
    },
    []
  );

  const authenticateBackend = useCallback(async () => {
    if (!window.ethereum || !state.address || !state.chainId) {
      setState((prev) => ({
        ...prev,
        error: "Connect your MetaMask wallet before signing an authentication challenge.",
      }));
      return;
    }

    setState((prev) => ({ ...prev, isAuthenticating: true, error: null }));
    try {
      // Ensure the currently selected MetaMask account is authorized for this origin
      await window.ethereum.request({ method: "eth_requestAccounts" });
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const activeAddress = await signer.getAddress();
      const activeChainId = Number((await provider.getNetwork()).chainId);

      const challenge = await requestAuthChallenge(activeAddress, activeChainId);
      const signature = await signer.signMessage(challenge.message);
      const verified = await verifyAuthChallenge(
        activeAddress,
        challenge.nonce,
        signature
      );

      sessionStorage.setItem(SESSION_STORAGE_KEY, verified.token);
      setState((prev) => ({
        ...prev,
        isAuthenticating: false,
        address: activeAddress,
        chainId: activeChainId,
        authToken: verified.token,
        authSession: verified.session,
        error: null,
      }));
    } catch (err) {
      setState((prev) => ({
        ...prev,
        isAuthenticating: false,
        error: getFriendlyWalletError(err),
      }));
    }
  }, [state.address, state.chainId]);

  const clearError = useCallback(() => {
    setState((prev) => ({ ...prev, error: null }));
  }, []);

  useEffect(() => {
    const ethereum = window.ethereum;
    if (!ethereum) return;

    // Restore already-authorized MetaMask account silently if permitted
    ethereum
      .request({ method: "eth_accounts" })
      .then((accounts) => {
        const list = accounts as string[];
        if (list.length > 0) {
          return syncAccountState(list);
        }
      })
      .catch(() => {
        // Ignore silent check failure
      });

    const handleAccountsChanged = (accounts: unknown) => {
      const list = Array.isArray(accounts) ? (accounts as string[]) : [];
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      void syncAccountState(list);
    };

    const handleChainChanged = () => {
      ethereum
        .request({ method: "eth_accounts" })
        .then((accounts) => syncAccountState(accounts as string[]))
        .catch(() => undefined);
    };

    ethereum.on?.("accountsChanged", handleAccountsChanged);
    ethereum.on?.("chainChanged", handleChainChanged);

    return () => {
      ethereum.removeListener?.("accountsChanged", handleAccountsChanged);
      ethereum.removeListener?.("chainChanged", handleChainChanged);
    };
  }, [syncAccountState]);

  return (
    <WalletContext.Provider
      value={{
        ...state,
        connectWallet,
        disconnectWallet,
        switchNetwork,
        authenticateBackend,
        refreshBalance,
        clearError,
      }}
    >
      {children}
    </WalletContext.Provider>
  );
};

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) {
    throw new Error("useWallet must be used inside a WalletProvider");
  }
  return ctx;
}
