import { Router } from "express";
import { query, queryOne } from "../db/index.js";

export const analyticsRouter = Router();

/**
 * GET /api/analytics/platform-revenue
 *
 * Deliberately public, no auth required — "how much does the platform
 * take" is exactly the kind of question this system's design philosophy
 * (see TRUST.md) says should be answerable by anyone, not gated behind an
 * admin session. Every number here is a direct read of indexed on-chain
 * events (PlatformFeeCollected from RevenuePool, Filled-with-fee from
 * SecondaryMarket) — not a figure CornerFi reports about itself from an
 * internal ledger.
 */
analyticsRouter.get("/platform-revenue", async (req, res, next) => {
  try {
    const totals = await queryOne(`
      SELECT
        COALESCE(SUM(amount_usd) FILTER (WHERE source = 'revenue'), 0) AS "fromRevenueShare",
        COALESCE(SUM(amount_usd) FILTER (WHERE source = 'secondary_market'), 0) AS "fromSecondaryMarket",
        COALESCE(SUM(amount_usd), 0) AS "total",
        COUNT(*) AS "eventCount"
      FROM platform_fees
    `);

    const byBusiness = await query(`
      SELECT b.id, b.name, b.symbol, COALESCE(SUM(pf.amount_usd), 0) AS "feesGenerated"
      FROM businesses b
      LEFT JOIN platform_fees pf ON pf.business_id = b.id
      WHERE b.status = 'approved'
      GROUP BY b.id, b.name, b.symbol
      HAVING COALESCE(SUM(pf.amount_usd), 0) > 0
      ORDER BY "feesGenerated" DESC
    `);

    const recent = await query(`
      SELECT pf.source, pf.amount_usd, pf.fee_recipient, pf.tx_hash, pf.collected_at, b.name AS business_name
      FROM platform_fees pf
      JOIN businesses b ON b.id = pf.business_id
      ORDER BY pf.collected_at DESC
      LIMIT 50
    `);

    res.json({
      totals: {
        fromRevenueShare: Number(totals.fromRevenueShare),
        fromSecondaryMarket: Number(totals.fromSecondaryMarket),
        total: Number(totals.total),
        eventCount: Number(totals.eventCount),
      },
      byBusiness: byBusiness.map((b) => ({ ...b, feesGenerated: Number(b.feesGenerated) })),
      recentFeeEvents: recent,
    });
  } catch (err) {
    next(err);
  }
});
