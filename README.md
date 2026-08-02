# CornerFi

> **CornerFi is a platform for investing in real, revenue-generating businesses on-chain.**
> Users invest. Businesses generate revenue. Revenue is verified and distributed
> on-chain. That's the whole model — everything below exists to serve it.

**Buy a piece of your favorite spot.** A revenue-share marketplace for US small
businesses (coffee shops, food trucks, gyms, bars, barbershops), built on Base's
native **B20** token standard. Meme-culture leaderboard on the surface, real
cash-flow-backed securities underneath.

**What CornerFi is not**, stated explicitly because the category is easy to
blur:
- Not just DeFi — the yield is real-world business revenue, not protocol
  emissions or a liquidity incentive.
- Not crowdfunding — a corner token isn't a donation receipt or a perk tier;
  it's an ongoing claim on revenue, and returns move with how the business
  actually performs.
- Not a generic token launchpad — every token this platform mints represents
  a specific business's revenue, tied to a specific `RevenuePool`. There's no
  path to list a token that isn't backed by an actual operating business.
- Not a governance/utility token play — there is currently no platform-wide
  `$CORNER` token; each business's token is what it is, nothing more.

---

## How CornerFi makes money

Two fees, both real code (not a roadmap item), both off by default, both
hard-capped on-chain so no admin key can set them arbitrarily high:

| Fee | Taken on | Cap | Where |
|---|---|---|---|
| Revenue distribution fee | Every `reportRevenueSigned()` / `emergencyReportRevenue()` call, before the remainder splits to investors | 10% (`RevenuePool.MAX_FEE_BPS`) | `RevenuePool.setFeeConfig()` |
| Secondary market fee | Every `SecondaryMarket.buy()` trade | 5% (`SecondaryMarket.MAX_FEE_BPS`) | `SecondaryMarket.setFeeConfig()` (owner-only) |

Deliberately **not** the default: a listing/onboarding fee charged to
businesses at signup (bad first impression for the small businesses this
targets), or a fee on `claim()` (taxing investors for withdrawing their own
money is hostile UX). CornerFi only earns when businesses and investors are
actually transacting.

**Every fee is publicly auditable, not just internally tracked** —
`GET /api/analytics/platform-revenue` is unauthenticated on purpose and
returns numbers computed directly from indexed on-chain events
(`PlatformFeeCollected`, fee-bearing `Filled`), not an internal ledger
CornerFi could report inaccurately. Verified live: manually inserted fee
events aggregate to the exact correct totals, broken out by source and by
business.

---

## Architecture (current)

This has gone through several hardening passes since the first build. Current shape:

- **Contracts** (Solidity, `contracts/`): `RevenuePool` (per-business, on-chain
  enforced supply/investor caps, reentrancy-guarded), `CornerFiRegistry`
  (mints B20 tokens + deploys pools), `SecondaryMarket` (escrow-based listing
  order book), all against Base's native B20 factory precompile.
- **Backend** (Node/Express + **Postgres** + **Redis**, `backend/`): a **read-only
  indexer** over on-chain events, an admin panel, and a POS webhook relayer.
  It has **no write path** for investing, claiming, or revenue reporting —
  those happen directly from the frontend against the chain.
- **Frontend** (Vite/React/Tailwind, `frontend/`): calls `RevenuePool` and
  `SecondaryMarket` directly via the connected wallet (viem), for every
  action that moves money or tokens. The backend is consulted for reads only.

### Why the backend doesn't write anymore

Earlier versions of this app had backend routes that could record an
"investment" or a "claim" directly into the database on the client's say-so
(gated behind a `SIMULATE_CHAIN` flag for demo purposes). That flag and every
route behind it are gone. The only way an investment, claim, or revenue
report can exist in this database now is if a real on-chain transaction
happened and the indexer picked up the resulting event. This closes a real
trust gap — a compromised or buggy backend can no longer fabricate financial
state, because it no longer has the power to write any.

