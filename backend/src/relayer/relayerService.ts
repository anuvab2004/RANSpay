import { Contract, ethers } from "ethers";
import * as fs from "fs";
import * as path from "path";

export interface OfflineAuthInput {
  payer: string;
  payee: string;
  amountWei: string;
  nonce: string;
  requestId: string;
  issuedAt: number;
  expiresAt: number;
  chainId: number;
  verifyingContract: string;
}

export interface SettlementOutcome {
  success: boolean;
  txHash?: string;
  blockNumber?: number;
  gasUsed?: string;
  effectiveGasPrice?: string;
  feeWei?: string;
  error?: string;
  isDeterministicRejection?: boolean;
}

const OFFLINE_PAYMENT_RELAYER_ABI = [
  "function settlePayment(tuple(address payer, address payee, uint256 amount, uint256 nonce, bytes32 requestId, uint64 issuedAt, uint64 expiresAt, uint256 chainId, address verifyingContract) auth, bytes signature) external returns (bool)",
  "function settleBatch(tuple(address payer, address payee, uint256 amount, uint256 nonce, bytes32 requestId, uint64 issuedAt, uint64 expiresAt, uint256 chainId, address verifyingContract)[] auths, bytes[] signatures) external returns (uint256 settledCount)",
  "function availableCollateral(address payer) external view returns (uint256)",
  "function isNonceRedeemed(address payer, uint256 nonce) external view returns (bool)",
] as const;

export function resolveOfflinePaymentAddress(chainId: number): string | null {
  if (process.env.OFFLINE_PAYMENT_ADDRESS && ethers.isAddress(process.env.OFFLINE_PAYMENT_ADDRESS)) {
    return ethers.getAddress(process.env.OFFLINE_PAYMENT_ADDRESS);
  }
  const deploymentPath = path.resolve(
    __dirname,
    `../../../blockchain/deployments/${chainId}.json`
  );
  if (fs.existsSync(deploymentPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(deploymentPath, "utf8")) as {
        contracts?: { OfflinePayment?: string };
      };
      const addr = parsed.contracts?.OfflinePayment;
      if (addr && ethers.isAddress(addr)) return ethers.getAddress(addr);
    } catch {
      return null;
    }
  }
  return null;
}

export class RelayerService {
  constructor(
    private readonly rpcUrl: string,
    private readonly relayerPrivateKey?: string
  ) {}

  public isConfigured(): boolean {
    return Boolean(this.relayerPrivateKey && this.relayerPrivateKey.trim().length > 0);
  }

  public async checkOnChainPreconditions(
    auth: OfflineAuthInput
  ): Promise<{
    reachable: boolean;
    alreadyRedeemed?: boolean;
    availableCollateralWei?: string;
  }> {
    let provider: ethers.JsonRpcProvider | null = null;
    try {
      provider = new ethers.JsonRpcProvider(this.rpcUrl);
      const contract = new Contract(
        auth.verifyingContract,
        OFFLINE_PAYMENT_RELAYER_ABI,
        provider
      );
      const [redeemed, collateral] = await Promise.all([
        contract.isNonceRedeemed(auth.payer, BigInt(auth.nonce)) as Promise<boolean>,
        contract.availableCollateral(auth.payer) as Promise<bigint>,
      ]);
      return {
        reachable: true,
        alreadyRedeemed: redeemed,
        availableCollateralWei: collateral.toString(),
      };
    } catch {
      return { reachable: false };
    } finally {
      provider?.destroy();
    }
  }

