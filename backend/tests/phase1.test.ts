import { expect } from "chai";
import request from "supertest";
import { ethers } from "ethers";
import { createDatabase } from "../src/database/sqlite";
import { createApp } from "../src/app";
import { AppConfig } from "../src/config/env";

describe("Phase 1: Backend Health, SQLite & Signed Wallet Auth", function () {
  const testConfig: AppConfig = {
    port: 4001,
    nodeEnv: "test",
    corsOrigin: "http://localhost:5173",
    sqliteDbPath: ":memory:",
    rpcUrl: "http://127.0.0.1:8545",
    authSessionSecret: "test-secret-key",
    authChallengeTtlSeconds: 300,
    authSessionTtlSeconds: 3600,
  };

  it("should initialize SQLite tables and pass /api/health", async function () {
    const db = createDatabase(":memory:");
    const { app } = createApp(testConfig, db);

    const res = await request(app).get("/api/health");
    expect(res.status).to.equal(200);
    expect(res.body.status).to.equal("ok");
    expect(res.body.database).to.equal("connected");

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as Array<{ name: string }>;
    const names = tables.map((t) => t.name);
    expect(names).to.include.members([
      "auth_nonces",
      "transactions",
      "escrows",
      "offline_authorizations",
      "sync_queue",
      "gas_snapshots",
      "experiment_results",
      "sms_messages",
    ]);
    db.close();
  });

  it("should verify a MetaMask-style signed challenge and reject replay attacks", async function () {
    const db = createDatabase(":memory:");
    const { app } = createApp(testConfig, db);
    const wallet = ethers.Wallet.createRandom();

    const challengeRes = await request(app)
      .post("/api/auth/challenge")
      .send({ address: wallet.address, chainId: 31337 });

    expect(challengeRes.status).to.equal(200);
    expect(challengeRes.body.nonce).to.be.a("string");
    expect(challengeRes.body.message).to.include(wallet.address);

    const signature = await wallet.signMessage(challengeRes.body.message);

    // First verification succeeds
    const verifyRes = await request(app).post("/api/auth/verify").send({
      address: wallet.address,
      nonce: challengeRes.body.nonce,
      signature,
    });

    expect(verifyRes.status).to.equal(200);
    expect(verifyRes.body.token).to.be.a("string");
    expect(verifyRes.body.session.address).to.equal(wallet.address);

    // Session token validation succeeds
    const sessionRes = await request(app)
      .get("/api/auth/session")
      .set("Authorization", `Bearer ${verifyRes.body.token}`);
    expect(sessionRes.status).to.equal(200);
    expect(sessionRes.body.authenticated).to.equal(true);

    // Replay of the exact same nonce + signature MUST be rejected
    const replayRes = await request(app).post("/api/auth/verify").send({
      address: wallet.address,
      nonce: challengeRes.body.nonce,
      signature,
    });
    expect(replayRes.status).to.equal(401);
    expect(replayRes.body.error).to.include("replay");

    db.close();
  });

  it("should reject signatures from a different wallet address", async function () {
    const db = createDatabase(":memory:");
    const { app } = createApp(testConfig, db);
    const victimWallet = ethers.Wallet.createRandom();
    const attackerWallet = ethers.Wallet.createRandom();

    const challengeRes = await request(app)
      .post("/api/auth/challenge")
      .send({ address: victimWallet.address, chainId: 31337 });

    const forgedSignature = await attackerWallet.signMessage(challengeRes.body.message);

    const verifyRes = await request(app).post("/api/auth/verify").send({
      address: victimWallet.address,
      nonce: challengeRes.body.nonce,
      signature: forgedSignature,
    });

    expect(verifyRes.status).to.equal(401);
    db.close();
  });
});
