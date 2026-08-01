import { Router } from "express";
import { query } from "../db/index.js";
import { validateQuery, schemas } from "../lib/validate.js";

export const marketRouter = Router();

/**
 * GET /api/market — open secondary-market listings, optionally filtered by
 * business. Purely a read view over what the indexer has picked up from
 * SecondaryMarket's Listed/Filled/Cancelled events (see chain/indexer.js) —
 * listing, buying, and cancelling all happen as direct wallet-signed
 * contract calls from the frontend (see frontend/src/lib/contracts.js),
 * same philosophy as investing/claiming.
 */
marketRouter.get("/", validateQuery(schemas.marketListQuery), async (req, res, next) => {
  try {
    const { businessId, status } = req.query;
    let sql = `
      SELECT ml.*, b.name AS business_name, b.symbol, b.corner_token
      FROM market_listings ml
      JOIN businesses b ON b.id = ml.business_id
      WHERE 1=1
    `;
    const params = [];
    if (businessId) {
      params.push(businessId);
      sql += ` AND ml.business_id = $${params.length}`;
    }
    sql += ` AND ml.status = $${params.length + 1}`;
    params.push(status || "open");
    sql += ` ORDER BY ml.created_at DESC`;

    res.json({ listings: await query(sql, params) });
  } catch (err) {
    next(err);
  }
});
