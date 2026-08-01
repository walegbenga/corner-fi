import { useEffect, useMemo, useState } from "react";
import Ticker from "../components/Ticker.jsx";
import RankCard from "../components/RankCard.jsx";
import HowItWorks from "../components/HowItWorks.jsx";
import { api } from "../lib/api.js";

const CATEGORIES = ["all", "coffee", "food-truck", "gym", "bar", "barbershop"];

export default function Home() {
  const [leaderboard, setLeaderboard] = useState([]);
  const [category, setCategory] = useState("all");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);

  useEffect(() => {
    api
      .trending()
      .then((d) => setLeaderboard(d.leaderboard))
      .catch((e) => setErr(e.message))
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(
    () => (category === "all" ? leaderboard : leaderboard.filter((b) => b.category === category)),
    [leaderboard, category]
  );

  return (
    <div>
      <Ticker items={leaderboard} />

      <section className="max-w-6xl mx-auto px-5 pt-10 pb-6">
        <h1 className="font-display text-4xl md:text-5xl leading-[1.05]">
          Buy a piece of
          <br />
          your favorite spot.
        </h1>
        <p className="font-mono text-base mt-4 max-w-xl font-semibold">
          CornerFi is a platform for investing in real, revenue-generating
          businesses on-chain.
        </p>
        <p className="font-mono text-sm mt-2 max-w-xl opacity-70">
          You invest. The business generates revenue. That revenue is verified and
          distributed on-chain — reported daily, not promised.
        </p>
      </section>

      <HowItWorks />

      <section className="max-w-6xl mx-auto px-5 pb-4 flex flex-wrap gap-2 pt-8">
        {CATEGORIES.map((c) => (
          <button
            key={c}
            onClick={() => setCategory(c)}
            className={`font-mono text-xs uppercase px-3 py-1.5 border-2 border-[var(--ink)] ${
              category === c ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-white hover:bg-[var(--paper-dim)]"
            }`}
          >
            {c === "all" ? "All corners" : c.replace("-", " ")}
          </button>
        ))}
      </section>

      <section className="max-w-6xl mx-auto px-5 pb-16">
        {loading && <p className="font-mono text-sm opacity-60">Loading leaderboard…</p>}
        {err && <p className="font-mono text-sm text-[var(--signal)]">{err}</p>}
        <div className="flex flex-col gap-3">
          {filtered.map((biz, i) => (
            <RankCard key={biz.id} rank={i + 1} biz={biz} />
          ))}
        </div>
        {!loading && filtered.length === 0 && (
          <p className="font-mono text-sm opacity-60 mt-6">
            Nothing here yet. Be the first to <a href="/apply" className="underline">list a corner</a>.
          </p>
        )}
      </section>
    </div>
  );
}
