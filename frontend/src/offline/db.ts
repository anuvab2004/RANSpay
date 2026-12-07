import { openDB, type IDBPDatabase } from "idb";

export type OfflineVoucherStatus =
  | "CREATED"
  | "SIGNED"
  | "ACCEPTED_OFFLINE"
  | "PENDING_SYNC"
  | "SUBMITTED"
  | "CONFIRMED"
  | "FAILED"
  | "EXPIRED"
  | "REJECTED";

export interface SerializedPaymentAuthorization {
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

export interface OfflineVoucherRecord {
  id: string;
  role: "SENDER" | "RECEIVER";
  status: OfflineVoucherStatus;
  auth: SerializedPaymentAuthorization;
  signature: string;
  signedBy: "METAMASK" | "SESSION_SIGNER";
  signerAddress: string;
  txHash?: string;
  failureReason?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CachedBalanceRecord {
  key: string;
  chainId: number;
  address: string;
  walletBalanceEth: string;
  collateralEth: string;
  withdrawableOfflineEth: string;
  maxPerTxEth: string;
  maxCumulativeEth: string;
  cumulativeSpentEth: string;
  cachedAt: number;
}

export interface SessionSignerRecord {
  key: string;
  chainId: number;
  payer: string;
  sessionAddress: string;
  privateKey: string;
  spendingCapWei: string;
  expiresAt: number;
  createdAt: number;
}

const DB_NAME = "chainpay-offline-db";
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("vouchers")) {
          const store = db.createObjectStore("vouchers", { keyPath: "id" });
          store.createIndex("by_requestId", "auth.requestId", { unique: false });
          store.createIndex("by_status", "status", { unique: false });
        }
        if (!db.objectStoreNames.contains("cachedBalances")) {
          db.createObjectStore("cachedBalances", { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains("sessionSigners")) {
          db.createObjectStore("sessionSigners", { keyPath: "key" });
        }
      },
    });
  }
  return dbPromise;
}

export function buildVoucherId(chainId: number, payer: string, nonce: string): string {
  return `${chainId}:${payer.toLowerCase()}:${nonce}`;
}

export async function saveVoucherUnique(record: OfflineVoucherRecord): Promise<void> {
  const db = await getDb();
  const existing = await db.get("vouchers", record.id);
  if (existing) {
    throw new Error(
      `Duplicate offline voucher detected (payer=${record.auth.payer}, nonce=${record.auth.nonce}).`
    );
  }
  const all = (await db.getAll("vouchers")) as OfflineVoucherRecord[];
  const dupReq = all.find(
    (v) =>
      v.auth.requestId.toLowerCase() === record.auth.requestId.toLowerCase() &&
      v.role === record.role
  );
  if (dupReq) {
    throw new Error("Duplicate payment request QR detected (requestId already stored).");
  }
  await db.put("vouchers", record);
}

export async function updateVoucher(record: OfflineVoucherRecord): Promise<void> {
  const db = await getDb();
  await db.put("vouchers", { ...record, updatedAt: Math.floor(Date.now() / 1000) });
}

export async function getAllVouchers(): Promise<OfflineVoucherRecord[]> {
  const db = await getDb();
  const rows = (await db.getAll("vouchers")) as OfflineVoucherRecord[];
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveCachedBalance(record: CachedBalanceRecord): Promise<void> {
  const db = await getDb();
  await db.put("cachedBalances", record);
}

export async function getCachedBalance(
  chainId: number,
  address: string
): Promise<CachedBalanceRecord | undefined> {
  const db = await getDb();
  const key = `${chainId}:${address.toLowerCase()}`;
  return (await db.get("cachedBalances", key)) as CachedBalanceRecord | undefined;
}

export async function saveSessionSigner(record: SessionSignerRecord): Promise<void> {
  const db = await getDb();
  await db.put("sessionSigners", record);
}

export async function getSessionSigner(
  chainId: number,
  payer: string
): Promise<SessionSignerRecord | undefined> {
  const db = await getDb();
  const key = `${chainId}:${payer.toLowerCase()}`;
  return (await db.get("sessionSigners", key)) as SessionSignerRecord | undefined;
}

export async function deleteSessionSigner(chainId: number, payer: string): Promise<void> {
  const db = await getDb();
  const key = `${chainId}:${payer.toLowerCase()}`;
  await db.delete("sessionSigners", key);
}
