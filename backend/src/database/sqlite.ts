import Database from "better-sqlite3";
import * as fs from "fs";
import * as path from "path";

/**
 * Initializes the SQLite database used strictly for off-chain indexing,
 * authentication nonces, synchronization queues, and research metrics.
 * Blockchain smart contracts remain the authoritative source of balances and settlement.
 */
export function createDatabase(dbPath: string): Database.Database {
  if (dbPath !== ":memory:") {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_nonces (
      nonce TEXT PRIMARY KEY,
      address TEXT NOT NULL,
      chain_id INTEGER NOT NULL,
      message TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_auth_nonces_address ON auth_nonces(address);

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tx_hash TEXT UNIQUE,
      payment_mode TEXT NOT NULL,
      sender TEXT NOT NULL,
      recipient TEXT NOT NULL,
      amount_wei TEXT NOT NULL,
      status TEXT NOT NULL,
      chain_id INTEGER NOT NULL,
      block_number INTEGER,
      gas_used TEXT,
      effective_gas_price TEXT,
      fee_wei TEXT,
      created_at INTEGER NOT NULL,
      confirmed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_tx_sender ON transactions(sender);
    CREATE INDEX IF NOT EXISTS idx_tx_recipient ON transactions(recipient);
    CREATE INDEX IF NOT EXISTS idx_tx_status ON transactions(status);

    CREATE TABLE IF NOT EXISTS escrows (
      escrow_id INTEGER NOT NULL,
      chain_id INTEGER NOT NULL,
      payer TEXT NOT NULL,
      payee TEXT NOT NULL,
      arbiter TEXT NOT NULL,
      amount_wei TEXT NOT NULL,
      state TEXT NOT NULL,
      delivered INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      deadline INTEGER NOT NULL,
      tx_hash TEXT,
      PRIMARY KEY (escrow_id, chain_id)
    );

    CREATE TABLE IF NOT EXISTS offline_authorizations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payer TEXT NOT NULL,
      payee TEXT NOT NULL,
      amount_wei TEXT NOT NULL,
      nonce TEXT NOT NULL,
      request_id TEXT NOT NULL,
      issued_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      chain_id INTEGER NOT NULL,
      verifying_contract TEXT NOT NULL,
      signature TEXT NOT NULL,
      status TEXT NOT NULL,
      tx_hash TEXT,
      failure_reason TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (payer, nonce, chain_id)
    );
    CREATE INDEX IF NOT EXISTS idx_offline_status ON offline_authorizations(status);

    CREATE TABLE IF NOT EXISTS sync_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      authorization_id INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_retry_at INTEGER NOT NULL,
      last_error TEXT,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (authorization_id) REFERENCES offline_authorizations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS gas_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chain_id INTEGER NOT NULL,
      block_number INTEGER NOT NULL,
      base_fee_wei TEXT,
      priority_fee_wei TEXT,
      gas_price_wei TEXT,
      congestion_level TEXT NOT NULL,
      recorded_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS experiment_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      experiment_name TEXT NOT NULL,
      model_name TEXT NOT NULL,
      batch_size INTEGER,
      congestion_level TEXT,
      gas_used TEXT,
      avg_gas_per_payment TEXT,
      total_fee_wei TEXT,
      confirmation_ms INTEGER,
      success_rate REAL,
      deadline_miss_rate REAL,
      is_simulated INTEGER NOT NULL DEFAULT 1,
      metadata_json TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sms_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_phone TEXT NOT NULL,
      message_id TEXT UNIQUE NOT NULL,
      payload TEXT NOT NULL,
      status TEXT NOT NULL,
      tx_hash TEXT,
      created_at INTEGER NOT NULL
    );
  `);

  return db;
}
