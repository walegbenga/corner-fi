# CornerFi — Trust & Security

CornerFi is a platform for investing in real, revenue-generating businesses
on-chain. Every answer below should be read against that: the trust
questions that matter here are about whether revenue is real and correctly
verified, not about protocol tokenomics or emissions.

Plain answers to the questions any serious reviewer (or investor, or
business owner) should ask before trusting this system with money. Where
the honest answer is "not yet" or "this is a real limitation," it says so —
a trust document that only lists strengths isn't a trust document.

---

## How is revenue verified?

Not by trusting a single backend. `RevenuePool.reportRevenueSigned()` only
accepts a revenue figure once a threshold (M-of-N) of independently-keyed
signers have each produced a valid EIP-712 signature over the identical
payload, verified on-chain via `ecrecover`. No single key — not a POS
integration's key, not an admin's key — can unilaterally put revenue
on-chain.

**What this doesn't solve by itself:** signer *independence* is a
deployment decision, not a code guarantee. If one operator holds every
signing key on one server, the threshold is procedural, not structural. See
`backend/src/oracle/signerNode.js` for the explicit reference-implementation
caveat — this repo demonstrates the verification mechanics correctly but
does not itself constitute a decentralized set of signers.

## Who controls payouts?

Nobody, directly — payouts are pull-based. `RevenuePool.claim()` lets any
investor withdraw their own pro-rata share of whatever revenue has been
attested on-chain; there is no admin function that pushes funds to anyone
or redirects a payout. The only way money moves out of a pool is an
investor calling `claim()` on their own behalf.

## Can funds be locked or stolen?

**Locked:** yes, in one specific way worth naming directly — if
`legacyReportingDisabled` is set and the oracle's signer threshold can
never be met again (e.g. too many signer keys lost with no replacement
process), no further revenue can be reported into that pool, though
existing claimable balances remain claimable. This is a real operational
risk that argues for a proper signer key-recovery process before disabling
the emergency path, not just flipping the switch.

**Stolen:** the contracts don't currently hold value beyond what's actively
in a pool's revenue-share accounting (deposits become corner-token shares
immediately, revenue is claimed out promptly by design). Reentrancy is
guarded on every state-changing external-call path (`invest`, `claim`,
`reportRevenueSigned`) via OpenZeppelin's `ReentrancyGuard`, layered on top
of checks-effects-interactions ordering. That said — **this has not been
independently audited.** Treat "no known exploit path" as different from
"audited," because it is.

## Is there upgradeability?

No. `RevenuePool`, `CornerFiRegistry`, and `SecondaryMarket` are not
proxy-upgradeable — what's deployed is what runs, permanently. This is a
deliberate tradeoff: upgradeability is itself a trust surface (whoever
controls the upgrade key can change the rules retroactively), and a
non-upgradeable contract can't have that failure mode. The cost is that a
bug found post-deployment requires migrating to a new contract rather than
patching in place — which is why the pre-launch audit matters more here,
not less.

## What can the admin actually do?

Concretely, per `RevenuePool.sol`:
- Pause/unpause a pool (`setPaused`)
- Adjust supply/investor caps within bounds (`setCaps` — cannot set below
  already-issued supply)
- Add/remove oracle signers and adjust the signature threshold
  (`addSigner`/`removeSigner`/`setThreshold`)
- Use the break-glass single-signer revenue path (`emergencyReportRevenue`)
  until it's permanently disabled (`disableLegacyReporting`)

The admin **cannot**: withdraw investor funds, redirect a claim to another
address, mint corner tokens outside the `invest()` path, or change historical
revenue/investment records (every write is an immutable event on-chain).

**What's still a real gap:** admin authority is a wallet allowlist
(`ADMIN_WALLETS` env var), not a multisig or timelocked governance process.
An admin who can unilaterally set the signer set can, over enough steps,
approximate the old single-point-of-trust problem this whole oracle
redesign exists to fix. Moving admin to a timelocked multisig is the
natural next step before this handles meaningful value.

## Is this audited?

No. This cannot be self-certified — it needs an independent security firm
review, and that's explicitly out of scope for what an AI pair-programming
session can provide. Everything above describes what the code does, not a
guarantee that it's free of undiscovered bugs.

## What data can the backend forge, if compromised?

Nothing that survives contact with the chain. The backend has no write path
for investments, claims, or revenue — `chain/indexer.js` only ever writes
what it reads from real on-chain event logs. A fully compromised backend
could serve a malicious leaderboard, deny service, or leak POS webhook
payloads sitting in its database — genuinely bad outcomes, but distinct in
kind from "can fabricate money."