---

## Repo layout

```
corner-coin/
├── contracts/
│   ├── src/
│   │   ├── IB20Factory.sol       B20 precompile interface (factory + token)
│   │   ├── RevenuePool.sol       invest/reportRevenue/claim, on-chain caps, ReentrancyGuard
│   │   ├── CornerFiRegistry.sol  mints B20 tokens, deploys pools
│   │   └── SecondaryMarket.sol   escrow listing/fill order book
│   └── script/Deploy.s.sol       deploys the platform stablecoin + registry
├── backend/
│   └── src/
│       ├── db/index.js            Postgres pool + schema (businesses, receipts,
│       │                          investments, claims, pos_events, pos_batches,
│       │                          market_listings, indexer_state, siwe_nonces)
│       ├── chain/indexer.js       watches RevenuePool + SecondaryMarket events
│       ├── chain/posProviders.js  Square/Toast webhook signature + normalization
│       ├── chain/posRelayer.js    aggregates POS events, submits reportRevenue()
│       ├── middleware/auth.js     SIWE session verification
│       ├── middleware/rateLimit.js  Redis-backed, tiered by route sensitivity
│       └── routes/                trending (read), businesses (read + apply),
│                                   admin, portfolio (read), market (read), pos (webhook)
└── frontend/
    └── src/
        ├── lib/contracts.js       every direct wallet-signed contract call
        ├── lib/wallet.js          SIWE sign-in via the injected wallet
        └── pages/                 Home, BusinessDetail, Portfolio, Market, Apply, Admin
```

---

## Testing the contracts locally

**Foundry and Hardhat are both supported** against the same `contracts/src/`
files — use whichever you already have. Foundry compile-checking is used
throughout this README's development history; if you use **Hardhat**
instead, see **`contracts/test/README.md`**:

```bash
cd contracts
npm install
npx hardhat test   # 26 passing — invest/caps, the full multi-signer oracle
                    # flow with real EIP-712 signatures, fees, the secondary
                    # market's escrow/buy/cancel flow, registry onboarding
```

Since Base's B20 precompile only exists on Base itself, local tests run
against mock tokens (`contracts/src/mocks/`) — this proves the contracts'
own logic is correct, not that the real B20 factory integration is. See
that doc for the honest boundary between the two, and for a real example of
a bug this test suite caught (a pricing scale error in `SecondaryMarket`
that would have made every trade price out ~1,000,000× too high).

---

## Deploying the contracts (testnet and mainnet)

See **`contracts/DEPLOYMENT.md`** for the full guide — one deploy script,
driven by network-specific env files (`.env.testnet.example` /
`.env.mainnet.example`), with a real safety checklist for the mainnet path
specifically. The short version: **always testnet first**, and the one
thing this repo genuinely cannot verify for you is the real B20 factory
precompile address per network — that's flagged loudly in the deploy docs,
not glossed over.

---

## Running it locally

This needs Postgres and Redis running locally (or point `DATABASE_URL`/`REDIS_URL`
at hosted instances).

```bash
# Postgres + Redis (adjust for your OS/package manager)
sudo service postgresql start
sudo service redis-server start
psql -c "CREATE USER cornerfi WITH PASSWORD 'cornerfi_dev' SUPERUSER;"
psql -c "CREATE DATABASE cornerfi OWNER cornerfi;"

# Backend
cd backend
npm install
DATABASE_URL="postgres://cornerfi:cornerfi_dev@localhost:5432/cornerfi" npm run seed
DATABASE_URL="postgres://cornerfi:cornerfi_dev@localhost:5432/cornerfi" \
REDIS_URL="redis://localhost:6379" \
JWT_SECRET="dev-secret" \
ADMIN_WALLETS="0xYourWalletAddress" \
npm start
```

```bash
# Frontend (separate terminal)
cd frontend
npm install
npm run dev
```

