import { Router } from "express";
import type { EventIndexer } from "../services/eventIndexer";

export function createIndexerRouter(indexer: EventIndexer): Router {
  const router = Router();

  router.post("/sync", async (_req, res) => {
    try {
      const result = await indexer.syncAllEvents();
      res.status(200).json(result);
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : "Blockchain RPC unavailable for indexing",
      });
    }
  });

  return router;
}
