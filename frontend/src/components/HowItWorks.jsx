const STEPS = [
  {
    num: "01",
    title: "Pick a corner",
    body: "Browse real businesses — coffee shops, food trucks, gyms, bars — ranked by how they're actually doing.",
  },
  {
    num: "02",
    title: "Buy in, $10 minimum",
    body: "Your stablecoin buys shares in that business's revenue. You get a token, they get funding.",
  },
  {
    num: "03",
    title: "Get paid as they earn",
    body: "Daily sales post on-chain. Your share of it is yours to claim, any time — no lockup.",
  },
];

export default function HowItWorks() {
  return (
    <section className="max-w-6xl mx-auto px-5 py-10 border-y-2 border-[var(--ink)] bg-white">
      <h2 className="font-display text-2xl mb-1">How it works</h2>
      <p className="font-mono text-sm opacity-60 mb-6">Three steps. No jargon required.</p>
      <div className="grid md:grid-cols-3 gap-5">
        {STEPS.map((s) => (
          <div key={s.num}>
            <div className="font-display text-3xl text-[var(--signal)] mb-1">{s.num}</div>
            <div className="font-display text-lg mb-1">{s.title}</div>
            <p className="font-mono text-sm opacity-70 leading-relaxed">{s.body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
