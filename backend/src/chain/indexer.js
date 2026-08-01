import { createPublicClient, http, decodeEventLog } from "viem";
import { query, queryOne } from "../db/index.js";
import { revenuePoolAbi } from "./abi.js";
import { secondaryMarketAbi } from "./marketAbi.js";

/**
 * Watches every approved business's RevenuePool contract for Invested,
 * RevenueReported, and RevenueClaimed events and writes them into Postgres.
 * This is the only path by which those three tables get written now that
 * the backend's direct-write routes are gone entirely (see routes/businesses.js
 * and routes/portfolio.js) — investing, reporting, and claiming all happen as
 * direct wallet-signed contract calls from the frontend (or, for revenue
 * reporting, from the POS relayer — see chain/posRelayer.js), and this
 * indexer is what turns those on-chain events into readable API responses.
 */

const POLL_INTERVAL_MS = 6000;
const CHUNK_SIZE = 2000n;

let client = null;
let running = false;

function getClient() {
  if (client) return client;
  const rpcUrl = process.env.RPC_URL;
  if (!rpcUrl) return null;
  client = createPublicClient({ transport: http(rpcUrl) });
  return client;
}

async function getState(pool) {
  const row = await queryOne(`SELECT last_block FROM indexer_state WHERE pool_address = $1`, [pool]);
  return row ? Number(row.last_block) : 0;
}

async function setState(pool, block) {
  await query(
    `INSERT INTO indexer_state (pool_address, last_block) VALUES ($1, $2)
     ON CONFLICT (pool_address) DO UPDATE SET last_block = excluded.last_block`,
    [pool, block]
  );
}

async function businessIdForPool(pool) {
  const row = await queryOne(`SELECT id FROM businesses WHERE pool_address = $1`, [pool]);
  return row?.id ?? null;
}

/**
 * Accumulates SignerApprovedRevenue events by (txHash, nonce) within one
 * scanPool() call, so that when the matching RevenueVerified event is seen
 * (same transaction, always emitted after — see RevenuePool.reportRevenueSigned's
 * emit order) we can persist the full set of signer addresses that attested
 * to that specific revenue report, not just a count.
 */
async function handleLog(businessId, log, signerAccumulator) {
  let decoded;
  try {
    decoded = decodeEventLog({ abi: revenuePoolAbi, data: log.data, topics: log.topics });
  } catch {
    return;
  }

  const txHash = log.transactionHash;

  if (decoded.eventName === "Invested") {
    const { investor, stableIn } = decoded.args;
    await query(
      `INSERT INTO investments (business_id, investor_wallet, amount_usd, shares, tx_hash)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (tx_hash, business_id) DO NOTHING`,
      [businessId, investor, Number(stableIn) / 1e6, Number(stableIn) / 1e6, txHash]
    );
  } else if (decoded.eventName === "RevenueReported") {
    const { amount, memo } = decoded.args;
    await query(
      `INSERT INTO receipts (business_id, amount_usd, memo, tx_hash)
       VALUES ($1, $2, $3, $4) ON CONFLICT (tx_hash, business_id) DO NOTHING`,
      [businessId, Number(amount) / 1e6, memo, txHash]
    );
  } else if (decoded.eventName === "RevenueClaimed") {
    const { investor, amount } = decoded.args;
    await query(
      `INSERT INTO claims (business_id, investor_wallet, amount_usd, tx_hash)
       VALUES ($1, $2, $3, $4) ON CONFLICT (tx_hash, business_id) DO NOTHING`,
      [businessId, investor, Number(amount) / 1e6, txHash]
    );
  } else if (decoded.eventName === "PlatformFeeCollected") {
    const { amount, feeRecipient } = decoded.args;
    await query(
      `INSERT INTO platform_fees (business_id, source, amount_usd, fee_recipient, tx_hash)
       VALUES ($1, 'revenue', $2, $3, $4) ON CONFLICT (tx_hash, source) DO NOTHING`,
      [businessId, Number(amount) / 1e6, feeRecipient, txHash]
    );
  } else if (decoded.eventName === "ThresholdUpdated") {
    const { threshold, totalSigners } = decoded.args;
    await query(
      `UPDATE businesses SET current_signer_threshold = $1, current_signer_total = $2 WHERE id = $3`,
      [Number(threshold), Number(totalSigners), businessId]
    );
  } else if (decoded.eventName === "SignerApprovedRevenue") {
    const { nonce, signer } = decoded.args;
    const key = `${txHash}:${nonce}`;
    if (!signerAccumulator.has(key)) signerAccumulator.set(key, []);
    signerAccumulator.get(key).push(signer);
  } else if (decoded.eventName === "RevenueVerified") {
    const { nonce, payloadHash, validSignatureCount, amount, memo, attestedAt } = decoded.args;
    const key = `${txHash}:${nonce}`;
    const signers = signerAccumulator.get(key) ?? [];
    await query(
      `INSERT INTO revenue_attestations
         (business_id, nonce, payload_hash, valid_signature_count, signer_addresses, amount_usd, memo, attested_at, tx_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, to_timestamp($8), $9)
       ON CONFLICT (tx_hash, business_id) DO NOTHING`,
      [
        businessId,
        nonce.toString(),
        payloadHash,
        Number(validSignatureCount),
        signers,
        Number(amount) / 1e6,
        memo,
        Number(attestedAt),
        txHash,
      ]
    );
    signerAccumulator.delete(key);
  }
}