**Without `RPC_URL` set, reads work (seeded demo data shows fine) but every
write action in the UI will fail**, because there's no chain to send the
transaction to. This is expected — see the architecture note above. Point
`RPC_URL` at a real Base RPC endpoint, deploy the contracts, and set the
frontend's `VITE_*` address env vars to actually exercise the full flow.

---

## Revenue oracle (multi-signer)

This is the most important architectural change in the project. Earlier
versions trusted a single backend-controlled key to call `reportRevenue()`
with whatever number it liked — meaning the backend was a single point of
truth for every dollar this pool ever paid investors against. That's gone.

**How it works now:** `RevenuePool.reportRevenueSigned(amount, memo,
timestamp, nonce, signatures[])` only accepts revenue when at least
`signerThreshold` distinct authorized signers have each produced a valid
EIP-712 signature over the exact same payload, verified on-chain via
`ecrecover`. Whoever submits the transaction gains no special trust from
doing so — the contract checks every signature itself; an invalid or
insufficient signature set simply reverts.

```
POS webhook → dedup (pos_events) → aggregate (pos_batches)
    → each signer independently recomputes the amount from the DB
    → each signer signs only if it agrees with the amount
    → threshold met? → submit reportRevenueSigned() on-chain
    → contract verifies every signature via ecrecover before accepting
```

- `contracts/src/RevenuePool.sol` — `reportRevenueSigned`, `addSigner`/
  `removeSigner`/`setThreshold`, replay protection (nonces), staleness
  bounds, per-signer `SignerApprovedRevenue` events + a `RevenueVerified`
  event carrying the payload hash for outside auditability.
- `backend/src/oracle/eip712.js` — the shared domain/type definition every
  signer must sign byte-for-byte identically to what the contract verifies.
- `backend/src/oracle/signerNode.js` — one signer identity per configured
  `SIGNER_N_PRIVATE_KEY`. Each signer independently re-queries `pos_events`
  and refuses to sign a payload whose amount it doesn't agree with — a
  compromised coordinator can't get a signer to attest to a fabricated number.
- `backend/src/oracle/coordinator.js` — collects signatures, submits via
  `ORACLE_SUBMITTER_PRIVATE_KEY` (a gas-payer, not a trust root).
- `emergencyReportRevenue()` — admin-only break-glass path for when oracle
  infra is down, permanently killable via `disableLegacyReporting()` once
  the oracle is proven out. Not the intended routine path.

**Stated plainly, because it matters more here than almost anywhere else in
this codebase:** this reference implementation runs multiple signer
identities from environment variables inside *one backend process*. That
demonstrates the on-chain verification mechanics correctly (confirmed via a
byte-for-byte EIP-712 digest replication test — the JS-side hash
construction matches what `_hashTypedDataV4` produces on-chain, and
signature recovery was verified against real generated signatures) but it
is **not** real signer independence. A production deployment needs each
signer to be a genuinely separate service — different infrastructure,
different key custody, plausibly different organizations — or "3-of-5
signers" is theater: one trust root wearing five hats. The contract-level
enforcement is real regardless of how many organizations actually run the
signers; the independence of those signers is a deployment decision this
codebase enables but can't make for you.

---

## POS integration

Square/Toast webhook → signature verification → dedup → aggregate into a
batch → the batch feeds the revenue oracle above (rather than being
submitted directly) — one attested transaction per batch window (every 15
min), not one per sale.

```bash
# Admin issues a webhook secret for a business (requires admin session)
POST /api/admin/businesses/:id/webhook-secret

# Business configures their POS provider's webhook to point at:
POST /api/pos/webhook/:businessId/square   (or /toast)
```

Set `SIGNER_1_PRIVATE_KEY` (and `_2`, `_3`, ...) plus `ORACLE_SUBMITTER_PRIVATE_KEY`
to actually submit attested transactions; without signers configured, batches sit
in `awaiting_oracle_setup` status — visibly distinct from a failed submission.

