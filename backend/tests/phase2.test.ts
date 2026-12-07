import { expect } from "chai";
import request from "supertest";
import { ethers } from "ethers";
import { createDatabase } from "../src/database/sqlite";
import { createApp } from "../src/app";
import { AppConfig } from "../src/config/env";

describe("Phase 2: Transaction & Escrow Indexing Routes", function () {
  const testConfig: AppConfig = {
    port: 4002,
    nodeEnv: "test",
    corsOrigin: "http://localhost:5173",
    sqliteDbPath: ":memory:",
    rpcUrl: "http://127.0.0.1:8545",
    authSessionSecret: "test-secret-key",
    authChallengeTtlSeconds: 300,
    authSessionTtlSeconds: 3600,
  };

  it("should upsert and query P2P transactions idempotently", async function () {
    const db = createDatabase(":memory:");
    const { app } = createApp(testConfig, db);
    const sender = ethers.Wallet.createRandom().address;
    const recipient = ethers.Wallet.createRandom().address;
    const txHash = "0x" + "a".repeat(64);

    // Record as PENDING
    const pendingRes = await request(app).post("/api/transactions").send({
      txHash,
      paymentMode: "DIRECT_P2P",
      sender,
      recipient,
      amountWei: ethers.parseEther("0.5").toString(),
      status: "PENDING",
      chainId: 31337,
    });
    expect(pendingRes.status).to.equal(200);
    expect(pendingRes.body.transaction.status).to.equal("PENDING");

    // Update to CONFIRMED with gas details
    const confirmedRes = await request(app).post("/api/transactions").send({
      txHash,
      paymentMode: "DIRECT_P2P",
      sender,
      recipient,
      amountWei: ethers.parseEther("0.5").toString(),
      status: "CONFIRMED",
      chainId: 31337,
      blockNumber: 12,
      gasUsed: "48200",
      feeWei: "48200000000000",
      confirmedAt: 1700000100,
    });
    expect(confirmedRes.status).to.equal(200);
    expect(confirmedRes.body.transaction.status).to.equal("CONFIRMED");
    expect(confirmedRes.body.transaction.gas_used).to.equal("48200");

    const listRes = await request(app)
      .get("/api/transactions")
      .query({ address: sender, chainId: 31337 });
    expect(listRes.status).to.equal(200);
    expect(listRes.body.transactions).to.have.lengthOf(1);
    db.close();
  });

  it("should upsert and filter escrow records", async function () {
    const db = createDatabase(":memory:");
    const { app } = createApp(testConfig, db);
    const payer = ethers.Wallet.createRandom().address;
    const payee = ethers.Wallet.createRandom().address;
    const arbiter = ethers.Wallet.createRandom().address;

    const createRes = await request(app).post("/api/escrows").send({
      escrowId: 1,
      chainId: 31337,
      payer,
      payee,
      arbiter,
      amountWei: ethers.parseEther("2.0").toString(),
      state: "FUNDED",
      delivered: false,
      createdAt: 1700000000,
      deadline: 1700003600,
    });
    expect(createRes.status).to.equal(200);
    expect(createRes.body.escrow.state).to.equal("FUNDED");

    const queryRes = await request(app)
      .get("/api/escrows")
      .query({ address: arbiter, state: "FUNDED" });
    expect(queryRes.status).to.equal(200);
    expect(queryRes.body.escrows).to.have.lengthOf(1);
    db.close();
  });
});
