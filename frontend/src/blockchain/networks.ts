import type { NetworkConfig } from "../types/wallet";

export const SUPPORTED_NETWORKS: Record<number, NetworkConfig> = {
  31337: {
    chainId: 31337,
    chainIdHex: "0x7a69",
    name: "Hardhat Local Network",
    shortName: "Hardhat",
    rpcUrls: [import.meta.env.VITE_HARDHAT_RPC_URL || "http://127.0.0.1:8545"],
    nativeCurrency: {
      name: "Ether",
      symbol: "ETH",
      decimals: 18,
    },
    isTestnet: true,
  },
  11155111: {
    chainId: 11155111,
    chainIdHex: "0xaa36a7",
    name: "Ethereum Sepolia Testnet",
    shortName: "Sepolia",
    rpcUrls: [
      import.meta.env.VITE_SEPOLIA_RPC_URL || "https://rpc.sepolia.org",
    ],
    nativeCurrency: {
      name: "Sepolia Ether",
      symbol: "ETH",
      decimals: 18,
    },
    blockExplorerUrls: ["https://sepolia.etherscan.io"],
    isTestnet: true,
  },
};

export function getNetworkMeta(chainId: number | null): {
  name: string;
  isSupported: boolean;
  config?: NetworkConfig;
} {
  if (chainId === null) {
    return { name: "Not Connected", isSupported: false };
  }
  const config = SUPPORTED_NETWORKS[chainId];
  if (!config) {
    return { name: `Unsupported Network (${chainId})`, isSupported: false };
  }
  return { name: config.name, isSupported: true, config };
}
