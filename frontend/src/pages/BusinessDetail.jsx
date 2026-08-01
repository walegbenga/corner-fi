import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { api } from "../lib/api.js";
import { useWallet } from "../lib/wallet.js";
import { investInPool } from "../lib/contracts.js";
import VerificationBadge from "../components/VerificationBadge.jsx";
import TxLink from "../components/TxLink.jsx";
import InfoTip from "../components/InfoTip.jsx";

export default function BusinessDetail() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [amount, setAmount] = useState(50);
  const [status, setStatus] = useState(null);
  const { wallet, connect, error: walletError } = useWallet();

  const load = () => api.business(id).then(setData).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [id]);

  if (err) return <div className="max-w-3xl mx-auto px-5 py-10 font-mono text-[var(--signal)]">{err}</div>;
  if (!data) return <div className="max-w-3xl mx-auto px-5 py-10 font-mono opacity-60">Loading…</div>;

  const { business, revenueSeries, receipts, holders, totalRaised, totalRevenue, investorGrowth, oracleConfig } = data;
  const lastPayout = receipts.length > 0 ? receipts[receipts.length - 1] : null;
  const chartData = revenueSeries.map((r) => ({ date: r.date.slice(5, 10), amount: r.amount }));
  const growthChartData = (investorGrowth || []).map((g) => ({ date: g.date.slice(5, 10), count: g.uniqueInvestors }));

  // Earnings preview: naive projection from the last 7 days of reported
  // revenue, scaled by what share of the pool this investment would
  // represent. Explicitly NOT a promise — past revenue reported on-chain is
  // real, but nothing about future revenue is guaranteed, and this doesn't
  // account for the business's revenue changing, the pool growing as other
  // people invest, or accrual timing. Framed as an estimate on purpose.
  const last7 = receipts.slice(-7).reduce((s, r) => s + Number(r.amount_usd), 0);
  const projectedMonthlyRevenue = (last7 / 7) * 30;
  const investAmount = Number(amount) || 0;
  const projectedShare = totalRaised + investAmount > 0 ? investAmount / (totalRaised + investAmount) : 0;
  const projectedMonthlyEarnings = projectedMonthlyRevenue * projectedShare;

  async function handleInvest(e) {
    e.preventDefault();
    if (!wallet) return connect();
    if (!business.pool_address) {
      setStatus("This corner's on-chain pool hasn't been deployed yet.");
      return;
    }
    setStatus("pending");
    try {
      // Direct wallet-signed contract call — approve() then invest() against
      // RevenuePool, no backend write involved. See lib/contracts.js.
      await investInPool({ poolAddress: business.pool_address, amountUsd: Number(amount), account: wallet });
      setStatus("ok");
      // The chain indexer picks this up on its next poll (every few seconds),
      // not instantly — a short delay before refreshed numbers show up here
      // and in Portfolio is expected, not a bug.
      setTimeout(load, 4000);
    } catch (e2) {
      setStatus(e2.shortMessage || e2.message);
    }
  }

  return (
    <div className="max-w-4xl mx-auto px-5 py-8">
      <Link to="/" className="font-mono text-xs opacity-60 hover:opacity-100">← back to leaderboard</Link>

      <div className="flex items-start justify-between mt-3 flex-wrap gap-4">
        <div>
          <h1 className="font-display text-3xl">{business.name}</h1>
          <p className="font-mono text-sm opacity-70 mt-1">{business.tagline}</p>
          <p className="font-mono text-xs opacity-50 mt-1">
            {business.city}, {business.state} · ${business.symbol} · Corner token: {business.corner_token || "not yet minted"}
          </p>
        </div>
        <div className="text-right font-mono text-sm">
          <div>{holders} holders</div>
          <div>${totalRaised.toLocaleString()} raised</div>
          <div>${Math.round(totalRevenue).toLocaleString()} lifetime revenue</div>
          {oracleConfig?.signerThreshold && (
            <div className="text-xs opacity-60 mt-1">
              Oracle: {oracleConfig.signerThreshold}-of-{oracleConfig.signerTotal}{" "}
              <InfoTip label="Revenue only counts once this many independent signers have each verified it — no single party can post fake numbers.">
                signers
              </InfoTip>{" "}
              required
            </div>
          )}
        </div>
      </div>

      <div className="bg-white border-2 border-[var(--ink)] mt-6 p-4">
        <div className="font-mono text-xs uppercase opacity-60 mb-2">Daily revenue (reported on-chain)</div>
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={chartData}>
            <CartesianGrid stroke="#17151222" />
            <XAxis dataKey="date" tick={{ fontSize: 11, fontFamily: "IBM Plex Mono" }} />
            <YAxis tick={{ fontSize: 11, fontFamily: "IBM Plex Mono" }} width={40} />
            <Tooltip contentStyle={{ fontFamily: "IBM Plex Mono", fontSize: 12 }} />
            <Line type="monotone" dataKey="amount" stroke="#E8442C" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      {growthChartData.length > 1 && (
        <div className="bg-white border-2 border-[var(--ink)] mt-6 p-4">
          <div className="font-mono text-xs uppercase opacity-60 mb-2">Investor growth</div>
          <ResponsiveContainer width="100%" height={140}>
            <LineChart data={growthChartData}>
              <CartesianGrid stroke="#17151222" />
              <XAxis dataKey="date" tick={{ fontSize: 11, fontFamily: "IBM Plex Mono" }} />
              <YAxis tick={{ fontSize: 11, fontFamily: "IBM Plex Mono" }} width={30} allowDecimals={false} />
              <Tooltip contentStyle={{ fontFamily: "IBM Plex Mono", fontSize: 12 }} />
              <Line type="stepAfter" dataKey="count" stroke="#1F7A4D" strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-6 mt-6">
        <div className="bg-white border-2 border-[var(--ink)] p-4 receipt-edge pb-8">
          <div className="font-mono text-xs uppercase opacity-60 mb-2">Invest</div>
          <p className="font-mono text-xs opacity-70 mb-3">
            Perk: {business.perk || "—"} ·{" "}
            <InfoTip label="The most any single wallet can ever invest in this business — keeps ownership from concentrating in one holder.">
              Per-investor cap
            </InfoTip>
            : ${business.investor_cap_usd}
          </p>
          <form onSubmit={handleInvest} className="flex flex-col gap-3">
            <label className="font-mono text-xs opacity-60">Amount (USD, cUSD B20 stablecoin)</label>
            <input
              type="number"
              min="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="font-mono border-2 border-[var(--ink)] px-3 py-2 bg-[var(--paper)]"
            />

            {investAmount > 0 && last7 > 0 && (
              <div className="bg-[var(--paper-dim)] border border-[var(--ink)]/30 px-3 py-2">
                <div className="font-mono text-xs opacity-60">Estimated earnings at this business's recent pace:</div>
                <div className="font-mono text-lg text-[var(--cash)]">
                  ~${projectedMonthlyEarnings.toFixed(2)}<span className="text-xs opacity-60"> / month</span>
                </div>
                <div className="font-mono text-[10px] opacity-50 mt-1">
                  Based on the last 7 days of on-chain revenue and your {(projectedShare * 100).toFixed(2)}% share of
                  the pool. Not a guarantee — future revenue can go up or down.
                </div>
              </div>
            )}

            <button
              type="submit"
              className="font-mono uppercase text-sm bg-[var(--ink)] text-[var(--paper)] px-4 py-2 hover:bg-[var(--signal)] transition-colors"
            >
              {wallet ? `Buy $${business.symbol}` : "Connect wallet to invest"}
            </button>
            {status === "pending" && <p className="font-mono text-xs opacity-60">Confirm in your wallet, then waiting for the transaction…</p>}
            {status === "ok" && <p className="font-mono text-xs text-[var(--cash)]">Transaction confirmed. Check Portfolio in a few seconds.</p>}
            {status && status !== "pending" && status !== "ok" && (
              <p className="font-mono text-xs text-[var(--signal)]">{status}</p>
            )}
            {walletError && <p className="font-mono text-xs text-[var(--signal)]">{walletError}</p>}
          </form>
        </div>

        <div className="bg-white border-2 border-[var(--ink)] p-4">
          <div className="flex items-center justify-between mb-2">
            <div className="font-mono text-xs uppercase opacity-60">Receipt feed</div>
            {lastPayout && (
              <div className="font-mono text-[10px] opacity-50">
                Last reported: {lastPayout.reported_at.slice(0, 10)}
              </div>
            )}
          </div>
          <div className="flex flex-col gap-2 max-h-80 overflow-y-auto">
            {receipts.slice().reverse().map((r, i) => (
              <div key={i} className="font-mono text-xs border-b border-dashed border-[var(--ink)]/20 pb-2">
                <div className="flex justify-between items-center">
                  <span className="opacity-60">{r.reported_at.slice(0, 10)}</span>
                  <span className="text-[var(--cash)]">+${Number(r.amount_usd).toLocaleString()}</span>
                </div>
                <div className="flex justify-between items-center mt-1">
                  <VerificationBadge verification={r.verification} oracleConfig={oracleConfig} />
                  <TxLink txHash={r.tx_hash} />
                </div>
              </div>
            ))}
            {receipts.length === 0 && <p className="opacity-50">No revenue reported yet.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