  public async relaySingle(
    auth: OfflineAuthInput,
    signature: string
  ): Promise<SettlementOutcome> {
    if (!this.isConfigured()) {
      return {
        success: false,
        error: "Relayer private key is not configured on backend (.env RELAYER_PRIVATE_KEY).",
        isDeterministicRejection: false,
      };
    }

    let provider: ethers.JsonRpcProvider | null = null;
    try {
      provider = new ethers.JsonRpcProvider(this.rpcUrl);
      const signer = new ethers.Wallet(this.relayerPrivateKey!.trim(), provider);
      const contract = new Contract(
        auth.verifyingContract,
        OFFLINE_PAYMENT_RELAYER_ABI,
        signer
      );

      const typedAuth = {
        payer: ethers.getAddress(auth.payer),
        payee: ethers.getAddress(auth.payee),
        amount: BigInt(auth.amountWei),
        nonce: BigInt(auth.nonce),
        requestId: auth.requestId,
        issuedAt: BigInt(auth.issuedAt),
        expiresAt: BigInt(auth.expiresAt),
        chainId: BigInt(auth.chainId),
        verifyingContract: ethers.getAddress(auth.verifyingContract),
      };

      const tx = await contract.settlePayment(typedAuth, signature);
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) {
        return {
          success: false,
          txHash: tx.hash,
          error: "On-chain settlement transaction reverted.",
          isDeterministicRejection: true,
        };
      }

      const gasUsed = (receipt.gasUsed as bigint) ?? 0n;
      const effPrice = (receipt.gasPrice as bigint) ?? 0n;
      return {
        success: true,
        txHash: tx.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: gasUsed.toString(),
        effectiveGasPrice: effPrice.toString(),
        feeWei: (gasUsed * effPrice).toString(),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Relayer submission failed";
      const isDeterministic =
        msg.includes("AuthorizationRejected") ||
        msg.includes("CALL_EXCEPTION") ||
        msg.includes("revert");
      return {
        success: false,
        error: msg,
        isDeterministicRejection: isDeterministic,
      };
    } finally {
      provider?.destroy();
    }
  }

  public async relayBatch(
    items: Array<{ auth: OfflineAuthInput; signature: string }>
  ): Promise<SettlementOutcome> {
    if (!this.isConfigured()) {
      return {
        success: false,
        error: "Relayer private key is not configured on backend.",
        isDeterministicRejection: false,
      };
    }
    if (items.length === 0) {
      return { success: false, error: "Empty batch", isDeterministicRejection: true };
    }

    let provider: ethers.JsonRpcProvider | null = null;
    try {
      provider = new ethers.JsonRpcProvider(this.rpcUrl);
      const signer = new ethers.Wallet(this.relayerPrivateKey!.trim(), provider);
      const verifyingContract = items[0].auth.verifyingContract;
      const contract = new Contract(
        verifyingContract,
        OFFLINE_PAYMENT_RELAYER_ABI,
        signer
      );

      const auths = items.map((item) => ({
        payer: ethers.getAddress(item.auth.payer),
        payee: ethers.getAddress(item.auth.payee),
        amount: BigInt(item.auth.amountWei),
        nonce: BigInt(item.auth.nonce),
        requestId: item.auth.requestId,
        issuedAt: BigInt(item.auth.issuedAt),
        expiresAt: BigInt(item.auth.expiresAt),
        chainId: BigInt(item.auth.chainId),
        verifyingContract: ethers.getAddress(item.auth.verifyingContract),
      }));
      const signatures = items.map((item) => item.signature);

      const tx = await contract.settleBatch(auths, signatures);
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) {
        return {
          success: false,
          txHash: tx.hash,
          error: "Batch settlement transaction reverted.",
          isDeterministicRejection: true,
        };
      }

      const gasUsed = (receipt.gasUsed as bigint) ?? 0n;
      const effPrice = (receipt.gasPrice as bigint) ?? 0n;
      return {
        success: true,
        txHash: tx.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: gasUsed.toString(),
        effectiveGasPrice: effPrice.toString(),
        feeWei: (gasUsed * effPrice).toString(),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Batch relayer failed";
      return {
        success: false,
        error: msg,
        isDeterministicRejection: msg.includes("CALL_EXCEPTION"),
      };
    } finally {
      provider?.destroy();
    }
  }
}
