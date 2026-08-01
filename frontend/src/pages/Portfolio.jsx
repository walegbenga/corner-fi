import { useEffect, useState } from "react";
import { api } from "../lib/api.js";
import { useWallet } from "../lib/wallet.js";
import { claimFromPool, listForSale } from "../lib/contracts.js";
import InfoTip from "../components/InfoTip.jsx";

export default function Portfolio() {
  const { wallet, connect, disconnect, connecting, error: walletError } = useWallet();
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [claiming, setClaiming] = useState(null); // business id currently claiming, or null
  const [claimError, setClaimError] = useState(null);
  const [listing, setListing] = useState(null); // business id currently being listed, or null

  const load = (addr) => api.portfolio(addr).then(setData).catch((e) => setErr(e.message));

  useEffect(() => {
    if (wallet) load(wallet);
  }, [wallet]);

  async function handleClaim(businessId, poolAddress) {
    setClaiming(businessId);
    setClaimError(null);
    try {
      // Direct wallet-signed call to RevenuePool.claim() — no backend write
      // involved. The indexer reflects the new balance a few seconds later.
      await claimFromPool({ poolAddress, account: wallet });
      setTimeout(() => load(wallet), 4000);
    } catch (e) {
      setClaimError(e.shortMessage || e.message);
    } finally {
      setClaiming(null);
    }
  }

  async function handleList(position) {
    const amountStr = prompt(`How many $${position.business.symbol} shares to list?`, Math.floor(position.shares));
    if (!amountStr) return;
    const priceStr = prompt(`Price per share (USD)?`, "1.00");
    if (!priceStr) return;

    setListing(position.business.id);
    setClaimError(null);
    try {
      await listForSale({
        cornerTokenAddress: position.business.corner_token,
        amount: Number(amountStr),
        pricePerShareUsd: Number(priceStr),
        account: wallet,
      });
      setTimeout(() => load(wallet), 4000);
    } catch (e) {
      setClaimError(e.shortMessage || e.message);
    } finally {
      setListing(null);
    }
  }

  if (!wallet) {
    return (
      <div className="max-w-2xl mx-auto px-5 py-16 text-center">
        <h1 className="font-display text-3xl mb-3">No wallet connected</h1>
        <p className="font-mono text-sm opacity-70 mb-6">Connect to see what corners you own a piece of.</p>
        <button
          onClick={connect}
          disabled={connecting}
          className="font-mono uppercase text-sm bg-[var(--ink)] text-[var(--paper)] px-5 py-2.5 hover:bg-[var(--signal)] disabled:opacity-50"
        >
          {connecting ? "Check your wallet…" : "Connect wallet"}
        </button>
        {walletError && <p className="font-mono text-xs text-[var(--signal)] mt-3">{walletError}</p>}
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-5 py-8">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="font-display text-3xl">Your corners</h1>
          <p className="font-mono text-xs opacity-50 mt-1">{wallet}</p>
        </div>
        <button onClick={disconnect} className="font-mono text-xs underline opacity-60 hover:opacity-100">
          disconnect
        </button>
      </div>

      {err && <p className="font-mono text-sm text-[var(--signal)] mt-4">{err}</p>}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-4 mt-6 font-mono text-sm">
            <div className="bg-white border-2 border-[var(--ink)] p-4">
              <div className="opacity-60 text-xs uppercase">Total invested</div>
              <div className="text-2xl mt-1">${data.totalInvested.toLocaleString()}</div>
            </div>
            <div className="bg-white border-2 border-[var(--ink)] p-4">
              <div className="opacity-60 text-xs uppercase">Claimable now</div>
              <div className="text-2xl mt-1 text-[var(--cash)]">${data.totalClaimable.toLocaleString()}</div>
            </div>
          </div>

          <div className="flex flex-col gap-3 mt-6">
            {data.positions.map((p) => (
              <div key={p.business.id} className="bg-white border-2 border-[var(--ink)] p-4 flex items-center justify-between flex-wrap gap-3">
                <div>
                  <div className="font-display text-lg">{p.business.name} <span className="font-mono text-xs opacity-60">${p.business.symbol}</span></div>
                  <div className="font-mono text-xs opacity-60">
                    Invested ${p.invested} · {p.sharePct}%{" "}
                    <InfoTip label="Your slice of this business's total revenue pool — this is what determines how much of each reported payout is yours.">
                      of pool
                    </InfoTip>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="font-mono text-sm text-[var(--cash)]">${p.claimableUsd} claimable</div>
                  <button
                    disabled={listing === p.business.id || !p.business.corner_token}
                    onClick={() => handleList(p)}
                    className="font-mono text-xs uppercase bg-white border-2 border-[var(--ink)] px-3 py-2 disabled:opacity-30 hover:bg-[var(--paper-dim)]"
                  >
                    {listing === p.business.id ? "Confirming…" : "List for sale"}
                  </button>
                  <button
                    disabled={p.claimableUsd <= 0 || claiming === p.business.id || !p.business.pool_address}
                    onClick={() => handleClaim(p.business.id, p.business.pool_address)}
                    className="font-mono text-xs uppercase bg-[var(--ink)] text-[var(--paper)] px-3 py-2 disabled:opacity-30 hover:bg-[var(--signal)]"
                  >
                    {claiming === p.business.id ? "Confirming…" : "Claim"}
                  </button>
                </div>
              </div>
            ))}
            {claimError && <p className="font-mono text-xs text-[var(--signal)]">{claimError}</p>}
            {data.positions.length === 0 && (
              <p className="font-mono text-sm opacity-60">No positions yet — go back the leaderboard and buy in.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
