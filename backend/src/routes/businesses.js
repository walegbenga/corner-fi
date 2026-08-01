import { Router } from "express";
import { query, queryOne } from "../db/index.js";
import { randomUUID } from "node:crypto";
import { readSession, requireSession } from "../middleware/auth.js";
import { writeLimiter } from "../middleware/rateLimit.js";
import { validateBody, validateQuery, schemas } from "../lib/validate.js";

export const businessesRouter = Router();
businessesRouter.use(readSession);

/** GET /api/businesses — directory with basic filters (category, city, search). Public. */
businessesRouter.get("/", validateQuery(schemas.businessListQuery), async (req, res, next) => {
  try {
    const { category, city, q } = req.query;
    let sql = `SELECT * FROM businesses WHERE status = 'approved'`;
    const params = [];
    if (category) {
      params.push(category);
      sql += ` AND category = $${params.length}`;
    }
    if (city) {
      params.push(city);
      sql += ` AND city = $${params.length}`;
    }
    if (q) {
      params.push(`%${q}%`);
      sql += ` AND (name ILIKE $${params.length} OR symbol ILIKE $${params.length})`;
    }
    res.json({ businesses: await query(sql, params) });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/businesses/apply
 * Public onboarding form submission — lands in 'pending' for admin review.
 * This is the one write this router keeps: it's a request to be considered,
 * not a financial action, so it doesn't belong on-chain the way invest/
 * reportRevenue/claim do — see the note below on why those are gone.
 */
businessesRouter.post(
  "/apply",
  writeLimiter,
  requireSession,
  validateBody(schemas.businessApply),
  async (req, res, next) => {
    try {
      const { name, symbol, category, city, state, tagline, perk, investorCapUsd } = req.body;
      const id = randomUUID();
      await query(
        `INSERT INTO businesses (id, name, symbol, category, city, state, owner_wallet, status, tagline, perk, investor_cap_usd)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8, $9, $10)`,
        [id, name, symbol, category, city, state, req.wallet, tagline, perk, investorCapUsd]
      );
      res.status(201).json({ id, status: "pending" });
    } catch (err) {
      if (err.code === "23505") {
        // Postgres unique_violation — not currently enforced by a constraint
        // on symbol, but leaving this handled means adding one later (e.g.
        // "tickers must be globally unique") doesn't require touching this
        // route again, just the migration.
        return res.status(409).json({ error: "conflict", message: "That symbol may already be taken." });
      }
      next(err);
    }
  }
);

/**
 * Investing, revenue reporting, and claiming used to have backend
 * direct-write fallback routes here (gated by SIMULATE_CHAIN). Those are
 * gone now, not just disabled: the frontend calls RevenuePool.invest() /
 * .reportRevenueSigned() / .claim() directly against the chain via the
 * connected wallet (see frontend/src/lib/contracts.js), and the chain event
 * indexer (chain/indexer.js) is the only path by which that activity ever
 * reaches this database. There is no code path left in this backend that
 * can create an investment, receipt, or claim row without a real on-chain
 * transaction behind it — removing the SIMULATE_CHAIN branch removed the
 * last one.
 */
