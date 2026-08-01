import { Router } from "express";
import { query, queryOne } from "../db/index.js";
import { readSession, requireSession, requireSelf } from "../middleware/auth.js";

export const portfolioRouter = Router();
portfolioRouter.use(readSession);

/**
 * GET /api/portfolio/:wallet — holdings + accrued/claimable revenue.
 * Read-only, computed from indexed on-chain data. Claiming itself happens
 * by calling RevenuePool.claim() directly from the wallet (see
 * frontend/src/lib/contracts.js) — there is no backend claim route anymore.
 * The indexer picks up the resulting RevenueClaimed event and this endpoint's
 * numbers update on the next poll.
 */
portfolioRouter.get("/:wallet", requireSession, requireSelf("wallet"), async (req, res, next) => {
  try {
    const wallet = req.params.wallet;

    const positions = await query(
      `SELECT business_id, SUM(amount_usd) as invested, SUM(shares) as shares
       FROM investments WHERE investor_wallet = $1 GROUP BY business_id`,
      [wallet]
    );

    const enriched = await Promise.all(
      positions.map(async (p) => {
        const b = await queryOne(`SELECT * FROM businesses WHERE id = $1`, [p.business_id]);
        const totalSharesRow = await queryOne(
          `SELECT COALESCE(SUM(shares),0) AS s FROM investments WHERE business_id = $1`,
          [p.business_id]
        );
        const totalRevenueRow = await queryOne(
          `SELECT COALESCE(SUM(amount_usd),0) AS s FROM receipts WHERE business_id = $1`,
          [p.business_id]
        );
        const alreadyClaimedRow = await queryOne(
          `SELECT COALESCE(SUM(amount_usd),0) AS s FROM claims WHERE business_id = $1 AND investor_wallet = $2`,
          [p.business_id, wallet]
        );

        const totalShares = Number(totalSharesRow.s);
        const totalRevenue = Number(totalRevenueRow.s);
        const alreadyClaimed = Number(alreadyClaimedRow.s);
        const shares = Number(p.shares);

        const shareOfPool = totalShares > 0 ? shares / totalShares : 0;
        const lifetimeEntitlement = totalRevenue * shareOfPool;
        const claimable = Math.max(0, lifetimeEntitlement - alreadyClaimed);

        return {
          business: b,
          invested: Number(p.invested),
          shares,
          sharePct: Math.round(shareOfPool * 10000) / 100,
          claimableUsd: Math.round(claimable * 100) / 100,
        };
      })
    );

    const totalInvested = enriched.reduce((s, p) => s + p.invested, 0);
    const totalClaimable = enriched.reduce((s, p) => s + p.claimableUsd, 0);

    res.json({ wallet, positions: enriched, totalInvested, totalClaimable });
  } catch (err) {
    next(err);
  }
});
