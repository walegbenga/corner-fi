import { useState } from "react";

/**
 * Small inline "what does this mean" affordance. Deliberately not a
 * separate glossary page or a wall of definitions up front — the reviewer's
 * point was that users shouldn't have to go figure things out elsewhere,
 * so the explanation sits right next to the term that needs it, visible on
 * hover (desktop) or tap (mobile, via onClick toggling the same state).
 */
export default function InfoTip({ label, children }) {
  const [open, setOpen] = useState(false);

  return (
    <span className="relative inline-flex items-center">
      {children}
      <button
        type="button"
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onClick={(e) => {
          // Tooltip is sometimes nested inside a clickable card (e.g. the
          // leaderboard's whole row is a <Link>) — without stopping
          // propagation, tapping the "i" icon would also trigger navigation,
          // which is exactly the kind of confusing interaction this
          // component exists to prevent, not cause.
          e.preventDefault();
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        aria-label={`What does "${children}" mean?`}
        className="ml-1 font-mono text-[10px] w-3.5 h-3.5 inline-flex items-center justify-center rounded-full border border-current opacity-50 hover:opacity-100 shrink-0"
      >
        i
      </button>
      {open && (
        <span className="absolute z-10 left-0 top-full mt-1 w-56 bg-[var(--ink)] text-[var(--paper)] text-[11px] font-mono normal-case leading-snug px-2.5 py-2 shadow-lg">
          {label}
        </span>
      )}
    </span>
  );
}
