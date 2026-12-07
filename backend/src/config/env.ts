import * as dotenv from "dotenv";
import * as path from "path";

dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config();

export interface AppConfig {
  port: number;
  nodeEnv: string;
  corsOrigin: string;
  sqliteDbPath: string;
  rpcUrl: string;
  relayerPrivateKey?: string;
  authSessionSecret: string;
  authChallengeTtlSeconds: number;
  authSessionTtlSeconds: number;
}

export function loadConfig(): AppConfig {
  const port = Number(process.env.PORT || 4000);
  const authChallengeTtlSeconds = Number(process.env.AUTH_CHALLENGE_TTL_SECONDS || 300);
  const authSessionTtlSeconds = Number(process.env.AUTH_SESSION_TTL_SECONDS || 86400);

  return {
    port: Number.isFinite(port) ? port : 4000,
    nodeEnv: process.env.NODE_ENV || "development",
    corsOrigin: process.env.CORS_ORIGIN || "http://localhost:5173",
    sqliteDbPath:
      process.env.SQLITE_DB_PATH || path.resolve(__dirname, "../../data/p2p_payment.db"),
    rpcUrl: process.env.RPC_URL || process.env.HARDHAT_RPC_URL || "http://127.0.0.1:8545",
    relayerPrivateKey: process.env.RELAYER_PRIVATE_KEY || undefined,
    authSessionSecret:
      process.env.AUTH_SESSION_SECRET || "dev-local-session-secret-change-in-production",
    authChallengeTtlSeconds:
      Number.isFinite(authChallengeTtlSeconds) && authChallengeTtlSeconds > 0
        ? authChallengeTtlSeconds
        : 300,
    authSessionTtlSeconds:
      Number.isFinite(authSessionTtlSeconds) && authSessionTtlSeconds > 0
        ? authSessionTtlSeconds
        : 86400,
  };
}
