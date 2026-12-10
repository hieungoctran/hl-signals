"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMe } from "@/components/account";

const LINKS = [
  { href: "/app/signals", label: "Signals", match: (p: string) => p.startsWith("/app/signals") },
  { href: "/app", label: "Crypto", match: (p: string) => p === "/app" || (p.startsWith("/app/coin/") && !p.includes("xyz")) },
  { href: "/app/stocks", label: "US Stocks", match: (p: string) => p.startsWith("/app/stocks") || p.includes("xyz") },
  { href: "/app/alerts", label: "Alerts", match: (p: string) => p.startsWith("/app/alerts") },
];

/** Pill-style section switcher for the app header. */
const ADMIN_LINKS = [
  { href: "/app/traders", label: "Top traders", match: (p: string) => p.startsWith("/app/trader") },
  { href: "/app/report", label: "Report", match: (p: string) => p.startsWith("/app/report") },
];

export function AppNav() {
  const path = usePathname();
  const { me } = useMe();
  const links = me?.isAdmin ? [...LINKS, ...ADMIN_LINKS] : LINKS;
  return (
    <nav className="flex w-max max-w-full items-center gap-1 overflow-x-auto rounded-full border border-line bg-surface-2 p-1 [scrollbar-width:none]">
      {links.map((l) => {
        const active = l.match(path);
        return (
          <Link key={l.href} href={l.href}
            className={`shrink-0 whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
              active ? "bg-surface text-fg shadow-sm" : "text-muted hover:text-fg"}`}>
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