**Honest caveat:** the Square/Toast signature verification and payload shapes
in `chain/posProviders.js` are implemented against each provider's publicly
documented scheme, but I don't have a live sandbox account with either to test
against a real webhook delivery. Treat this as structurally correct, not
verified — get a real test account and confirm before relying on it.

---

## Secondary market

`SecondaryMarket.sol` is a simple escrow-based listing/fill order book —
deliberately not an AMM, since an open pool anyone can trade into would
undermine `RevenuePool`'s on-chain per-investor cap. List shares from
Portfolio, browse/buy from the Market page.

**Open caveat, stated plainly:** the contract does not independently
re-enforce `RevenuePool.perInvestorCap` on a buy — it relies on the corner
token's own B20 policy gating to block a transfer that would push a buyer
over their allowed holdings. Whether B20's policy hook actually enforces a
balance cap on incoming transfers (versus just an address allow/deny list)
is Base-precompile behavior this codebase can't verify without live access.
Confirm against Base's B20 docs before treating this as real compliance
enforcement.

---

## What's still open

- **A real contract audit.** Not self-providable — needs an independent
  security firm, especially given B20's limited battle-testing so far.
- **Genuine signer independence for the revenue oracle** — see the honest
  caveat in the Revenue Oracle section above. The verification mechanics are
  real; the organizational independence of the signers is not something
  this codebase can prove.
- **Signer-set governance is still admin-gated**, not timelocked/multisig.
  An admin who can unilaterally swap the signer set can eventually
  approximate controlling one reporter key again, just with extra steps.
- **POS webhook verification against a real provider sandbox** (see above).
- **Partial fills on the secondary market** — v1 is all-or-nothing per listing.
- **Secondary market doesn't independently re-check `perInvestorCap`** on a
  buy — relies on B20's native policy gating, unverified against live docs.
- **Admin allowlist is still env-var based** — fine for a small trusted team,
  should become a multisig-gated on-chain role before it matters at scale.
- **No dark-mode UI** — the dark-background CornerFi logo asset exists
  (`frontend/public/brand/cornerfi-logo-dark-mode.png`) but the app is
  still light-theme-only; nothing switches to it yet.

---

## Capacity: can this handle a viral spike (~50k concurrent)?

**As of the previous build: no.** Two concrete bottlenecks, now fixed:

1. **`GET /api/trending` (the homepage leaderboard) was doing 4 queries per
   business, every single request, with zero caching.** Fixed: bulk queries
   (3 total regardless of business count) + Redis cache-aside with a 30s TTL
   (`backend/src/lib/cache.js`). Verified live — first request `X-Cache: MISS`,
   every request within 30s after that `X-Cache: HIT`, no DB hit at all.
2. **POS batch submission was a bare `setInterval` in the API process** — no
   retry on a failed on-chain call beyond waiting for the next 15-minute
   tick, and no way to scale it independently of the request-serving
   process. Replaced with a real **BullMQ** queue (`backend/src/chain/queue.js`,
   `posWorker.js`): a repeatable "scan" job finds unbatched revenue and
   enqueues one retryable "submit" job per business batch, with exponential
   backoff (10s/20s/40s/80s/160s) on failure. Verified live end-to-end: webhook
   → scan job → submit job → confirmed batch, with real job state visible in
   Redis (`bull:pos-batch:*` keys).

**Still true, and worth being direct about:** neither fix makes a single
Node process handle 50k concurrent connections by itself — nothing does.
What actually gets you there is running multiple stateless API instances
behind a load balancer, which this app can now do correctly (sessions are
JWT cookies, rate limits are Redis-backed, no in-process state anywhere)
but which is a deployment-topology decision, not something addressed by
code in this repo. Also still open: PgBouncer (or a managed Postgres
provider's built-in pooler) in front of Postgres for real connection
scaling — bumping the local pool's `max` (now 20, was 10) helps one
instance under moderate load, it isn't a 50k-user fix by itself — and a CDN
in front of the frontend's static bundle.
