# Testing locally (Hardhat)

The contracts also have a full Hardhat setup alongside the Foundry deploy
path in `../DEPLOYMENT.md` — same source files (`../src/`), two toolchains.
Use whichever you're already comfortable with; nothing here requires
Foundry.

```bash
cd contracts
npm install
npx hardhat compile
npx hardhat test
```

You should see **26 passing** across three test files. If you see
`Stack too deep` on `CornerFiRegistry`, `viaIR: true` isn't taking effect —
check `hardhat.config.js` wasn't edited to remove it (that function has
enough parameters to need it even with the optimizer on).

## Why there are mock contracts (`../src/mocks/`)

Base's B20 precompile only exists on Base itself — there's nothing to
deploy against on Hardhat's local network, or any network other than Base.
`MockERC20.sol` and `MockB20Factory.sol` stand in for real B20 tokens and
the real factory so the actual contract *logic* (caps, the multi-signer
oracle, fees, escrow, reentrancy) can be exercised end to end locally.

**What this proves:** `RevenuePool`, `SecondaryMarket`, and
`CornerFiRegistry`'s own logic is correct.
**What this does not prove:** that `CornerFiRegistry`'s call into the real
B20 factory (selector, parameter encoding, `InitCall` handling) matches
what the actual precompile expects. That can only be verified against Base
itself — see `DEPLOYMENT.md`'s repeated warning about the placeholder
factory address, and its testnet-first checklist.

The mocks are never referenced by `Deploy.s.sol` or any real deployment
path — they exist purely under `src/mocks/` for test convenience. (They
live under `src/` rather than a separate directory only so both Hardhat's
and Foundry's default source roots pick them up without extra config;
Foundry will happily compile them alongside the real contracts too, since
they're just never *deployed* by anything.)

## What's actually covered

- **`RevenuePool.test.js`** — the important one. Invest/cap enforcement,
  the full multi-signer oracle flow (real EIP-712 signatures via ethers'
  `signTypedData`, not mocked signature verification), rejecting
  insufficient/unauthorized/duplicate signatures, nonce replay protection,
  platform fee math (including the 10% hard cap), the legacy break-glass
  path and its permanent kill switch, cap management, pausability.
- **`SecondaryMarket.test.js`** — escrow on list, buy/fee math, owner-only
  fee config with its 5% cap, cancel/reclaim, rejecting trades on a
  filled/cancelled listing. **This test suite is what caught a real pricing
  bug** — `pricePerShare` was documented and computed as "price per one raw
  token unit," but every caller (the frontend, this test suite's own first
  draft) naturally sends "price per one whole token." That mismatch made
  `totalPrice` come out ~1,000,000× too large, which surfaced immediately
  as a failing test rather than a silent bug shipped to testnet. Fixed in
  `SecondaryMarket.sol` via an explicit `PRICE_SCALE` constant — worth
  knowing this happened, since it's a concrete example of why this test
  suite existing matters, not just a hypothetical.
- **`CornerFiRegistry.test.js`** — onboarding mints a real token via
  `MockB20Factory`, deploys a real `RevenuePool` with the requested caps,
  rejects zero caps, rejects non-admin callers.

## Extending this

If you add a new contract or a new function with real money-movement logic,
it should get a test here before it gets a deploy script run against
testnet — the whole point of this setup is that Hardhat's local network is
free and instant to iterate against, unlike testnet.
