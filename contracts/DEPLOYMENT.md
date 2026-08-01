# Deploying CornerFi's contracts

One deploy script (`script/Deploy.s.sol`), driven entirely by environment
config — the same logic targets testnet or mainnet depending on which env
file you source first. There is deliberately no separate
`DeployMainnet.s.sol` / `DeployTestnet.s.sol` pair: two near-identical
scripts is how you end up fixing a bug in one and forgetting the other.

## Prerequisites

- Foundry (`base-forge` / `base-cast` per Base's tooling) installed.
- `npm install` inside `contracts/` — pulls in `@openzeppelin/contracts`,
  which `RevenuePool` and `SecondaryMarket` depend on (ReentrancyGuard,
  EIP712, ECDSA, Ownable).
- **The real B20 factory precompile address for your target network.**
  This is the single most important thing to get right and the one thing
  this repo cannot verify for you — see the warning below.

## The one thing that will actually hurt you if you skip it

Every address in `.env.testnet.example` / `.env.mainnet.example` marked
`TODO — CONFIRM` is a **placeholder**. Nothing in this codebase has been
tested against a live B20 factory precompile, on either network, because
doing that requires real deployed infrastructure this reference build
doesn't have access to. Before running anything with `--broadcast`:

1. Get the current B20 factory address from
   docs.base.org/get-started/launch-b20-token.
2. Verify it against a second independent source if you possibly can.
3. Deploy to **testnet first, always**, and manually exercise
   `CornerFiRegistry.onboardBusiness()` end to end (mint a token, deploy a
   pool, invest, report revenue, claim) before touching mainnet.

The `Deploy` script has one built-in guard against a related but different
mistake: it reads `EXPECTED_CHAIN_ID` and reverts with `ChainIdMismatch` if
the RPC you pointed it at doesn't match — so `--rpc-url` pointing at the
wrong network (testnet env sourced, mainnet RPC passed by copy-paste error)
fails loudly instead of silently deploying somewhere you didn't intend.
It **cannot** protect you from a wrong-but-plausible factory address on the
*correct* network — that's on you to verify.

---

## Testnet deploy (Base Sepolia)

```bash
cd contracts
npm install
cp .env.testnet.example .env.testnet
# fill in DEPLOYER_PRIVATE_KEY, B20_FACTORY_ADDRESS, BASESCAN_API_KEY
source .env.testnet

base-forge script script/Deploy.s.sol \
  --rpc-url base_sepolia \
  --broadcast \
  --verify
```

On success, the script's console output (and
`broadcast/Deploy.s.sol/84532/run-latest.json`) has the three deployed
addresses:
- **stableToken** (cUSD) — put in `backend/.env`; used internally by the
  registry, not called directly by the frontend.
- **registry** (`CornerFiRegistry`) — `frontend/.env`'s `VITE_REGISTRY_ADDRESS`.
- **secondaryMarket** — `backend/.env`'s `SECONDARY_MARKET_ADDRESS` and
  `frontend/.env`'s `VITE_SECONDARY_MARKET_ADDRESS`.

### Testnet smoke test before trusting any of it

From the admin UI (connect the `DEPLOYER_PRIVATE_KEY`'s wallet — it's the
initial admin/owner of everything deployed):

1. Apply as a test business, approve it — confirms `onboardBusiness()`
   mints a real B20 token and deploys a real `RevenuePool`.
2. Invest a small amount — confirms the stablecoin approve+invest flow.
3. Register at least 2 oracle signers on the new pool (`RevenuePool.addSigner`,
   see backend `.env`'s `SIGNER_N_PRIVATE_KEY` setup) and set a threshold.
4. Send a POS webhook (or manually enqueue a scan job) and confirm a
   `reportRevenueSigned()` transaction actually lands and the indexer picks
   it up.
5. Claim — confirms payout math and that the pool can pay out.
6. List something on `SecondaryMarket`, buy it from a second test wallet.

If any of these silently do nothing or revert unexpectedly, do not proceed
to mainnet — find out why on testnet, where it's free to iterate.

---

## Mainnet deploy (Base)

Same script, different env file, and treat it with different seriousness.

```bash
cd contracts
cp .env.mainnet.example .env.mainnet
# fill in DEPLOYER_PRIVATE_KEY, B20_FACTORY_ADDRESS, BASESCAN_API_KEY
source .env.mainnet

base-forge script script/Deploy.s.sol \
  --rpc-url base_mainnet \
  --broadcast \
  --verify \
  --slow
```

(`--slow` submits transactions one at a time instead of Foundry's default
parallel-nonce behavior — slower, but easier to follow and abort mid-way if
something looks wrong, which matters more here than the few extra seconds
it costs.)

### Mainnet checklist — go through this in order, not from memory

- [ ] Ran the full testnet smoke test above, and it worked cleanly.
- [ ] `B20_FACTORY_ADDRESS` independently verified (see above), not just
      copy-pasted from testnet with the address swapped.
- [ ] `DEPLOYER_PRIVATE_KEY` is **not** a hot wallet sitting on a laptop —
      hardware wallet or a proper key-management setup. This key becomes
      the initial `admin` on `CornerFiRegistry` and every `RevenuePool`,
      and the `owner` on `SecondaryMarket` — see the next point.
- [ ] You have a real plan to move admin off this single deployer key into
      something better (multisig, timelock) shortly after deploy — see
      TRUST.md's "What's still a real gap" note on admin authority. This
      reference build's admin model is a wallet allowlist, not governance;
      don't let that be the permanent state for a mainnet deployment
      handling real money.
- [ ] `ADMIN_WALLETS` in the backend's production env is set correctly
      before the backend goes live — an empty allowlist fails closed
      (nobody's admin), which is safe but also means nothing works until
      it's set.
- [ ] Oracle signers: you have a concrete plan for genuinely independent
      signer custody, not N keys in one env file — see the honest caveat
      in `backend/src/oracle/signerNode.js` and TRUST.md's "How is revenue
      verified" section. Mainnet is where that caveat stops being
      theoretical.
- [ ] A security review has happened, or you've explicitly accepted the
      risk of launching without one. This still cannot be self-certified.

### After a successful mainnet deploy

Same three addresses as testnet, but now they're real. Update production
`backend/.env` and `frontend/.env` (or whatever your hosting provider's
equivalent is), confirm the backend's indexer picks up activity
(`[indexer] watching pools via ...` in the logs, not the "RPC_URL not set"
fallback message), and repeat a scaled-down version of the testnet smoke
test with real, small amounts before treating the platform as live.
