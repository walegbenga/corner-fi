import { Router } from "express";
import { query, queryOne } from "../db/index.js";
import { getCache, setCache } from "../lib/cache.js";

export const trendingRouter = Router();

const LEADERBOARD_CACHE_KEY = "leaderboard:v1";
const LEADERBOARD_CACHE_TTL_SECONDS = 30;

/**
 * GET /api/trending
 * Ranks approved businesses by a "heat score": recent 7-day revenue
 * momentum + streak length + investor count.
 *
 * This used to be an N+1 query pattern — 4 separate queries per business,
 * every single request, no caching. At any real traffic (let alone a viral
 * spike) that's the first thing that falls over: this is the page
 * literally everyone hits first. Fixed two ways:
 *   1. Bulk queries instead of per-business queries — 3 total queries
 *      regardless of how many businesses exist, not 4*N.
 *   2. Redis cache-aside with a short TTL. A viral spike means thousands of
 *      near-simultaneous requests to an endpoint whose answer doesn't
 *      change meaningfully within 30 seconds — there's no reason to hit
 *      Postgres for every single one of them.
 */
trendingRouter.get("/", async (req, res, next) => {
  try {
    const cached = await getCache(LEADERBOARD_CACHE_KEY);
    if (cached) {
      res.set("X-Cache", "HIT");
      return res.json(cached);
    }

    const leaderboard = await computeLeaderboard();
    const payload = { leaderboard };
    await setCache(LEADERBOARD_CACHE_KEY, payload, LEADERBOARD_CACHE_TTL_SECONDS);
    res.set("X-Cache", "MISS");
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

async function computeLeaderboard() {
  const businesses = await query(`SELECT * FROM businesses WHERE status = 'approved'`);
  if (businesses.length === 0) return [];

  const businessIds = businesses.map((b) => b.id);

  // One query for every business's receipts, one for investor aggregates —
  // not one pair of queries per business.
  const allReceipts = await query(
    `SELECT business_id, amount_usd, reported_at FROM receipts
     WHERE business_id = ANY($1::uuid[]) ORDER BY business_id, reported_at ASC`,
    [businessIds]
  );
  const investorAggregates = await query(
    `SELECT business_id, COUNT(DISTINCT investor_wallet) AS investor_count, COALESCE(SUM(amount_usd),0) AS total_raised
     FROM investments WHERE business_id = ANY($1::uuid[]) GROUP BY business_id`,
    [businessIds]
  );

  const receiptsByBusiness = new Map();
  for (const r of allReceipts) {
    if (!receiptsByBusiness.has(r.business_id)) receiptsByBusiness.set(r.business_id, []);
    receiptsByBusiness.get(r.business_id).push(r);
  }
  const investorByBusiness = new Map(investorAggregates.map((row) => [row.business_id, row]));

  const result = businesses.map((b) => {
    const receipts = receiptsByBusiness.get(b.id) ?? [];
    const investorRow = investorByBusiness.get(b.id);

    const last7 = receipts.slice(-7).reduce((s, r) => s + Number(r.amount_usd), 0);
    const prev7 = receipts.slice(-14, -7).reduce((s, r) => s + Number(r.amount_usd), 0);
    const momentum = prev7 > 0 ? (last7 - prev7) / prev7 : last7 > 0 ? 1 : 0;

    let streak = 0;
    for (let i = receipts.length - 1; i >= 0; i--) {
      if (Number(receipts[i].amount_usd) > 0) streak++;
      else break;
    }

    const investorCount = investorRow ? Number(investorRow.investor_count) : 0;
    const totalRaised = investorRow ? Number(investorRow.total_raised) : 0;
    const heatScore = Math.round(last7 * 1.0 + momentum * 1000 + streak * 50 + investorCount * 20);

    return {
      id: b.id,
      name: b.name,
      symbol: b.symbol,
      category: b.category,
      city: b.city,
      state: b.state,
      tagline: b.tagline,
      perk: b.perk,
      last7DayRevenue: Math.round(last7),
      momentumPct: Math.round(momentum * 100),
      streakDays: streak,
      investorCount,
      totalRaised,
      heatScore,
    };
  });

  result.sort((a, b) => b.heatScore - a.heatScore);
  return result;
}

/** GET /api/trending/:id — detail view: chart-ready revenue series + receipts feed. Not cached — lower traffic, and staleness matters more on a page someone's actively deciding to invest from. */
trendingRouter.get("/:id", async (req, res, next) => {
  try {
    const b = await queryOne(`SELECT * FROM businesses WHERE id = $1`, [req.params.id]);
    if (!b) return res.status(404).json({ error: "not found" });

    const receipts = await query(
      `SELECT r.amount_usd, r.memo, r.tx_hash, r.reported_at,
              ra.valid_signature_count, ra.signer_addresses
       FROM receipts r
       LEFT JOIN revenue_attestations ra ON ra.tx_hash = r.tx_hash AND ra.business_id = r.business_id
       WHERE r.business_id = $1
       ORDER BY r.reported_at ASC`,
      [b.id]
    );
    const investments = await query(
      `SELECT investor_wallet, amount_usd, shares, created_at FROM investments WHERE business_id = $1 ORDER BY created_at ASC`,
      [b.id]
    );

    const totalRaised = investments.reduce((s, i) => s + Number(i.amount_usd), 0);
    const totalRevenue = receipts.reduce((s, r) => s + Number(r.amount_usd), 0);

    // Analytics: cumulative unique-investor count over time — answers "is
    // this corner actually growing" at a glance, not just "what's the
    // current total." Computed here rather than stored, since it's cheap
    // for the data volumes this endpoint deals with and avoids a second
    // denormalized table to keep in sync.
    const seenWallets = new Set();
    const investorGrowth = [];
    for (const inv of investments) {
      seenWallets.add(inv.investor_wallet);
      investorGrowth.push({ date: inv.created_at, uniqueInvestors: seenWallets.size });
    }

    res.json({
      business: b,
      revenueSeries: receipts.map((r) => ({ date: r.reported_at, amount: Number(r.amount_usd) })),
      receipts: receipts.map((r) => ({
        amount_usd: r.amount_usd,
        memo: r.memo,
        tx_hash: r.tx_hash,
        reported_at: r.reported_at,
        // null = no oracle attestation found for this tx — either it came
        // through the legacy emergencyReportRevenue() break-glass path, or
        // it predates this tracking. Surfaced as-is rather than guessed at,
        // since "we don't know" and "verified by 0 signers" are different
        // things and the UI should be able to tell them apart.
        verification: r.valid_signature_count != null
          ? { validSignatureCount: r.valid_signature_count, signers: r.signer_addresses }
          : null,
      })),
      investments: investments.slice().reverse(), // most-recent-first for display
      investorGrowth,
      holders: investments.length,
      totalRaised,
      totalRevenue,
      oracleConfig: {
        signerThreshold: b.current_signer_threshold,
        signerTotal: b.current_signer_total,
      },
    });
  } catch (err) {
    next(err);
  }
});
