"use client";
import Link from "next/link";
import { useMe } from "@/components/account";

export type Gate = { tier: "anon" | "trial" | "free" | "premium"; full: boolean; locked: Record<string, number>; admin?: boolean };

function Lock({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

/** The button that leads to upgrading: sign up first if signed out. */
export function UpgradeButton({ className = "", label = "Unlock Premium" }: { className?: string; label?: string }) {
  const { me } = useMe();
  return (
    <Link href={me ? "/pricing" : "/login#signup"} className={`btn btn-brand btn-sm inline-flex items-center gap-1.5 ${className}`}>
      <Lock className="size-3.5" />{me ? label : "Sign up free"}
    </Link>
  );
}

/** A locked block: blurred placeholder rows under a short pitch and the upgrade button. */
export function PremiumLock({ title, body, rows = 3, className = "" }: { title: string; body?: React.ReactNode; rows?: number; className?: string }) {
  return (
    <div className={`relative overflow-hidden rounded-2xl border border-line bg-surface ${className}`}>
      <div aria-hidden className="pointer-events-none select-none space-y-3 p-5 blur-[3px]">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-3">
            <div className="size-6 rounded-full bg-surface-2" />
            <div className="h-3 rounded bg-surface-2" style={{ width: `${30 + ((i * 37) % 40)}%` }} />
            <div className="ml-auto h-3 w-16 rounded bg-long/30" />
          </div>
        ))}
      </div>
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface/70 px-6 text-center">
        <span className="flex items-center gap-1.5 text-sm font-bold"><Lock />{title}</span>
        {body && <p className="max-w-md text-xs text-muted">{body}</p>}
        <UpgradeButton className="mt-1" />
      </div>
    </div>
  );
}

/** One-line note above something trimmed for Free. */
export function FreeNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-brand-soft/40 px-4 py-2.5 text-xs">
      <span className="flex items-center gap-1.5 text-muted"><Lock className="size-3.5" />{children}</span>
      <UpgradeButton />
    </div>
  );
}
