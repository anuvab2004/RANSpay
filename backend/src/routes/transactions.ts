import { Router } from "express";
import Database from "better-sqlite3";
import { ethers } from "ethers";
import { z } from "zod";

const upsertTxSchema = z.object({
  txHash: z.string().min(10).max(100),
  paymentMode: z.enum(["DIRECT_P2P", "ESCROW", "WITHDRAWAL", "OFFLINE_SETTLEMENT"]),
  sender: z.string().refine((v) => ethers.isAddress(v), "Invalid sender address"),
  recipient: z.string().refine((v) => ethers.isAddress(v), "Invalid recipient address"),
  amountWei: z.string().regex(/^\d+$/),
  status: z.enum(["PENDING", "CONFIRMED", "FAILED", "REJECTED"]),
  chainId: z.number().int().positive(),
  blockNumber: z.number().int().nonnegative().optional(),
  gasUsed: z.string().regex(/^\d+$/).optional(),
  effectiveGasPrice: z.string().regex(/^\d+$/).optional(),
  feeWei: z.string().regex(/^\d+$/).optional(),
  confirmedAt: z.number().int().nonnegative().optional(),
});

export function createTransactionsRouter(db: Database.Database): Router {
  const router = Router();

  router.post("/", (req, res) => {
    const parsed = upsertTxSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid transaction payload", details: parsed.error.flatten() });
      return;
    }

    const d = parsed.data;
    const now = Math.floor(Date.now() / 1000);
    const sender = ethers.getAddress(d.sender);
    const recipient = ethers.getAddress(d.recipient);

    db.prepare(
      `INSERT INTO transactions (
         tx_hash, payment_mode, sender, recipient, amount_wei, status,
         chain_id, block_number, gas_used, effective_gas_price, fee_wei,
         created_at, confirmed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tx_hash) DO UPDATE SET
         status = excluded.status,
         block_number = COALESCE(excluded.block_number, transactions.block_number),
         gas_used = COALESCE(excluded.gas_used, transactions.gas_used),
         effective_gas_price = COALESCE(excluded.effective_gas_price, transactions.effective_gas_price),
         fee_wei = COALESCE(excluded.fee_wei, transactions.fee_wei),
         confirmed_at = COALESCE(excluded.confirmed_at, transactions.confirmed_at)`
    ).run(
      d.txHash,
      d.paymentMode,
      sender,
      recipient,
      d.amountWei,
      d.status,
      d.chainId,
      d.blockNumber ?? null,
      d.gasUsed ?? null,
      d.effectiveGasPrice ?? null,
      d.feeWei ?? null,
      now,
      d.confirmedAt ?? null
    );

    const saved = db
      .prepare("SELECT * FROM transactions WHERE tx_hash = ?")
      .get(d.txHash);
    res.status(200).json({ transaction: saved });
  });

  router.get("/", (req, res) => {
    const address = typeof req.query.address === "string" ? req.query.address : undefined;
    const paymentMode = typeof req.query.paymentMode === "string" ? req.query.paymentMode : undefined;
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const search = typeof req.query.search === "string" ? req.query.search.trim() : undefined;
    const chainId = req.query.chainId ? Number(req.query.chainId) : undefined;
    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 200);

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (address && ethers.isAddress(address)) {
      const normalized = ethers.getAddress(address);
      clauses.push("(sender = ? OR recipient = ?)");
      params.push(normalized, normalized);
    }
    if (paymentMode) {
      clauses.push("payment_mode = ?");
      params.push(paymentMode);
    }
    if (status) {
      clauses.push("status = ?");
      params.push(status);
    }
    if (chainId && Number.isFinite(chainId)) {
      clauses.push("chain_id = ?");
      params.push(chainId);
    }
    if (search) {
      clauses.push("(tx_hash LIKE ? OR sender LIKE ? OR recipient LIKE ?)");
      const like = `%${search}%`;
      params.push(like, like, like);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    params.push(limit);

    const rows = db
      .prepare(
        `SELECT * FROM transactions ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ?`
      )
      .all(...params);

    res.status(200).json({ transactions: rows });
  });

  router.get("/export", (req, res) => {
    const address = typeof req.query.address === "string" ? req.query.address : undefined;
    const paymentMode = typeof req.query.paymentMode === "string" ? req.query.paymentMode : undefined;
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const chainId = req.query.chainId ? Number(req.query.chainId) : undefined;

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (address && ethers.isAddress(address)) {
      const normalized = ethers.getAddress(address);
      clauses.push("(sender = ? OR recipient = ?)");
      params.push(normalized, normalized);
    }
    if (paymentMode) {
      clauses.push("payment_mode = ?");
      params.push(paymentMode);
    }
    if (status) {
      clauses.push("status = ?");
      params.push(status);
    }
    if (chainId && Number.isFinite(chainId)) {
      clauses.push("chain_id = ?");
      params.push(chainId);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = db
      .prepare(`SELECT * FROM transactions ${whereSql} ORDER BY created_at DESC, id DESC LIMIT 1000`)
      .all(...params) as Array<Record<string, unknown>>;

    const headers = [
      "tx_hash",
      "payment_mode",
      "sender",
      "recipient",
      "amount_wei",
      "status",
      "chain_id",
      "block_number",
      "gas_used",
      "fee_wei",
      "created_at",
      "confirmed_at",
    ];
    const escapeCsv = (val: unknown) => {
      const s = val === null || val === undefined ? "" : String(val);
      return `"${s.replace(/"/g, '""')}"`;
    };
    const lines = [
      headers.join(","),
      ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(",")),
    ];

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="transactions.csv"');
    res.status(200).send(lines.join("\n"));
  });

  return router;
}
