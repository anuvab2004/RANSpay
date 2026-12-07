import { expect } from "chai";
import request from "supertest";
import { ethers } from "ethers";
import { createDatabase } from "../src/database/sqlite";
import { createApp } from "../src/app";
import { AppConfig } from "../src/config/env";
import { SyncQueueService, computeBackoffSeconds } from "../src/synchronization/syncQueueService";
import type { OfflineAuthInput, RelayerService, SettlementOutcome } from "../src/relayer/relayerService";

describe("Phase 4: Relayer, Sync Queue, Backoff Retry & CSV Export", function () {
  const testConfig: AppConfig = {
    port: 4004,
    nodeEnv: "test",
    corsOrigin: "http://localhost:5173",
    sqliteDbPath: ":memory:",
    rpcUrl: "http://127.0.0.1:8545",
    authSessionSecret: "test-secret-key",
    authChallengeTtlSeconds: 300,
    authSessionTtlSeconds: 3600,
  };

  function makeAuth(payer: string, payee: string, nonce = "101"): OfflineAuthInput {
    const now = Math.floor(Date.now() / 1000);
    return {
      payer,
      payee,
      amountWei: ethers.parseEther("0.8").toString(),
      nonce,
      requestId: ethers.id(`req-${nonce}`),
      issuedAt: now - 10,
      expiresAt: now + 3600,
      chainId: 31337,
      verifyingContract: ethers.Wallet.createRandom().address,
    };
  }

  it("should enqueue offline authorizations idempotently and reject duplicate submissions", async function () {
    const db = createDatabase(":memory:");
    const { app } = createApp(testConfig, db);
    const payer = ethers.Wallet.createRandom().address;
    const payee = ethers.Wallet.createRandom().address;
    const auth = makeAuth(payer, payee, "55");
    const sig = "0x" + "1".repeat(130);

    const first = await request(app).post("/api/offline/submit").send({ auth, signature: sig });
    expect(first.status).to.equal(200);
    expect(first.body.duplicate).to.equal(false);
    expect(first.body.status).to.equal("PENDING_SYNC");

    const second = await request(app).post("/api/offline/submit").send({ auth, signature: sig });
    expect(second.status).to.equal(200);
    expect(second.body.duplicate).to.equal(true);

    const list = await request(app).get("/api/offline/authorizations").query({ address: payer });
    expect(list.status).to.equal(200);
    expect(list.body.authorizations).to.have.lengthOf(1);
    db.close();
  });

  it("should detect collateral conflicts, retry with exponential backoff, and confirm on success", async function () {
    const db = createDatabase(":memory:");
    const payer = ethers.Wallet.createRandom().address;
    const payee = ethers.Wallet.createRandom().address;

    let shouldSucceed = false;
    const mockRelayer = {
      isConfigured: () => true,
      checkOnChainPreconditions: async () => ({
        reachable: true,
        alreadyRedeemed: false,
        availableCollateralWei: ethers.parseEther("0.5").toString(),
      }),
      relaySingle: async (): Promise<SettlementOutcome> => {
        if (!shouldSucceed) {
          return {
            success: false,
            error: "Temporary RPC timeout",
            isDeterministicRejection: false,
          };
        }
        return {
          success: true,
          txHash: "0x" + "b".repeat(64),
          blockNumber: 42,
          gasUsed: "95000",
          effectiveGasPrice: "1000000000",
          feeWei: "95000000000000",
        };
      },
    } as unknown as RelayerService;

    const queue = new SyncQueueService(db, mockRelayer);
    const auth = makeAuth(payer, payee, "77");
    const enq = await queue.enqueueAuthorization(auth, "0x" + "2".repeat(130));

    // 0.8 ETH > 0.5 ETH collateral triggers conflict warning
    expect(enq.conflictWarning).to.include("exceed available on-chain collateral");

    const now = Math.floor(Date.now() / 1000);
    const run1 = await queue.processSyncQueue(now);
    expect(run1.retrying).to.equal(1);
    expect(computeBackoffSeconds(1)).to.equal(5);
    expect(computeBackoffSeconds(3)).to.equal(20);

    // Before backoff window elapses, nothing is retried
    const runTooSoon = await queue.processSyncQueue(now + 2);
    expect(runTooSoon.processed).to.equal(0);

    // After backoff window elapses and relayer recovers
    shouldSucceed = true;
    const run2 = await queue.processSyncQueue(now + 10);
    expect(run2.confirmed).to.equal(1);

    const txs = db.prepare("SELECT * FROM transactions").all() as Array<{ payment_mode: string; status: string }>;
    expect(txs).to.have.lengthOf(1);
    expect(txs[0].payment_mode).to.equal("OFFLINE_SETTLEMENT");
    expect(txs[0].status).to.equal("CONFIRMED");
    db.close();
  });

  it("should export filtered transaction history as CSV", async function () {
    const db = createDatabase(":memory:");
    const { app } = createApp(testConfig, db);
    const sender = ethers.Wallet.createRandom().address;
    const recipient = ethers.Wallet.createRandom().address;

    await request(app).post("/api/transactions").send({
      txHash: "0x" + "c".repeat(64),
      paymentMode: "DIRECT_P2P",
      sender,
      recipient,
      amountWei: ethers.parseEther("1.0").toString(),
      status: "CONFIRMED",
      chainId: 31337,
    });

    const csvRes = await request(app).get("/api/transactions/export").query({ address: sender });
    expect(csvRes.status).to.equal(200);
    expect(csvRes.headers["content-type"]).to.include("text/csv");
    expect(csvRes.text).to.include("tx_hash,payment_mode,sender,recipient");
    expect(csvRes.text).to.include("DIRECT_P2P");
    db.close();
  });
});
