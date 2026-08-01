export default function Ticker({ items }) {
  if (!items?.length) return null;
  const doubled = [...items, ...items];

  return (
    <div className="w-full overflow-hidden bg-[var(--ink)] text-[var(--paper)] border-y-2 border-[var(--ink)] py-2">
      <div className="flex whitespace-nowrap animate-ticker w-max">
        {doubled.map((item, i) => (
          <span key={i} className="font-mono text-sm px-6 flex items-center gap-2 shrink-0">
            <span className="text-[var(--mustard)]">${item.symbol}</span>
            <span className={item.momentumPct >= 0 ? "text-[#5FD98A]" : "text-[#FF7A66]"}>
              {item.momentumPct >= 0 ? "▲" : "▼"} {Math.abs(item.momentumPct)}%
            </span>
            <span className="opacity-60">·</span>
            <span className="opacity-80">{item.streakDays}d streak</span>
            <span className="opacity-40">|</span>
          </span>
        ))}
      </div>
    </div>
  );
}
