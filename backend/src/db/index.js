import pg from "pg";

/**
 * Postgres connection pool. Replaces the earlier SQLite (better-sqlite3)
 * setup — SQLite was fine for a single-process demo, but doesn't hold up
 * once you need concurrent writers (the chain indexer + multiple API
 * requests hitting the DB at once) or eventually running more than one
 * backend instance. Postgres handles both, plus gives real transactions,
 * proper concurrent-write handling, and a path to managed hosting
 * (RDS/Supabase/Neon/etc.) instead of a single sqlite file living on disk.
 *
 * All query methods here are async — this is the one significant API
 * change every route file had to absorb (better-sqlite3 was synchronous;
 * pg is not). See routes/*.js for the corresponding `await` usage.
 */
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL || "postgres://cornerfi:cornerfi_dev@localhost:5432/cornerfi",
  max: Number(process.env.PG_POOL_MAX) || 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});
// A single instance's pool tops out well before 50k concurrent users no
// matter how high `max` is set here — Postgres itself typically caps around
// 100-300 total connections depending on server tier. The actual path to
// real concurrency is (a) run multiple stateless API instances behind a
// load balancer — this app already supports that, since sessions are JWT
// cookies and rate limits are Redis-backed, not in-process state — and
// (b) put PgBouncer (or your managed Postgres provider's built-in pooler,
// e.g. Supabase/Neon/RDS Proxy) in front of Postgres so hundreds of app-side
// connections multiplex down to a sane number of real Postgres connections.
// Bumping `max` here helps a single instance under moderate load; it is not
// by itself a 50k-concurrent-user fix.

pool.on("error", (err) => {
  console.error("[pg] unexpected pool error:", err.message);
});

/** Thin query helper — returns rows directly instead of the full pg Result object. */
export async function query(text, params = []) {
  const res = await pool.query(text, params);
  return res.rows;
}

/** Single-row convenience helper. */
export async function queryOne(text, params = []) {
  const rows = await query(text, params);
  return rows[0] ?? null;
}

