import { loadConfig } from "./config/env";
import { createDatabase } from "./database/sqlite";
import { createApp } from "./app";
import { logEvent } from "./utils/logger";

const config = loadConfig();
const db = createDatabase(config.sqliteDbPath);
const { app } = createApp(config, db);

const server = app.listen(config.port, () => {
  logEvent("info", "Backend server started", {
    port: config.port,
    nodeEnv: config.nodeEnv,
    sqliteDbPath: config.sqliteDbPath,
    rpcUrl: config.rpcUrl,
  });
});

function shutdown(): void {
  logEvent("info", "Shutting down backend server");
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
