import { Router } from "express";
import Database from "better-sqlite3";
import { ethers } from "ethers";

export function createHealthRouter(db: Database.Database, rpcUrl: string): Router {
  const router = Router();

  router.get("/", async (_req, res) => {
    let dbOk = false;
    try {
      db.prepare("SELECT 1").get();
      dbOk = true;
    } catch {
      dbOk = false;
    }

    let blockchainStatus: {
      connected: boolean;
      chainId?: number;
      blockNumber?: number;
      error?: string;
    } = { connected: false };

    let provider: ethers.JsonRpcProvider | null = null;
    try {
      provider = new ethers.JsonRpcProvider(rpcUrl);
      const timeoutMs = 1500;
      const [network, blockNumber] = await Promise.race([
        Promise.all([provider.getNetwork(), provider.getBlockNumber()]),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("RPC timeout")), timeoutMs)
        ),
      ]);
      blockchainStatus = {
        connected: true,
        chainId: Number(network.chainId),
        blockNumber,
      };
    } catch (err) {
      blockchainStatus = {
        connected: false,
        error: err instanceof Error ? err.message : "RPC unreachable",
      };
    } finally {
      provider?.destroy();
    }

    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? "ok" : "degraded",
      service: "p2p-payment-backend",
      database: dbOk ? "connected" : "error",
      blockchain: blockchainStatus,
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
