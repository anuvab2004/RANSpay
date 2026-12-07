import { Router } from "express";
import { ethers } from "ethers";
import { z } from "zod";
import type { SyncQueueService } from "../synchronization/syncQueueService";
import type { RelayerService } from "../relayer/relayerService";

const authSchema = z.object({
  payer: z.string().refine((v) => ethers.isAddress(v), "Invalid payer"),
  payee: z.string().refine((v) => ethers.isAddress(v), "Invalid payee"),
  amountWei: z.string().regex(/^\d+$/),
  nonce: z.string().regex(/^\d+$/),
  requestId: z.string().min(4),
  issuedAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().nonnegative(),
  chainId: z.number().int().positive(),
  verifyingContract: z.string().refine((v) => ethers.isAddress(v), "Invalid contract"),
});

const submitSchema = z.object({
  auth: authSchema,
  signature: z.string().min(130),
  immediateRelay: z.boolean().optional(),
});

const batchSchema = z.object({
  items: z
    .array(
      z.object({
        auth: authSchema,
        signature: z.string().min(130),
      })
    )
    .min(1)
    .max(50),
});

export function createOfflineRouter(
  syncQueue: SyncQueueService,
  relayer: RelayerService
): Router {
  const router = Router();

  router.post("/submit", async (req, res) => {
    const parsed = submitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid offline authorization payload" });
      return;
    }

    try {
      const enqueued = await syncQueue.enqueueAuthorization(
        parsed.data.auth,
        parsed.data.signature
      );

      let syncSummary = null;
      if (parsed.data.immediateRelay && relayer.isConfigured() && !enqueued.duplicate) {
        syncSummary = await syncQueue.processSyncQueue();
      }

      res.status(200).json({
        ...enqueued,
        relayerConfigured: relayer.isConfigured(),
        syncSummary,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to enqueue authorization",
      });
    }
  });

  router.post("/batch", async (req, res) => {
    const parsed = batchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid batch payload (1-50 items required)" });
      return;
    }

    const results = [];
    for (const item of parsed.data.items) {
      try {
        const r = await syncQueue.enqueueAuthorization(item.auth, item.signature);
        results.push(r);
      } catch (err) {
        results.push({
          error: err instanceof Error ? err.message : "Rejected",
        });
      }
    }

    const batchOutcome = relayer.isConfigured()
      ? await relayer.relayBatch(parsed.data.items)
      : { success: false, error: "Relayer unconfigured; items queued for manual sync." };

    res.status(200).json({
      enqueued: results,
      batchOutcome,
    });
  });

  router.post("/sync", async (_req, res) => {
    const summary = await syncQueue.processSyncQueue();
    res.status(200).json({
      relayerConfigured: relayer.isConfigured(),
      summary,
    });
  });

  router.get("/authorizations", (req, res) => {
    const address = typeof req.query.address === "string" ? req.query.address : undefined;
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const chainId = req.query.chainId ? Number(req.query.chainId) : undefined;

    const authorizations = syncQueue.listAuthorizations({
      address,
      status,
      chainId: chainId && Number.isFinite(chainId) ? chainId : undefined,
    });
    res.status(200).json({
      relayerConfigured: relayer.isConfigured(),
      authorizations,
    });
  });

  return router;
}