async function scanPool(pool) {
  const c = getClient();
  if (!c) return;
  const businessId = await businessIdForPool(pool);
  if (!businessId) return;

  const latest = await c.getBlockNumber();
  let from = BigInt(await getState(pool));
  if (from === 0n) {
    from = latest > 5000n ? latest - 5000n : 0n;
  } else {
    from = from + 1n;
  }

  // Scoped to this call so accumulated signer approvals never leak across
  // separate scan cycles — each cycle's RevenueVerified events only ever
  // need signers accumulated within that same cycle's log fetch, since
  // SignerApprovedRevenue and RevenueVerified are always emitted in the
  // same transaction.
  const signerAccumulator = new Map();

  while (from <= latest) {
    const to = from + CHUNK_SIZE < latest ? from + CHUNK_SIZE : latest;
    const logs = await c.getLogs({ address: pool, fromBlock: from, toBlock: to });
    for (const log of logs) await handleLog(businessId, log, signerAccumulator);
    await setState(pool, Number(to));
    from = to + 1n;
  }
}

async function tick() {
  const pools = (
    await query(`SELECT pool_address FROM businesses WHERE pool_address IS NOT NULL AND status != 'pending'`)
  ).map((r) => r.pool_address);

  for (const pool of pools) {
    try {
      await scanPool(pool);
    } catch (err) {
      console.error(`[indexer] scan failed for pool ${pool}:`, err.message);
    }
  }

  if (process.env.SECONDARY_MARKET_ADDRESS) {
    try {
      await scanMarket(process.env.SECONDARY_MARKET_ADDRESS);
    } catch (err) {
      console.error(`[indexer] market scan failed:`, err.message);
    }
  }
}

async function cornerTokenToBusinessId(cornerToken) {
  const row = await queryOne(`SELECT id FROM businesses WHERE corner_token = $1`, [cornerToken]);
  return row?.id ?? null;
}

async function handleMarketLog(log) {
  let decoded;
  try {
    decoded = decodeEventLog({ abi: secondaryMarketAbi, data: log.data, topics: log.topics });
  } catch {
    return;
  }

  if (decoded.eventName === "Listed") {
    const { listingId, seller, cornerToken, amount, pricePerShare } = decoded.args;
    const businessId = await cornerTokenToBusinessId(cornerToken);
    if (!businessId) return;
    await query(
      `INSERT INTO market_listings (listing_id, business_id, seller_wallet, amount, price_per_share, status, tx_hash)
       VALUES ($1, $2, $3, $4, $5, 'open', $6)
       ON CONFLICT (listing_id) DO NOTHING`,
      [Number(listingId), businessId, seller, Number(amount) / 1e6, Number(pricePerShare) / 1e6, log.transactionHash]
    );
  } else if (decoded.eventName === "Filled") {
    const { listingId, feeTaken, feeRecipient } = decoded.args;
    const listingRow = await queryOne(`SELECT business_id FROM market_listings WHERE listing_id = $1`, [Number(listingId)]);
    await query(
      `UPDATE market_listings SET status = 'filled', updated_at = now() WHERE listing_id = $1`,
      [Number(listingId)]
    );
    if (feeTaken > 0n && listingRow) {
      await query(
        `INSERT INTO platform_fees (business_id, source, amount_usd, fee_recipient, tx_hash)
         VALUES ($1, 'secondary_market', $2, $3, $4) ON CONFLICT (tx_hash, source) DO NOTHING`,
        [listingRow.business_id, Number(feeTaken) / 1e6, feeRecipient, log.transactionHash]
      );
    }
  } else if (decoded.eventName === "Cancelled") {
    const { listingId } = decoded.args;
    await query(
      `UPDATE market_listings SET status = 'cancelled', updated_at = now() WHERE listing_id = $1`,
      [Number(listingId)]
    );
  }
}

async function scanMarket(marketAddress) {
  const c = getClient();
  if (!c) return;

  const latest = await c.getBlockNumber();
  let from = BigInt(await getState(marketAddress));
  if (from === 0n) {
    from = latest > 5000n ? latest - 5000n : 0n;
  } else {
    from = from + 1n;
  }

  while (from <= latest) {
    const to = from + CHUNK_SIZE < latest ? from + CHUNK_SIZE : latest;
    const logs = await c.getLogs({ address: marketAddress, fromBlock: from, toBlock: to });
    for (const log of logs) await handleMarketLog(log);
    await setState(marketAddress, Number(to));
    from = to + 1n;
  }
}

export function startIndexer() {
  if (running) return;
  if (!process.env.RPC_URL) {
    console.log("[indexer] RPC_URL not set — chain indexer disabled. No demo fallback exists anymore (see routes/businesses.js) — without RPC_URL, investments/receipts/claims simply won't appear.");
    return;
  }
  running = true;
  console.log(`[indexer] watching pools via ${process.env.RPC_URL}`);
  const loop = async () => {
    await tick();
    if (running) setTimeout(loop, POLL_INTERVAL_MS);
  };
  loop();
}

export function stopIndexer() {
  running = false;
}
