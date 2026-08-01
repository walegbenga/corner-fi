import { useState } from "react";
import { api } from "../lib/api.js";
import { useWallet } from "../lib/wallet.js";

const CATEGORIES = ["coffee", "food-truck", "gym", "bar", "barbershop", "other"];

export default function Apply() {
  const { wallet, connect, connecting, error: walletError } = useWallet();
  const [form, setForm] = useState({
    name: "", symbol: "", category: "coffee", city: "", state: "",
    tagline: "", perk: "", investorCapUsd: 5000,
  });
  const [status, setStatus] = useState(null);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    const activeWallet = wallet || (await connect());
    if (!activeWallet) return; // connect() already surfaced an error via walletError
    setStatus("pending");
    try {
      // No ownerWallet in the payload — the backend derives it from the
      // verified SIWE session, so this listing can only ever be "owned by"
      // the wallet that actually signed in, not whatever the client claims.
      await api.apply(form);
      setStatus("ok");
    } catch (err) {
      setStatus(err.message);
    }
  }

  if (status === "ok") {
    return (
      <div className="max-w-xl mx-auto px-5 py-16 text-center">
        <h1 className="font-display text-3xl mb-3">You're in the queue.</h1>
        <p className="font-mono text-sm opacity-70">
          Our team reviews new corners before minting the B20 token and opening the pool.
          You'll hear back at the wallet you connected.
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-xl mx-auto px-5 py-10">
      <h1 className="font-display text-3xl">List your corner</h1>
      <p className="font-mono text-sm opacity-70 mt-2">
        Turn your daily sales into a token people can actually hold. Approval mints a
        B20 Security token for your business and opens a revenue-share pool.
      </p>
      <div className="font-mono text-xs opacity-60 mt-3 bg-[var(--paper-dim)] border border-[var(--ink)]/30 px-3 py-2">
        What happens next: our team reviews every application (usually within a few
        days) before anything gets minted — this isn't instant, and not every
        application is approved.
      </div>

      <form onSubmit={submit} className="flex flex-col gap-4 mt-8">
        <Field label="Business name"><input required value={form.name} onChange={set("name")} className="input" /></Field>
        <Field label="Ticker symbol (e.g. LOUD)"><input required maxLength={6} value={form.symbol} onChange={(e) => setForm(f => ({...f, symbol: e.target.value.toUpperCase()}))} className="input" /></Field>
        <Field label="Category">
          <select value={form.category} onChange={set("category")} className="input">
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="City"><input required value={form.city} onChange={set("city")} className="input" /></Field>
          <Field label="State"><input required maxLength={2} value={form.state} onChange={(e) => setForm(f => ({...f, state: e.target.value.toUpperCase()}))} className="input" /></Field>
        </div>
        <Field label="Tagline"><input value={form.tagline} onChange={set("tagline")} className="input" placeholder="One line, make it fun" /></Field>
        <Field label="Holder perk"><input value={form.perk} onChange={set("perk")} className="input" placeholder="e.g. free drink at 100 tokens" /></Field>
        <Field label="Per-investor cap (USD)"><input type="number" value={form.investorCapUsd} onChange={set("investorCapUsd")} className="input" /></Field>

        <button type="submit" disabled={connecting} className="font-mono uppercase text-sm bg-[var(--ink)] text-[var(--paper)] px-5 py-2.5 hover:bg-[var(--signal)] mt-2 disabled:opacity-50">
          {connecting ? "Check your wallet…" : wallet ? "Submit for review" : "Connect wallet & submit"}
        </button>
        {status === "pending" && <p className="font-mono text-xs opacity-60">Submitting…</p>}
        {status && status !== "pending" && <p className="font-mono text-xs text-[var(--signal)]">{status}</p>}
        {walletError && <p className="font-mono text-xs text-[var(--signal)]">{walletError}</p>}
      </form>

      <style>{`.input { font-family: 'IBM Plex Mono', monospace; border: 2px solid var(--ink); background: white; padding: 0.5rem 0.75rem; }`}</style>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-mono text-xs uppercase opacity-60">{label}</span>
      {children}
    </label>
  );
}
