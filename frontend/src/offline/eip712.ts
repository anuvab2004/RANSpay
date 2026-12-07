import { ethers, type Signer } from "ethers";
import type { SerializedPaymentAuthorization } from "./db";

export const OFFLINE_PAYMENT_TYPES = {
  PaymentAuthorization: [
    { name: "payer", type: "address" },
    { name: "payee", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "requestId", type: "bytes32" },
    { name: "issuedAt", type: "uint64" },
    { name: "expiresAt", type: "uint64" },
    { name: "chainId", type: "uint256" },
    { name: "verifyingContract", type: "address" },
  ],
};

export interface PaymentRequestQr {
  type: "P2P_PAYMENT_REQUEST";
  requestId: string;
  payee: string;
  amountEth: string;
  chainId: number;
  createdAt: number;
}

export interface SignedVoucherQr {
  type: "P2P_SIGNED_VOUCHER";
  auth: SerializedPaymentAuthorization;
  signature: string;
  signedBy: "METAMASK" | "SESSION_SIGNER";
  signerAddress: string;
}

export function getOfflineDomain(chainId: number, verifyingContract: string) {
  return {
    name: "P2POfflinePayment",
    version: "1",
    chainId: BigInt(chainId),
    verifyingContract,
  };
}

export function toTypedAuthorization(auth: SerializedPaymentAuthorization) {
  return {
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
}

export async function signAuthorizationWithMetaMask(
  signer: Signer,
  auth: SerializedPaymentAuthorization
): Promise<string> {
  const domain = getOfflineDomain(auth.chainId, auth.verifyingContract);
  const typed = toTypedAuthorization(auth);
  return signer.signTypedData(domain, OFFLINE_PAYMENT_TYPES, typed);
}

export async function signAuthorizationWithSessionKey(
  privateKey: string,
  auth: SerializedPaymentAuthorization
): Promise<string> {
  const wallet = new ethers.Wallet(privateKey);
  const domain = getOfflineDomain(auth.chainId, auth.verifyingContract);
  const typed = toTypedAuthorization(auth);
  return wallet.signTypedData(domain, OFFLINE_PAYMENT_TYPES, typed);
}

export function verifyAuthorizationLocally(
  auth: SerializedPaymentAuthorization,
  signature: string
): { valid: boolean; recoveredSigner?: string; reason?: string } {
  try {
    if (!ethers.isAddress(auth.payer) || !ethers.isAddress(auth.payee)) {
      return { valid: false, reason: "Invalid payer or payee address." };
    }
    if (!ethers.isAddress(auth.verifyingContract)) {
      return { valid: false, reason: "Invalid verifying contract address." };
    }
    if (BigInt(auth.amountWei) <= 0n) {
      return { valid: false, reason: "Authorization amount must be positive." };
    }
    const now = Math.floor(Date.now() / 1000);
    if (now > auth.expiresAt) {
      return { valid: false, reason: "Authorization has expired." };
    }

    const domain = getOfflineDomain(auth.chainId, auth.verifyingContract);
    const typed = toTypedAuthorization(auth);
    const recovered = ethers.verifyTypedData(
      domain,
      OFFLINE_PAYMENT_TYPES,
      typed,
      signature
    );

    return {
      valid: true,
      recoveredSigner: ethers.getAddress(recovered),
    };
  } catch (err) {
    return {
      valid: false,
      reason: err instanceof Error ? err.message : "Signature verification failed.",
    };
  }
}
