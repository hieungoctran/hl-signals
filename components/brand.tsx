import Link from "next/link";

/** Wordmark: a small rising-bars mark + "HL Signals". */
export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="flex items-center gap-2 font-bold tracking-tight text-[17px]">
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden>
        <rect width="26" height="26" rx="8" fill="var(--ink)" />
        <rect x="6" y="13" width="3" height="7" rx="1.5" fill="#fff" opacity="0.55" />
        <rect x="11.5" y="9" width="3" height="11" rx="1.5" fill="#fff" opacity="0.8" />
        <rect x="17" y="5" width="3" height="15" rx="1.5" fill="var(--brand)" />
      </svg>
      <span>HL<span className="text-brand">Signals</span></span>
    </Link>
  );
}
