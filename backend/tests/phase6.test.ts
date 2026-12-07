import { expect } from "chai";
import request from "supertest";
import { createDatabase } from "../src/database/sqlite";
import { createApp } from "../src/app";
import { AppConfig } from "../src/config/env";

describe("Phase 6: Research Results Endpoint", function () {
  const testConfig: AppConfig = {
    port: 4006,
    nodeEnv: "test",
    corsOrigin: "http://localhost:5173",
    sqliteDbPath: ":memory:",
    rpcUrl: "http://127.0.0.1:8545",
    authSessionSecret: "test-secret-key",
    authChallengeTtlSeconds: 300,
    authSessionTtlSeconds: 3600,
  };

  it("should return measured research experiment results and coverage summary", async function () {
    const db = createDatabase(":memory:");
    const { app } = createApp(testConfig, db);

    const res = await request(app).get("/api/research/results");
    expect(res.status).to.equal(200);
    expect(res.body.coverageSummary.overallLinesPct).to.be.greaterThanOrEqual(90);
    expect(res.body.gasBenchmarks).to.not.be.null;
    db.close();
  });
});
