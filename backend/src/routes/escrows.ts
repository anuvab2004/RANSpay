import { Router } from "express";
import Database from "better-sqlite3";
import { ethers } from "ethers";
import { z } from "zod";

const upsertEscrowSchema = z.object({
  escrowId: z.number().int().positive(),
  chainId: z.number().int().positive(),
  payer: z.string().refine((v) => ethers.isAddress(v), "Invalid payer"),
  payee: z.string().refine((v) => ethers.isAddress(v), "Invalid payee"),
  arbiter: z.string().refine((v) => ethers.isAddress(v), "Invalid arbiter"),
  amountWei: z.string().regex(/^\d+$/),
  state: z.enum(["CREATED", "FUNDED", "RELEASED", "DISPUTED", "REFUNDED", "CANCELLED"]),
  delivered: z.boolean(),
  createdAt: z.number().int().nonnegative(),
  deadline: z.number().int().nonnegative(),
  txHash: z.string().optional(),
});

export function createEscrowsRouter(db: Database.Database): Router {
  const router = Router();

  router.post("/", (req, res) => {
    const parsed = upsertEscrowSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid escrow payload", details: parsed.error.flatten() });
      return;
    }

    const d = parsed.data;
    const payer = ethers.getAddress(d.payer);
    const payee = ethers.getAddress(d.payee);
    const arbiter = ethers.getAddress(d.arbiter);

    db.prepare(
      `INSERT INTO escrows (
         escrow_id, chain_id, payer, payee, arbiter, amount_wei,
         state, delivered, created_at, deadline, tx_hash
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(escrow_id, chain_id) DO UPDATE SET
         amount_wei = excluded.amount_wei,
         state = excluded.state,
         delivered = excluded.delivered,
         tx_hash = COALESCE(excluded.tx_hash, escrows.tx_hash)`
    ).run(
      d.escrowId,
      d.chainId,
      payer,
      payee,
      arbiter,
      d.amountWei,
      d.state,
      d.delivered ? 1 : 0,
      d.createdAt,
      d.deadline,
      d.txHash ?? null
    );

    const saved = db
      .prepare("SELECT * FROM escrows WHERE escrow_id = ? AND chain_id = ?")
      .get(d.escrowId, d.chainId);
    res.status(200).json({ escrow: saved });
  });

  router.get("/", (req, res) => {
    const address = typeof req.query.address === "string" ? req.query.address : undefined;
    const chainId = req.query.chainId ? Number(req.query.chainId) : undefined;
    const state = typeof req.query.state === "string" ? req.query.state : undefined;

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (address && ethers.isAddress(address)) {
      const normalized = ethers.getAddress(address);
      clauses.push("(payer = ? OR payee = ? OR arbiter = ?)");
      params.push(normalized, normalized, normalized);
    }
    if (chainId && Number.isFinite(chainId)) {
      clauses.push("chain_id = ?");
      params.push(chainId);
    }
    if (state) {
      clauses.push("state = ?");
      params.push(state);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = db
      .prepare(`SELECT * FROM escrows ${whereSql} ORDER BY escrow_id DESC LIMIT 100`)
      .all(...params);

    res.status(200).json({ escrows: rows });
  });

  return router;
}
