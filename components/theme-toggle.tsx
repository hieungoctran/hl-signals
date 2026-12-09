"use client";

/** Light / night switch. The theme lives in a "dark" class on <html> (set before paint by
 * app/layout.tsx) and in localStorage; the icons swap with CSS, so nothing here needs state. */
export function ThemeToggle({ className = "" }: { className?: string }) {
  const toggle = () => {
    const dark = document.documentElement.classList.toggle("dark");
    try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch { /* private mode */ }
  };
  return (
    <button
      type="button"
      onClick={toggle}
      title="Light / night mode"
      aria-label="Switch between light and night mode"
      className={`flex size-9 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-muted transition hover:text-fg ${className}`}
    >
      {/* moon: shown in light mode */}
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="dark:hidden" aria-hidden="true">
        <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
      </svg>
      {/* sun: shown in night mode */}
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="hidden dark:block" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    </button>
  );
}
