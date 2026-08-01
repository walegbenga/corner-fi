import { useEffect, useState } from "react";
import { api } from "../lib/api.js";
import { useWallet } from "../lib/wallet.js";
import { onboardBusinessOnChain, setPoolFeeConfig, setMarketFeeConfig } from "../lib/contracts.js";

export default function Admin() {
  const { wallet, connect, connecting, error: walletError } = useWallet();
  const [overview, setOverview] = useState(null);
  const [tab, setTab] = useState("pending");
  const [rows, setRows] = useState([]);
  const [err, setErr] = useState(null);
  const [approving, setApproving] = useState(null); // business id currently being onboarded on-chain

  async function loadTab(t) {
    setTab(t);
    const status = t === "all" ? undefined : t;
    try {
      const d = await api.admin.businesses(status);
      setRows(d.businesses);
    } catch (e) {
      setErr(e.message);
    }
  }

  async function loadOverview() {
    try {
      setOverview(await api.admin.overview());
      setErr(null);
    } catch (e) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    if (wallet) {
      loadOverview();
      loadTab(tab);
    }
  }, [wallet]);

  async function act(fn, ...args) {
    try {
      await fn(...args);
      loadTab(tab);
      loadOverview();
    } catch (e) {
      setErr(e.message);
    }
  }

  /**
   * Approving a business is a two-step real flow now, not a backend call
   * with fake placeholder addresses: mint the B20 token + deploy the
   * RevenuePool on-chain (admin's own wallet signs it), then persist the
   * resulting addresses to the backend once the tx confirms.
   */
  async function handleApprove(b) {
    setApproving(b.id);
    setErr(null);
    try {
      const DEFAULT_SUPPLY_CAP = 250_000_000_000n; // $250,000 at 6 decimals — matches CornerFiRegistry's default
      const DEFAULT_INVESTOR_CAP = 5_000_000_000n;  // $5,000 at 6 decimals

      const result = await onboardBusinessOnChain({
        businessOwner: b.owner_wallet,
        name: b.name,
        symbol: b.symbol,
        category: b.category,
        city: b.city,
        supplyCap: DEFAULT_SUPPLY_CAP,
        perInvestorCap: DEFAULT_INVESTOR_CAP,
        account: wallet,
      });

      if (result.status !== "success") {
        throw new Error("On-chain transaction reverted.");
      }
      if (!result.pool || !result.cornerToken) {
        throw new Error("Transaction confirmed but the BusinessOnboarded event wasn't found in the receipt — check the tx manually.");
      }

      await api.admin.approve(b.id, { cornerToken: result.cornerToken, poolAddress: result.pool });
      loadTab(tab);
      loadOverview();
    } catch (e) {
      setErr(e.shortMessage || e.message);
    } finally {
      setApproving(null);
    }
  }

  /**
   * Sets (or clears) the platform's revenue-share cut for one business's
   * pool. Direct wallet-signed contract call — the on-chain 10% cap
   * (RevenuePool.MAX_FEE_BPS) is the real enforcement; this UI just collects
   * the two numbers. Passing an empty recipient disables the fee entirely.
   */
  async function handleSetPoolFee(b) {
    const recipient = prompt(
      `Fee recipient address for ${b.name} (leave blank to disable the fee entirely):`,
      ""
    );
    if (recipient === null) return;
    let bps = 0;
    if (recipient.trim() !== "") {
      const bpsInput = prompt("Fee in basis points (e.g. 250 = 2.5%, max 1000 = 10%):", "250");
      if (bpsInput === null) return;
      bps = Number(bpsInput);
    }
    setApproving(b.id);
    setErr(null);
    try {
      const result = await setPoolFeeConfig({
        poolAddress: b.pool_address,
        feeRecipient: recipient.trim() === "" ? "0x0000000000000000000000000000000000000000" : recipient.trim(),
        feeBpsValue: bps,
        account: wallet,
      });
      if (result.status !== "success") throw new Error("Fee config transaction reverted.");
    } catch (e) {
      setErr(e.shortMessage || e.message);
    } finally {
      setApproving(null);
    }
  }

  /** Same idea, for the shared SecondaryMarket contract's trading fee (max 5%). */
  async function handleSetMarketFee() {
    const recipient = prompt("Secondary market fee recipient (leave blank to disable):", "");
    if (recipient === null) return;
    let bps = 0;
    if (recipient.trim() !== "") {
      const bpsInput = prompt("Fee in basis points (e.g. 150 = 1.5%, max 500 = 5%):", "150");
      if (bpsInput === null) return;
      bps = Number(bpsInput);
    }
    setErr(null);
    try {
      const result = await setMarketFeeConfig({
        feeRecipient: recipient.trim() === "" ? "0x0000000000000000000000000000000000000000" : recipient.trim(),
        feeBpsValue: bps,
        account: wallet,
      });
      if (result.status !== "success") throw new Error("Market fee config transaction reverted.");
    } catch (e) {
      setErr(e.shortMessage || e.message);
    }
  }

  if (!wallet) {
    return (
      <div className="max-w-sm mx-auto px-5 py-20 text-center">
        <h1 className="font-display text-2xl mb-3">Admin</h1>
        <p className="font-mono text-xs opacity-60 mb-6">
          Admin actions require a wallet on the server's allowlist. Signing in proves you
          control the wallet — it doesn't by itself grant admin, the allowlist does.
        </p>
        <button
          onClick={connect}
          disabled={connecting}
          className="font-mono uppercase text-sm bg-[var(--ink)] text-[var(--paper)] px-4 py-2 w-full hover:bg-[var(--signal)] disabled:opacity-50"
        >
          {connecting ? "Check your wallet…" : "Sign in with wallet"}
        </button>
        {walletError && <p className="font-mono text-xs text-[var(--signal)] mt-2">{walletError}</p>}
      </div>
    );
  }

  if (err === "not_admin" || (err && err.toLowerCase().includes("allowlist"))) {
    return (
      <div className="max-w-sm mx-auto px-5 py-20 text-center">
        <h1 className="font-display text-2xl mb-3">Not an admin wallet</h1>
        <p className="font-mono text-xs opacity-60">
          {wallet} is signed in but isn't on the admin allowlist (<code>ADMIN_WALLETS</code> on the server).
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-5 py-8">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-6">
        <h1 className="font-display text-3xl">Admin</h1>
        <span className="font-mono text-xs opacity-50">{wallet}</span>
      </div>

      {err && <p className="font-mono text-sm text-[var(--signal)] mb-4">{err}</p>}

      {overview && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4 font-mono text-sm">
          <Stat label="Approved" value={overview.approvedBusinesses} />
          <Stat label="Pending" value={overview.pendingBusinesses} />
          <Stat label="Liquidity" value={`$${overview.totalLiquidity.toLocaleString()}`} />
          <Stat label="Revenue reported" value={`$${overview.totalRevenueReported.toLocaleString()}`} />
          <Stat label="Investors" value={overview.totalInvestors} />
        </div>
      )}

      <div className="flex items-center justify-between mb-8 bg-white border-2 border-[var(--ink)] p-3">
        <div className="font-mono text-xs opacity-60">
          Platform fees are off by default per pool and on the shared secondary
          market — see <code>/api/analytics/platform-revenue</code> for a fully
          public breakdown of what's actually been collected.
        </div>
        <button onClick={handleSetMarketFee} className="btn-neutral shrink-0">
          Set market fee
        </button>
      </div>

      <div className="flex gap-2 mb-4">
        {["pending", "approved", "paused", "rejected", "all"].map((t) => (
          <button
            key={t}
            onClick={() => loadTab(t)}
            className={`font-mono text-xs uppercase px-3 py-1.5 border-2 border-[var(--ink)] ${
              tab === t ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-white"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-3">
        {rows.map((b) => (
          <div key={b.id} className="bg-white border-2 border-[var(--ink)] p-4 flex items-center justify-between flex-wrap gap-3">
            <div>
              <div className="font-display text-lg">{b.name} <span className="font-mono text-xs opacity-60">${b.symbol}</span></div>
              <div className="font-mono text-xs opacity-60">
                {b.category} · {b.city}, {b.state} · owner {b.owner_wallet.slice(0, 10)}… · cap ${b.investor_cap_usd}
              </div>
              <div className="font-mono text-[10px] opacity-40 mt-1">
                token: {b.corner_token || "—"} · pool: {b.pool_address || "—"}
              </div>
            </div>
            <div className="flex gap-2 flex-wrap">
              {b.status === "pending" && (
                <>
                  <button onClick={() => handleApprove(b)} disabled={approving === b.id} className="btn-ok disabled:opacity-50">
                    {approving === b.id ? "Confirm in wallet…" : "Approve"}
                  </button>
                  <button onClick={() => act(api.admin.reject, b.id)} className="btn-bad">Reject</button>
                </>
              )}
              {b.status === "approved" && (
                <button onClick={() => act(api.admin.pause, b.id)} className="btn-bad">Pause</button>
              )}
              {b.status === "paused" && (
                <button onClick={() => act(api.admin.unpause, b.id)} className="btn-ok">Unpause</button>
              )}
              <button
                onClick={() => {
                  const v = prompt("New per-investor cap (USD)", b.investor_cap_usd);
                  if (v) act(api.admin.setCap, b.id, Number(v));
                }}
                className="btn-neutral"
              >
                Set cap
              </button>
              {b.pool_address && (
                <button onClick={() => handleSetPoolFee(b)} disabled={approving === b.id} className="btn-neutral disabled:opacity-50">
                  {approving === b.id ? "Confirm in wallet…" : "Set fee"}
                </button>
              )}
            </div>
          </div>
        ))}
        {rows.length === 0 && <p className="font-mono text-sm opacity-60">Nothing in "{tab}".</p>}
      </div>

      <style>{`
        .btn-ok { font-family: 'IBM Plex Mono', monospace; font-size: 12px; text-transform: uppercase; background: var(--cash); color: white; padding: 0.5rem 0.75rem; }
        .btn-bad { font-family: 'IBM Plex Mono', monospace; font-size: 12px; text-transform: uppercase; background: var(--signal); color: white; padding: 0.5rem 0.75rem; }
        .btn-neutral { font-family: 'IBM Plex Mono', monospace; font-size: 12px; text-transform: uppercase; background: var(--ink); color: var(--paper); padding: 0.5rem 0.75rem; }
      `}</style>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="bg-white border-2 border-[var(--ink)] p-3">
      <div className="opacity-60 text-[10px] uppercase">{label}</div>
      <div className="text-lg mt-0.5">{value}</div>
    </div>
  );
}
