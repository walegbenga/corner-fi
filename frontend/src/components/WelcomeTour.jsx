import { useEffect, useState } from "react";

const STORAGE_KEY = "cornerfi_seen_welcome_tour";

const SLIDES = [
  {
    title: "You're looking at real businesses.",
    body: "Every corner on this leaderboard is a real coffee shop, food truck, gym, bar, or barbershop — not a token that exists for its own sake. The ranking is based on their actual reported sales.",
  },
  {
    title: "Click one to see the numbers.",
    body: "Daily revenue, who else has invested, and whether that revenue was independently verified by the platform's oracle signers — not just claimed. If something looks unverified, the page tells you so directly.",
  },
  {
    title: "Invest what you want, claim any time.",
    body: "$10 minimum. Your money buys a share of that business's future revenue. No lockup — claim your share whenever there's something to claim.",
  },
];

/**
 * Shown once per browser (localStorage-gated), not once per session — the
 * point is to orient a genuinely new visitor, not to nag a returning one.
 * Skippable at any point; skipping and finishing both set the same flag,
 * since "I got it, thanks" and "I don't need this" should both mean "don't
 * show me this again."
 */
export default function WelcomeTour() {
  const [visible, setVisible] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    try {
      if (!localStorage.getItem(STORAGE_KEY)) {
        setVisible(true);
      }
    } catch {
      // localStorage unavailable (private browsing, etc.) — just skip the
      // tour rather than crash; it's a nicety, not a requirement.
    }
  }, []);

  function dismiss() {
    try {
      localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      // fine to no-op — worst case the tour shows again next visit
    }
    setVisible(false);
  }

  if (!visible) return null;

  const isLast = step === SLIDES.length - 1;
  const slide = SLIDES[step];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink)]/60 px-4">
      <div className="bg-[var(--paper)] border-2 border-[var(--ink)] max-w-md w-full p-6 shadow-[6px_6px_0_var(--ink)]">
        <div className="flex gap-1.5 mb-4">
          {SLIDES.map((_, i) => (
            <div
              key={i}
              className={`h-1 flex-1 ${i <= step ? "bg-[var(--signal)]" : "bg-[var(--ink)]/15"}`}
            />
          ))}
        </div>

        <h2 className="font-display text-2xl leading-tight mb-3">{slide.title}</h2>
        <p className="font-mono text-sm opacity-75 leading-relaxed mb-6">{slide.body}</p>

        <div className="flex items-center justify-between">
          <button onClick={dismiss} className="font-mono text-xs uppercase opacity-50 hover:opacity-100">
            Skip
          </button>
          <button
            onClick={() => (isLast ? dismiss() : setStep((s) => s + 1))}
            className="font-mono text-xs uppercase bg-[var(--ink)] text-[var(--paper)] px-4 py-2 hover:bg-[var(--signal)]"
          >
            {isLast ? "Let's go" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
