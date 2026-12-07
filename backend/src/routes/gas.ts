import { Router } from "express";
import Database from "better-sqlite3";
import { ethers } from "ethers";
import * as fs from "fs";
import * as path from "path";
import { z } from "zod";
import {
  classifyCongestion,
  recommendFeeStrategy,
  type UrgencyLevel,
} from "../gas-manager/adaptiveGasManager";
import { evaluateBatchSchedule } from "../batch-manager/adaptiveBatchScheduler";

const snapshotSchema = z.object({
  chainId: z.number().int().positive(),
  blockNumber: z.number().int().nonnegative(),
  baseFeeGwei: z.number().nonnegative(),
  priorityFeeGwei: z.number().nonnegative(),
});

export function createGasRouter(db: Database.Database, rpcUrl: string): Router {
  const router = Router();

  router.get("/estimate", async (req, res) => {
    const urgencyRaw = typeof req.query.urgency === "string" ? req.query.urgency.toUpperCase() : "MEDIUM";
    const urgency: UrgencyLevel =
      urgencyRaw === "LOW" || urgencyRaw === "HIGH" ? urgencyRaw : "MEDIUM";
    const remainingDeadlineSeconds = req.query.deadlineSeconds
      ? Number(req.query.deadlineSeconds)
      : undefined;
    const maxFeeBudgetGwei = req.query.maxBudgetGwei
      ? Number(req.query.maxBudgetGwei)
      : undefined;

    let baseFeeGwei = 1.5;
    let priorityFeeGwei = 1.0;
    let chainId = 31337;
    let blockNumber = 0;
    let source: "live_rpc" | "fallback" = "fallback";

    let provider: ethers.JsonRpcProvider | null = null;
    try {
      provider = new ethers.JsonRpcProvider(rpcUrl);
      const [network, block, feeData] = await Promise.race([
        Promise.all([
          provider.getNetwork(),
          provider.getBlock("latest"),
          provider.getFeeData(),
        ]),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("RPC timeout")), 1500)),
      ]);
      chainId = Number(network.chainId);
      blockNumber = block?.number ?? 0;
      const baseWei = block?.baseFeePerGas ?? feeData.gasPrice ?? 1_500_000_000n;
      const prioWei = feeData.maxPriorityFeePerGas ?? 1_000_000_000n;
      baseFeeGwei = Number(ethers.formatUnits(baseWei, "gwei"));
      priorityFeeGwei = Number(ethers.formatUnits(prioWei, "gwei"));
      source = "live_rpc";

      const congestion = classifyCongestion(baseFeeGwei);
      db.prepare(
        `INSERT INTO gas_snapshots (
           chain_id, block_number, base_fee_wei, priority_fee_wei, gas_price_wei, congestion_level, recorded_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        chainId,
        blockNumber,
        baseWei.toString(),
        prioWei.toString(),
        (baseWei + prioWei).toString(),
        congestion,
        Math.floor(Date.now() / 1000)
      );
    } catch {
      source = "fallback";
    } finally {
      provider?.destroy();
    }

    const histRows = db
      .prepare(`SELECT base_fee_wei FROM gas_snapshots ORDER BY id DESC LIMIT 20`)
      .all() as Array<{ base_fee_wei: string | null }>;
    const historicalBaseFeesGwei = histRows
      .filter((r) => r.base_fee_wei)
      .map((r) => Number(ethers.formatUnits(r.base_fee_wei!, "gwei")));

    const recommendation = recommendFeeStrategy({
      baseFeeGwei,
      priorityFeeGwei,
      historicalBaseFeesGwei,
      urgency,
      remainingDeadlineSeconds:
        remainingDeadlineSeconds !== undefined && Number.isFinite(remainingDeadlineSeconds)
          ? remainingDeadlineSeconds
          : undefined,
      maxFeeBudgetGwei:
        maxFeeBudgetGwei !== undefined && Number.isFinite(maxFeeBudgetGwei)
          ? maxFeeBudgetGwei
          : undefined,
    });

    res.status(200).json({
      source,
      chainId,
      blockNumber,
      recommendation,
    });
  });

  router.get("/history", (_req, res) => {
    const rows = db
      .prepare(`SELECT * FROM gas_snapshots ORDER BY id DESC LIMIT 50`)
      .all()
      .reverse();
    res.status(200).json({ snapshots: rows });
  });

  router.post("/snapshot", (req, res) => {
    const parsed = snapshotSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid snapshot payload" });
      return;
    }
    const d = parsed.data;
    const baseWei = ethers.parseUnits(d.baseFeeGwei.toString(), "gwei");
    const prioWei = ethers.parseUnits(d.priorityFeeGwei.toString(), "gwei");
    const congestion = classifyCongestion(d.baseFeeGwei);
    const now = Math.floor(Date.now() / 1000);

    db.prepare(
      `INSERT INTO gas_snapshots (
         chain_id, block_number, base_fee_wei, priority_fee_wei, gas_price_wei, congestion_level, recorded_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      d.chainId,
      d.blockNumber,
      baseWei.toString(),
      prioWei.toString(),
      (baseWei + prioWei).toString(),
      congestion,
      now
    );

    res.status(200).json({ recorded: true, congestion });
  });

  router.post("/schedule-decision", (req, res) => {
    const now = Math.floor(Date.now() / 1000);
    const baseFeeGwei = Number(req.body?.baseFeeGwei ?? 15);
    const priorityFeeGwei = Number(req.body?.priorityFeeGwei ?? 1.5);
    const maxBatchSize = Number(req.body?.maxBatchSize ?? 20);
    const favorableBaseFeeGwei = Number(req.body?.favorableBaseFeeGwei ?? 20);

    const pending = db
      .prepare(
        `SELECT expires_at, created_at FROM offline_authorizations
         WHERE status IN ('PENDING_SYNC', 'ACCEPTED_OFFLINE')`
      )
      .all() as Array<{ expires_at: number; created_at: number }>;

    const earliestDeadlineRemainingSec =
      pending.length > 0
        ? Math.min(...pending.map((p) => p.expires_at - now))
        : null;
    const oldestQueuedAgeSec =
      pending.length > 0 ? Math.max(...pending.map((p) => now - p.created_at)) : 0;

    const gasRecommendation = recommendFeeStrategy({
      baseFeeGwei,
      priorityFeeGwei,
      urgency: "MEDIUM",
      remainingDeadlineSeconds: earliestDeadlineRemainingSec ?? undefined,
    });

    const decision = evaluateBatchSchedule({
      pendingCount: pending.length,
      earliestDeadlineRemainingSec,
      oldestQueuedAgeSec,
      gasRecommendation,
      config: { maxBatchSize, favorableBaseFeeGwei },
    });

    res.status(200).json({
      pendingCount: pending.length,
      gasRecommendation,
      decision,
    });
  });

  router.get("/benchmarks", (_req, res) => {
    const benchmarkPath = path.resolve(
      __dirname,
      "../../../research/results/gas_comparison_phase5.json"
    );
    if (!fs.existsSync(benchmarkPath)) {
      res.status(404).json({
        error: "Phase 5 gas benchmarks not generated yet. Run GasComparison.test.ts.",
      });
      return;
    }
    const data = JSON.parse(fs.readFileSync(benchmarkPath, "utf8"));
    res.status(200).json(data);
  });

  return router;
}
