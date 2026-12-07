import Database from "better-sqlite3";
import { ethers } from "ethers";
import type { OfflineAuthInput, RelayerService } from "../relayer/relayerService";

export interface EnqueueResult {
  authorizationId: number;
  duplicate: boolean;
  status: string;
  conflictWarning?: string;
}

export interface SyncRunSummary {
  processed: number;
  confirmed: number;
  rejected: number;
  expired: number;
  retrying: number;
}

const MAX_RETRY_ATTEMPTS = 5;

export function computeBackoffSeconds(attempts: number): number {
  return Math.min(300, 5 * Math.pow(2, Math.max(0, attempts - 1)));
}

export class SyncQueueService {
  constructor(
    private readonly db: Database.Database,
    private readonly relayer: RelayerService
  ) {}

  public async enqueueAuthorization(
    auth: OfflineAuthInput,
    signature: string
  ): Promise<EnqueueResult> {
    const payer = ethers.getAddress(auth.payer);
    const payee = ethers.getAddress(auth.payee);
    const verifyingContract = ethers.getAddress(auth.verifyingContract);
    const now = Math.floor(Date.now() / 1000);

    // Idempotent duplicate check by (payer, nonce, chain_id)
    const existing = this.db
      .prepare(
        `SELECT id, status FROM offline_authorizations
         WHERE payer = ? AND nonce = ? AND chain_id = ?`
      )
      .get(payer, auth.nonce, auth.chainId) as { id: number; status: string } | undefined;

    if (existing) {
      return {
        authorizationId: existing.id,
        duplicate: true,
        status: existing.status,
      };
    }

    // Conflict detection: check if sum of pending authorizations exceeds on-chain collateral
    let conflictWarning: string | undefined;
    const pendingRows = this.db
      .prepare(
        `SELECT amount_wei FROM offline_authorizations
         WHERE payer = ? AND chain_id = ? AND status IN ('PENDING_SYNC', 'SUBMITTED', 'ACCEPTED_OFFLINE')`
      )
      .all(payer, auth.chainId) as Array<{ amount_wei: string }>;

    const pendingTotal = pendingRows.reduce(
      (acc, r) => acc + BigInt(r.amount_wei),
      BigInt(auth.amountWei)
    );

    const preconditions = await this.relayer.checkOnChainPreconditions({
      ...auth,
      payer,
      payee,
      verifyingContract,
    });

    if (preconditions.reachable && preconditions.alreadyRedeemed) {
      throw new Error("Authorization nonce has already been redeemed on-chain.");
    }

    if (
      preconditions.reachable &&
      preconditions.availableCollateralWei !== undefined &&
      pendingTotal > BigInt(preconditions.availableCollateralWei)
    ) {
      conflictWarning = `Potential offline double-spend conflict: pending authorizations (${ethers.formatEther(
        pendingTotal
      )} ETH) exceed available on-chain collateral (${ethers.formatEther(
        preconditions.availableCollateralWei
      )} ETH).`;
    }

    const initialStatus = now > auth.expiresAt ? "EXPIRED" : "PENDING_SYNC";

    const insertTx = this.db.transaction(() => {
      const info = this.db
        .prepare(
          `INSERT INTO offline_authorizations (
             payer, payee, amount_wei, nonce, request_id, issued_at, expires_at,
             chain_id, verifying_contract, signature, status, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          payer,
          payee,
          auth.amountWei,
          auth.nonce,
          auth.requestId,
          auth.issuedAt,
          auth.expiresAt,
          auth.chainId,
          verifyingContract,
          signature,
          initialStatus,
          now,
          now
        );

      const authorizationId = Number(info.lastInsertRowid);

      if (initialStatus === "PENDING_SYNC") {
        this.db
          .prepare(
            `INSERT INTO sync_queue (
               authorization_id, attempts, next_retry_at, last_error, status, created_at, updated_at
             ) VALUES (?, 0, ?, NULL, 'QUEUED', ?, ?)`
          )
          .run(authorizationId, now, now, now);
      }

      return authorizationId;
    });

    const authorizationId = insertTx();
    return {
      authorizationId,
      duplicate: false,
      status: initialStatus,
      conflictWarning,
    };
  }

  public async processSyncQueue(nowSec = Math.floor(Date.now() / 1000)): Promise<SyncRunSummary> {
    const summary: SyncRunSummary = {
      processed: 0,
      confirmed: 0,
      rejected: 0,
      expired: 0,
      retrying: 0,
    };

    const dueItems = this.db
      .prepare(
        `SELECT sq.id as queue_id, sq.attempts, oa.*
         FROM sync_queue sq
         JOIN offline_authorizations oa ON oa.id = sq.authorization_id
         WHERE sq.status IN ('QUEUED', 'RETRY_WAIT') AND sq.next_retry_at <= ?
         ORDER BY oa.expires_at ASC, sq.id ASC
         LIMIT 50`
      )
      .all(nowSec) as Array<{
      queue_id: number;
      attempts: number;
      id: number;
      payer: string;
      payee: string;
      amount_wei: string;
      nonce: string;
      request_id: string;
      issued_at: number;
      expires_at: number;
      chain_id: number;
      verifying_contract: string;
      signature: string;
    }>;

    for (const item of dueItems) {
      summary.processed++;

      if (nowSec > item.expires_at) {
        this.db
          .prepare(
            `UPDATE offline_authorizations SET status = 'EXPIRED', failure_reason = 'Authorization expired', updated_at = ? WHERE id = ?`
          )
          .run(nowSec, item.id);
        this.db
          .prepare(`UPDATE sync_queue SET status = 'DONE', updated_at = ? WHERE id = ?`)
          .run(nowSec, item.queue_id);
        summary.expired++;
        continue;
      }

      const auth: OfflineAuthInput = {
        payer: item.payer,
        payee: item.payee,
        amountWei: item.amount_wei,
        nonce: item.nonce,
        requestId: item.request_id,
        issuedAt: item.issued_at,
        expiresAt: item.expires_at,
        chainId: item.chain_id,
        verifyingContract: item.verifying_contract,
      };

      const outcome = await this.relayer.relaySingle(auth, item.signature);

      if (outcome.success && outcome.txHash) {
        this.db.transaction(() => {
          this.db
            .prepare(
              `UPDATE offline_authorizations SET status = 'CONFIRMED', tx_hash = ?, failure_reason = NULL, updated_at = ? WHERE id = ?`
            )
            .run(outcome.txHash, nowSec, item.id);

          this.db
            .prepare(`UPDATE sync_queue SET status = 'DONE', updated_at = ? WHERE id = ?`)
            .run(nowSec, item.queue_id);

          this.db
            .prepare(
              `INSERT INTO transactions (
                 tx_hash, payment_mode, sender, recipient, amount_wei, status,
                 chain_id, block_number, gas_used, effective_gas_price, fee_wei,
                 created_at, confirmed_at
               ) VALUES (?, 'OFFLINE_SETTLEMENT', ?, ?, ?, 'CONFIRMED', ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(tx_hash) DO NOTHING`
            )
            .run(
              outcome.txHash,
              item.payer,
              item.payee,
              item.amount_wei,
              item.chain_id,
              outcome.blockNumber ?? null,
              outcome.gasUsed ?? null,
              outcome.effectiveGasPrice ?? null,
              outcome.feeWei ?? null,
              nowSec,
              nowSec
            );
        })();
        summary.confirmed++;
      } else if (outcome.isDeterministicRejection) {
        this.db
          .prepare(
            `UPDATE offline_authorizations SET status = 'REJECTED', failure_reason = ?, updated_at = ? WHERE id = ?`
          )
          .run(outcome.error ?? "Rejected on-chain", nowSec, item.id);
        this.db
          .prepare(
            `UPDATE sync_queue SET status = 'FAILED', last_error = ?, updated_at = ? WHERE id = ?`
          )
          .run(outcome.error ?? "Rejected", nowSec, item.queue_id);
        summary.rejected++;
      } else {
        const nextAttempts = item.attempts + 1;
        if (nextAttempts >= MAX_RETRY_ATTEMPTS) {
          this.db
            .prepare(
              `UPDATE offline_authorizations SET status = 'FAILED', failure_reason = ?, updated_at = ? WHERE id = ?`
            )
            .run(outcome.error ?? "Max retries exceeded", nowSec, item.id);
          this.db
            .prepare(
              `UPDATE sync_queue SET attempts = ?, status = 'FAILED', last_error = ?, updated_at = ? WHERE id = ?`
            )
            .run(nextAttempts, outcome.error ?? "Max retries exceeded", nowSec, item.queue_id);
          summary.rejected++;
        } else {
          const delay = computeBackoffSeconds(nextAttempts);
          this.db
            .prepare(
              `UPDATE sync_queue SET attempts = ?, next_retry_at = ?, status = 'RETRY_WAIT', last_error = ?, updated_at = ? WHERE id = ?`
            )
            .run(nextAttempts, nowSec + delay, outcome.error ?? "Transient failure", nowSec, item.queue_id);
          summary.retrying++;
        }
      }
    }

    return summary;
  }

  public listAuthorizations(filters?: {
    address?: string;
    status?: string;
    chainId?: number;
  }) {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filters?.address && ethers.isAddress(filters.address)) {
      const addr = ethers.getAddress(filters.address);
      clauses.push("(oa.payer = ? OR oa.payee = ?)");
      params.push(addr, addr);
    }
    if (filters?.status) {
      clauses.push("oa.status = ?");
      params.push(filters.status);
    }
    if (filters?.chainId) {
      clauses.push("oa.chain_id = ?");
      params.push(filters.chainId);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .prepare(
        `SELECT oa.*, sq.attempts as sync_attempts, sq.next_retry_at, sq.status as queue_status, sq.last_error
         FROM offline_authorizations oa
         LEFT JOIN sync_queue sq ON sq.authorization_id = oa.id
         ${whereSql}
         ORDER BY oa.created_at DESC, oa.id DESC
         LIMIT 100`
      )
      .all(...params);
  }
}
