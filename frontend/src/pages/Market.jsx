import { useEffect, useState } from "react";
import { api } from "../lib/api.js";
import { useWallet } from "../lib/wallet.js";
import { buyListing } from "../lib/contracts.js";

export default function Market() {
  const { wallet, connect, error: walletError } = useWallet();
  const [listings, setListings] = useState([]);
  const [err, setErr] = useState(null);
  const [loading, setLoading] = useState(true);
  const [buying, setBuying] = useState(null);
  const [buyError, setBuyError] = useState(null);

  const load = () =>
    api
      .market()
      .then((d) => setListings(d.listings))
      .catch((e) => setErr(e.message))
      .finally(() => setLoading(false));

  useEffect(() => { load(); }, []);

  async function handleBuy(listing) {
    if (!wallet) return connect();
    setBuying(listing.listing_id);
    setBuyError(null);
    try {
      await buyListing({ listingId: listing.listing_id, account: wallet });
      setTimeout(load, 4000);
    } catch (e) {
      setBuyError(e.shortMessage || e.message);
    } finally {
      setBuying(null);
    }
  }

  return (
    <div className="max-w-4xl mx-auto px-5 py-8">
      <h1 className="font-display text-3xl">Secondary market</h1>
      <p className="font-mono text-sm opacity-70 mt-2">
        Buy or exit a corner position directly from another holder — no waiting on revenue claims.
        Listings are escrowed on-chain the moment they're posted.
      </p>

      {loading && <p className="font-mono text-sm opacity-60 mt-6">Loading listings…</p>}
      {err && <p className="font-mono text-sm text-[var(--signal)] mt-6">{err}</p>}
      {buyError && <p className="font-mono text-sm text-[var(--signal)] mt-4">{buyError}</p>}
      {walletError && <p className="font-mono text-sm text-[var(--signal)] mt-4">{walletError}</p>}

      <div className="flex flex-col gap-3 mt-6">
        {listings.map((l) => (
          <div key={l.listing_id} className="bg-white border-2 border-[var(--ink)] p-4 flex items-center justify-between flex-wrap gap-3">
            <div>
              <div className="font-display text-lg">
                {l.business_name} <span className="font-mono text-xs opacity-60">${l.symbol}</span>
              </div>
              <div className="font-mono text-xs opacity-60">
                {l.amount} shares @ ${l.price_per_share}/share &#8226; seller {l.seller_wallet.slice(0, 10)}…
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="font-mono text-sm">
                total <span className="text-[var(--cash)]">${(l.amount * l.price_per_share).toFixed(2)}</span>
              </div>
              <button
                disabled={buying === l.listing_id || l.seller_wallet.toLowerCase() === wallet?.toLowerCase()}
                onClick={() => handleBuy(l)}
                className="font-mono text-xs uppercase bg-[var(--ink)] text-[var(--paper)] px-3 py-2 disabled:opacity-30 hover:bg-[var(--signal)]"
              >
                {buying === l.listing_id ? "Confirming…" : l.seller_wallet.toLowerCase() === wallet?.toLowerCase() ? "Your listing" : "Buy"}
              </button>
            </div>
          </div>
        ))}
        {!loading && listings.length === 0 && (
          <p className="font-mono text-sm opacity-60">No open listings right now. List shares from your Portfolio page.</p>
        )}
      </div>
    </div>
  );
}
