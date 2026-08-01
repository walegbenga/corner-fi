import { NavLink } from "react-router-dom";

const linkClass = ({ isActive }) =>
  `font-mono text-sm uppercase tracking-wide px-3 py-1.5 border-2 ${
    isActive ? "bg-[var(--ink)] text-[var(--paper)] border-[var(--ink)]" : "border-transparent hover:border-[var(--ink)]"
  }`;

export default function Nav() {
  return (
    <header className="border-b-2 border-[var(--ink)] bg-[var(--paper)]">
      <div className="max-w-6xl mx-auto flex items-center justify-between px-5 py-4">
        <NavLink to="/" className="flex items-center gap-2">
          <img src="/brand/cornerfi-logo-light-mode.png" alt="CornerFi" className="h-7 w-auto" />
          <span className="font-mono text-[10px] bg-[var(--signal)] text-white px-1.5 py-0.5 rotate-[-2deg]">
            BUILT ON BASE / B20
          </span>
        </NavLink>
        <nav className="flex gap-1">
          <NavLink to="/" className={linkClass} end>Leaderboard</NavLink>
          <NavLink to="/portfolio" className={linkClass}>Portfolio</NavLink>
          <NavLink to="/market" className={linkClass}>Market</NavLink>
          <NavLink to="/apply" className={linkClass}>List a Corner</NavLink>
          <NavLink to="/admin" className={linkClass}>Admin</NavLink>
        </nav>
      </div>
    </header>
  );
}