/** Transaction helper — runs `fn` with a dedicated client, commits or rolls back. */
export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function initSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS businesses (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
      symbol TEXT NOT NULL CHECK (char_length(symbol) BETWEEN 2 AND 8),
      category TEXT NOT NULL CHECK (category IN ('coffee','food-truck','gym','bar','barbershop','other')),
      city TEXT NOT NULL CHECK (char_length(city) BETWEEN 1 AND 60),
      state TEXT NOT NULL CHECK (state ~ '^[A-Z]{2}$'),
      owner_wallet TEXT NOT NULL,
      corner_token TEXT,
      pool_address TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','paused')),
      tagline TEXT CHECK (tagline IS NULL OR char_length(tagline) <= 140),
      perk TEXT CHECK (perk IS NULL OR char_length(perk) <= 140),
      investor_cap_usd INTEGER DEFAULT 5000 CHECK (investor_cap_usd BETWEEN 100 AND 1000000),
      webhook_secret TEXT,
      current_signer_threshold INTEGER,
      current_signer_total INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS receipts (
      id BIGSERIAL PRIMARY KEY,
      business_id UUID NOT NULL REFERENCES businesses(id),
      amount_usd NUMERIC NOT NULL,
      memo TEXT,
      tx_hash TEXT,
      reported_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS investments (
      id BIGSERIAL PRIMARY KEY,
      business_id UUID NOT NULL REFERENCES businesses(id),
      investor_wallet TEXT NOT NULL,
      amount_usd NUMERIC NOT NULL,
      shares NUMERIC NOT NULL,
      tx_hash TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS claims (
      id BIGSERIAL PRIMARY KEY,
      business_id UUID NOT NULL REFERENCES businesses(id),
      investor_wallet TEXT NOT NULL,
      amount_usd NUMERIC NOT NULL,
      tx_hash TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS idx_receipts_business ON receipts(business_id);
    CREATE INDEX IF NOT EXISTS idx_investments_business ON investments(business_id);
    CREATE INDEX IF NOT EXISTS idx_investments_investor ON investments(investor_wallet);

    -- Idempotency: every row written by the chain indexer carries the log's
    -- tx_hash, so a re-scanned block can never double-write. Partial unique
    -- index (only when tx_hash is set) so simulate-mode rows (tx_hash NULL
    -- historically, though the simulate routes are gone now — see below)
    -- never collide with each other.
    CREATE UNIQUE INDEX IF NOT EXISTS uq_investments_log ON investments(tx_hash, business_id) WHERE tx_hash IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_log ON receipts(tx_hash, business_id) WHERE tx_hash IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_claims_log ON claims(tx_hash, business_id) WHERE tx_hash IS NOT NULL;

    -- Platform fee transparency: every PlatformFeeCollected/Filled-with-fee
    -- event, indexed straight from chain — not a number CornerFi reports
    -- about itself, but a direct read of what the contracts actually
    -- emitted. Exposed publicly (see routes/analytics.js) because "how much
    -- does the platform take" is exactly the kind of question this system's
    -- whole design philosophy says should be answerable by anyone, not just
    -- insiders.
    CREATE TABLE IF NOT EXISTS platform_fees (
      id BIGSERIAL PRIMARY KEY,
      business_id UUID REFERENCES businesses(id),
      source TEXT NOT NULL, -- 'revenue' | 'secondary_market'
      amount_usd NUMERIC NOT NULL,
      fee_recipient TEXT NOT NULL,
      tx_hash TEXT,
      collected_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_fees_log ON platform_fees(tx_hash, source) WHERE tx_hash IS NOT NULL;

    -- Oracle transparency: one row per RevenueVerified event, so the UI can
    -- show "this revenue was attested by N/M signers" instead of the
    -- multi-signer oracle being invisible infrastructure. signer_addresses
    -- is populated from the accompanying SignerApprovedRevenue events for
    -- the same nonce — real signer identities, not just a count.
    CREATE TABLE IF NOT EXISTS revenue_attestations (
      id BIGSERIAL PRIMARY KEY,
      business_id UUID NOT NULL REFERENCES businesses(id),
      nonce NUMERIC NOT NULL,
      payload_hash TEXT NOT NULL,
      valid_signature_count INTEGER NOT NULL,
      signer_addresses TEXT[] NOT NULL DEFAULT '{}',
      amount_usd NUMERIC NOT NULL,
      memo TEXT,
      attested_at TIMESTAMPTZ NOT NULL,
      tx_hash TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_revenue_attestations_log ON revenue_attestations(tx_hash, business_id) WHERE tx_hash IS NOT NULL;

    CREATE TABLE IF NOT EXISTS indexer_state (
      pool_address TEXT PRIMARY KEY,
      last_block BIGINT NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS siwe_nonces (
      nonce TEXT PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- POS integration (see chain/posRelayer.js): raw webhook events, deduped
    -- by (provider, external_id) so a POS system's at-least-once webhook
    -- delivery can never cause the same sale to be reported twice on-chain.
    -- Events are aggregated into daily batches (pos_batches) rather than
    -- submitted one-by-one, since firing an on-chain tx per $4 coffee sale
    -- would be gas-wasteful even at B20's cheap rates.
    CREATE TABLE IF NOT EXISTS pos_batches (
      id BIGSERIAL PRIMARY KEY,
      business_id UUID NOT NULL REFERENCES businesses(id),
      total_amount_usd NUMERIC NOT NULL,
      event_count INTEGER NOT NULL,
      tx_hash TEXT,
      status TEXT NOT NULL DEFAULT 'pending', -- pending | submitted | confirmed | failed
      error_message TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS pos_events (
      id BIGSERIAL PRIMARY KEY,
      business_id UUID NOT NULL REFERENCES businesses(id),
      provider TEXT NOT NULL,
      external_id TEXT NOT NULL,
      amount_usd NUMERIC NOT NULL,
      raw_payload JSONB,
      received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      batch_id BIGINT REFERENCES pos_batches(id),
      UNIQUE(provider, external_id)
    );

    -- Secondary market (see contracts/src/SecondaryMarket.sol): indexed
    -- listings/fills, read-only from the backend's perspective — all writes
    -- happen on-chain via direct wallet calls from the frontend.
    CREATE TABLE IF NOT EXISTS market_listings (
      listing_id BIGINT PRIMARY KEY,
      business_id UUID NOT NULL REFERENCES businesses(id),
      seller_wallet TEXT NOT NULL,
      amount NUMERIC NOT NULL,
      price_per_share NUMERIC NOT NULL,
      status TEXT NOT NULL DEFAULT 'open', -- open | filled | cancelled
      tx_hash TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);

  // Sweep abandoned SIWE nonces older than 10 minutes on boot.
  await pool.query(`DELETE FROM siwe_nonces WHERE created_at < now() - interval '10 minutes'`);
}

export default pool;
