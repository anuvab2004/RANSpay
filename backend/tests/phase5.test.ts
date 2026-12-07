import { expect } from "chai";
import request from "supertest";
import { createDatabase } from "../src/database/sqlite";
import { createApp } from "../src/app";
import { AppConfig } from "../src/config/env";
import {
  computeReplacementFees,
  recommendFeeStrategy,
} from "../src/gas-manager/adaptiveGasManager";
import { evaluateBatchSchedule } from "../src/batch-manager/adaptiveBatchScheduler";

describe("Phase 5: Adaptive Gas Manager & Batch Scheduler", function () {
  const testConfig: AppConfig = {
    port: 4005,
    nodeEnv: "test",
    corsOrigin: "http://localhost:5173",
    sqliteDbPath: ":memory:",
    rpcUrl: "http://127.0.0.1:8545",
    authSessionSecret: "test-secret-key",
    authChallengeTtlSeconds: 300,
    authSessionTtlSeconds: 3600,
  };

  it("should defer low-urgency transactions during high congestion and prioritize approaching deadlines", function () {
    const lowUrgencyHighCongestion = recommendFeeStrategy({
      baseFeeGwei: 55,
      priorityFeeGwei: 2.0,
      urgency: "LOW",
      remainingDeadlineSeconds: 7200,
    });
    expect(lowUrgencyHighCongestion.congestion).to.equal("HIGH");
    expect(lowUrgencyHighCongestion.strategy).to.equal("DEFER");

    const approachingDeadline = recommendFeeStrategy({
      baseFeeGwei: 30,
      priorityFeeGwei: 2.0,
      urgency: "LOW",
      remainingDeadlineSeconds: 120,
      maxFeeBudgetGwei: 60,
    });
    expect(approachingDeadline.effectiveUrgency).to.equal("HIGH");
    expect(approachingDeadline.strategy).to.equal("SUBMIT_PRIORITY");
    expect(approachingDeadline.withinBudget).to.equal(true);

    const overBudget = recommendFeeStrategy({
      baseFeeGwei: 50,
      priorityFeeGwei: 3.0,
      urgency: "HIGH",
      maxFeeBudgetGwei: 20,
    });
    expect(overBudget.withinBudget).to.equal(false);
    expect(overBudget.strategy).to.equal("EXCEEDS_BUDGET");
  });

  it("should compute >= 12.5% EIP-1559 replacement fee bump", function () {
    const bumped = computeReplacementFees(10_000_000_000n, 1_000_000_000n);
    expect(bumped.maxFeePerGas >= 11_250_000_000n).to.equal(true);
    expect(bumped.maxPriorityFeePerGas >= 1_125_000_000n).to.equal(true);
  });

  it("should decide between immediate urgent settlement, batch ready, and deferring", function () {
    const highGasRec = recommendFeeStrategy({
      baseFeeGwei: 45,
      priorityFeeGwei: 2.0,
      urgency: "MEDIUM",
    });

    const waitDecision = evaluateBatchSchedule({
      pendingCount: 4,
      earliestDeadlineRemainingSec: 3600,
      oldestQueuedAgeSec: 30,
      gasRecommendation: highGasRec,
    });
    expect(waitDecision.action).to.equal("WAIT_FOR_BATCH_OR_LOWER_GAS");

    const urgentDecision = evaluateBatchSchedule({
      pendingCount: 4,
      earliestDeadlineRemainingSec: 90,
      oldestQueuedAgeSec: 30,
      gasRecommendation: highGasRec,
    });
    expect(urgentDecision.action).to.equal("SETTLE_NOW_URGENT");

    const batchReadyDecision = evaluateBatchSchedule({
      pendingCount: 20,
      earliestDeadlineRemainingSec: 3600,
      oldestQueuedAgeSec: 30,
      gasRecommendation: highGasRec,
    });
    expect(batchReadyDecision.action).to.equal("SETTLE_BATCH_READY");
  });

  it("should expose /api/gas/estimate, /api/gas/snapshot, /api/gas/history, and /api/gas/benchmarks", async function () {
    const db = createDatabase(":memory:");
    const { app } = createApp(testConfig, db);

    await request(app).post("/api/gas/snapshot").send({
      chainId: 31337,
      blockNumber: 10,
      baseFeeGwei: 12.5,
      priorityFeeGwei: 1.5,
    });

    const histRes = await request(app).get("/api/gas/history");
    expect(histRes.status).to.equal(200);
    expect(histRes.body.snapshots).to.have.lengthOf(1);

    const estRes = await request(app)
      .get("/api/gas/estimate")
      .query({ urgency: "MEDIUM", maxBudgetGwei: 50 });
    expect(estRes.status).to.equal(200);
    expect(estRes.body.recommendation.strategy).to.be.a("string");

    const benchRes = await request(app).get("/api/gas/benchmarks");
    expect(benchRes.status).to.equal(200);
    expect(benchRes.body.contractComparisons).to.be.an("array");
    expect(benchRes.body.batchResults).to.have.lengthOf(5);
    db.close();
  });
});
