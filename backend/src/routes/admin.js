import { Router } from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { query, queryOne } from "../db/index.js";
import { readSession } from "../middleware/auth.js";
import { validateBody, schemas } from "../lib/validate.js";

export const adminRouter = Router();
adminRouter.use(readSession);

/** Rejects a malformed :id before it ever reaches a query — a bad UUID cast
 *  in Postgres would otherwise surface as an opaque 500 via the generic
 *  error handler instead of a clean 400. */
function validUuidParam(req, res, next) {
  if (!z.string().uuid().safeParse(req.params.id).success) {
    return res.status(400).json({ error: "invalid_id", message: "Not a valid business id." });
  }
  next();
}

const ADMIN_WALLETS = (process.env.ADMIN_WALLETS || "")
  .split(",")
  .map((a) => a.trim().toLowerCase())
  .filter(Boolean);

function requireAdmin(req, res, next) {
  if (!req.wallet) {
    return res.status(401).json({ error: "not authenticated", message: "Sign in with your wallet first." });
  }
  if (ADMIN_WALLETS.length === 0) {
    return res.status(503).json({ error: "admin_not_configured", message: "No ADMIN_WALLETS configured on the server yet." });
  }
  if (!ADMIN_WALLETS.includes(req.wallet)) {
    return res.status(403).json({ error: "not_admin", message: "This wallet is not on the admin allowlist." });
  }
  next();
}
adminRouter.use(requireAdmin);

adminRouter.get("/overview", async (req, res, next) => {
  try {
    const totals = await queryOne(`
      SELECT
        (SELECT COUNT(*) FROM businesses WHERE status = 'approved') AS "approvedBusinesses",
        (SELECT COUNT(*) FROM businesses WHERE status = 'pending') AS "pendingBusinesses",
        (SELECT COALESCE(SUM(amount_usd),0) FROM investments) AS "totalLiquidity",
        (SELECT COALESCE(SUM(amount_usd),0) FROM receipts) AS "totalRevenueReported",
        (SELECT COUNT(DISTINCT investor_wallet) FROM investments) AS "totalInvestors"
    `);
    res.json({
      approvedBusinesses: Number(totals.approvedBusinesses),
      pendingBusinesses: Number(totals.pendingBusinesses),
      totalLiquidity: Number(totals.totalLiquidity),
      totalRevenueReported: Number(totals.totalRevenueReported),
      totalInvestors: Number(totals.totalInvestors),
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/businesses", async (req, res, next) => {
  try {
    const { status } = req.query;
    const rows = status
      ? await query(`SELECT * FROM businesses WHERE status = $1 ORDER BY created_at DESC`, [status])
      : await query(`SELECT * FROM businesses ORDER BY created_at DESC`);
    res.json({ businesses: rows });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/admin/businesses/:id/approve
 * The actual on-chain onboarding (CornerFiRegistry.onboardBusiness — minting
 * the B20 token, deploying the RevenuePool with real supply/investor caps) now
 * happens from the admin's own connected wallet in the frontend (direct
 * contract call, same philosophy as investor actions — see contracts.js).
 * This route just persists the resulting addresses once that tx confirms.
 * Body: { cornerToken, poolAddress } — from the on-chain tx receipt.
 */
adminRouter.post("/businesses/:id/approve", validUuidParam, validateBody(schemas.adminApprove), async (req, res, next) => {
  try {
    const { cornerToken, poolAddress } = req.body;
    const result = await query(
      `UPDATE businesses SET status = 'approved', corner_token = $1, pool_address = $2 WHERE id = $3`,
      [cornerToken ?? null, poolAddress ?? null, req.params.id]
    );
    if (result.length === 0 && (await queryOne(`SELECT id FROM businesses WHERE id = $1`, [req.params.id])) === null) {
      return res.status(404).json({ error: "not found" });
    }
    res.json({ ok: true, approvedBy: req.wallet });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/businesses/:id/reject", validUuidParam, async (req, res, next) => {
  try {
    const b = await queryOne(`SELECT id FROM businesses WHERE id = $1`, [req.params.id]);
    if (!b) return res.status(404).json({ error: "not found" });
    await query(`UPDATE businesses SET status = 'rejected' WHERE id = $1`, [req.params.id]);
    res.json({ ok: true, rejectedBy: req.wallet });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/businesses/:id/pause", validUuidParam, async (req, res, next) => {
  try {
    const b = await queryOne(`SELECT id FROM businesses WHERE id = $1`, [req.params.id]);
    if (!b) return res.status(404).json({ error: "not found" });
    await query(`UPDATE businesses SET status = 'paused' WHERE id = $1`, [req.params.id]);
    res.json({ ok: true, pausedBy: req.wallet });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/businesses/:id/unpause", validUuidParam, async (req, res, next) => {
  try {
    const b = await queryOne(`SELECT id FROM businesses WHERE id = $1`, [req.params.id]);
    if (!b) return res.status(404).json({ error: "not found" });
    await query(`UPDATE businesses SET status = 'approved' WHERE id = $1`, [req.params.id]);
    res.json({ ok: true, unpausedBy: req.wallet });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/businesses/:id/cap", validUuidParam, validateBody(schemas.adminSetCap), async (req, res, next) => {
  try {
    const { investorCapUsd } = req.body;
    await query(`UPDATE businesses SET investor_cap_usd = $1 WHERE id = $2`, [investorCapUsd, req.params.id]);
    res.json({ ok: true, updatedBy: req.wallet });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/admin/businesses/:id/webhook-secret
 * Issues (or rotates) the HMAC secret a business's POS provider webhook
 * config should use. Returned once in the response — store it in the POS
 * provider's dashboard immediately, it isn't retrievable again after this
 * (only rotatable, which invalidates the old one).
 */
adminRouter.post("/businesses/:id/webhook-secret", validUuidParam, async (req, res, next) => {
  try {
    const secret = "whsec_" + randomBytes(24).toString("hex");
    const result = await query(
      `UPDATE businesses SET webhook_secret = $1 WHERE id = $2 RETURNING id`,
      [secret, req.params.id]
    );
    if (result.length === 0) return res.status(404).json({ error: "not found" });
    res.json({ ok: true, webhookSecret: secret, issuedBy: req.wallet });
  } catch (err) {
    next(err);
  }
});

/** GET /api/admin/businesses/:id/pos-status — recent POS batches for observability. */
adminRouter.get("/businesses/:id/pos-status", validUuidParam, async (req, res, next) => {
  try {
    const batches = await query(
      `SELECT id, total_amount_usd, event_count, status, tx_hash, error_message, created_at
       FROM pos_batches WHERE business_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [req.params.id]
    );
    const pendingCount = await queryOne(
      `SELECT COUNT(*) AS c FROM pos_events WHERE business_id = $1 AND batch_id IS NULL`,
      [req.params.id]
    );
    res.json({ recentBatches: batches, pendingEventCount: Number(pendingCount.c) });
  } catch (err) {
    next(err);
  }
});
