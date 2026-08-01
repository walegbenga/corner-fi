import { Link } from "react-router-dom";
import InfoTip from "./InfoTip.jsx";

const CATEGORY_EMOJI = {
  coffee: "☕",
  "food-truck": "🌮",
  gym: "🏋️",
  bar: "🍺",
  barbershop: "💈",
};

export default function RankCard({ rank, biz }) {
  const hot = biz.momentumPct >= 15;
  return (
    <Link
      to={`/corner/${biz.id}`}
      className="group flex items-center gap-4 bg-white border-2 border-[var(--ink)] px-4 py-4 hover:-translate-y-0.5 hover:shadow-[4px_4px_0_var(--ink)] transition-all"
    >
      <div className="font-display text-3xl w-12 text-center shrink-0 opacity-80">
        {String(rank).padStart(2, "0")}
      </div>

      <div className="text-2xl shrink-0">{CATEGORY_EMOJI[biz.category] ?? "🏪"}</div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-display text-lg">{biz.name}</span>
          <span className="font-mono text-xs bg-[var(--paper-dim)] border border-[var(--ink)] px-1.5 py-0.5">
            ${biz.symbol}
          </span>
          {hot && (
            <span className="font-mono text-xs bg-[var(--signal)] text-white px-1.5 py-0.5 rotate-[-1deg]">
              🔥 HOT
            </span>
          )}
        </div>
        <div className="font-mono text-xs opacity-60 mt-0.5 flex items-center">
          {biz.city}, {biz.state} · {biz.streakDays}-day{" "}
          <InfoTip label="Consecutive days this business has reported revenue with no gaps — a longer streak means more consistent, verifiable data to base a decision on.">
            streak
          </InfoTip>{" "}
          · {biz.investorCount} holders
        </div>
      </div>

      <div className="text-right shrink-0 font-mono">
        <div className={biz.momentumPct >= 0 ? "text-[var(--cash)]" : "text-[var(--signal)]"}>
          {biz.momentumPct >= 0 ? "▲" : "▼"} {Math.abs(biz.momentumPct)}%
        </div>
        <div className="text-xs opacity-60">${biz.last7DayRevenue.toLocaleString()} / 7d</div>
      </div>
    </Link>
  );
}
