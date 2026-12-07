import express, { Express } from "express";
import cors from "cors";
import helmet from "helmet";
import Database from "better-sqlite3";
import { AppConfig } from "./config/env";
import { AuthService } from "./services/authService";
import { RelayerService } from "./relayer/relayerService";
import { SyncQueueService } from "./synchronization/syncQueueService";
import { EventIndexer } from "./services/eventIndexer";
import { createHealthRouter } from "./routes/health";
import { createAuthRouter } from "./routes/auth";
import { createTransactionsRouter } from "./routes/transactions";
import { createEscrowsRouter } from "./routes/escrows";
import { createOfflineRouter } from "./routes/offline";
import { createIndexerRouter } from "./routes/indexer";
import { createGasRouter } from "./routes/gas";
import { createResearchRouter } from "./routes/research";
import { apiRateLimiter } from "./middleware/rateLimiter";
import { errorHandler } from "./middleware/errorHandler";

export interface AppContext {
  app: Express;
  db: Database.Database;
  authService: AuthService;
}

export function createApp(config: AppConfig, db: Database.Database): AppContext {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigin,
      credentials: false,
    })
  );
  app.use(express.json({ limit: "1mb" }));
  app.use("/api", apiRateLimiter);

  const authService = new AuthService(
    db,
    config.authSessionSecret,
    config.authChallengeTtlSeconds,
    config.authSessionTtlSeconds
  );
  const relayer = new RelayerService(config.rpcUrl, config.relayerPrivateKey);
  const syncQueue = new SyncQueueService(db, relayer);
  const eventIndexer = new EventIndexer(db, config.rpcUrl);

  app.use("/api/health", createHealthRouter(db, config.rpcUrl));
  app.use("/api/auth", createAuthRouter(authService));
  app.use("/api/transactions", createTransactionsRouter(db));
  app.use("/api/escrows", createEscrowsRouter(db));
  app.use("/api/offline", createOfflineRouter(syncQueue, relayer));
  app.use("/api/indexer", createIndexerRouter(eventIndexer));
  app.use("/api/gas", createGasRouter(db, config.rpcUrl));
  app.use("/api/research", createResearchRouter());

  app.use((_req, res) => {
    res.status(404).json({ error: "Endpoint not found" });
  });

  app.use(errorHandler);

  return { app, db, authService };
}
