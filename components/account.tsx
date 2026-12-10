"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Me = { username: string; email: string; trialEndsAt: number; premiumUntil?: number | null; isAdmin?: boolean;
  tier?: "trial" | "free" | "premium" } | null;

// One request per page load, shared by every button that needs to know.
let mePromise: Promise<Me> | null = null;
const loadMe = () => (mePromise ??= fetch("/api/auth/me", { cache: "no-store" })
  .then((r) => r.json()).then((j: { user: Me }) => j.user).catch(() => null));

export function useMe() {
  const [me, setMe] = useState<Me | undefined>(undefined); // undefined = still loading
  const [now, setNow] = useState(0);
  useEffect(() => {
    let alive = true;
    loadMe().then((u) => { if (alive) { setMe(u); setNow(Date.now()); } });
    return () => { alive = false; };
  }, []);
  return { me, now };
}

/**
 * A way into the app: goes straight there when signed in, otherwise to sign-up with a "Sign up" label.
 * Signed-out visitors can't open the app, so the button says what will actually happen.
 */
export function AppLink({ href, children, signedOut = "Sign up free", signedOutHref = "/login#signup", className = "" }: {
  href: string; children: React.ReactNode; signedOut?: React.ReactNode; signedOutHref?: string; className?: string;
}) {
  const { me } = useMe();
  if (me) return <Link href={href} className={className}>{children}</Link>;
  return <Link href={signedOutHref} className={className}>{signedOut}</Link>;
}

/** Landing header: Sign in / Create account, or a link back into the app when signed in. */
export function LandingAccount() {
  const { me } = useMe();
  if (me) return <Link href="/app/signals" className="btn btn-ink btn-sm">Open dashboard</Link>;
  return (
    <>
      <Link href="/login" className="btn btn-ghost btn-sm">Sign in</Link>
      <Link href="/login#signup" className="btn btn-ink btn-sm">Sign up</Link>
    </>
  );
}

/** App header: trial days left + account menu, or Sign in. */
export function AccountMenu() {
  const { me, now } = useMe();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  if (me === undefined) return <div className="h-9 w-24" />;
  if (!me) {
    return (
      <div className="flex items-center gap-2">
        <Link href="/login" className="btn btn-ghost btn-sm">Sign in</Link>
        <Link href="/login#signup" className="btn btn-brand btn-sm">Sign up</Link>
      </div>
    );
  }
  const daysLeft = now ? Math.max(0, Math.ceil((me.trialEndsAt - now) / 86_400_000)) : null;
  const signOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    mePromise = null;
    router.push("/");
    router.refresh();
  };
  return (
    <div ref={ref} className="relative flex items-center gap-3">
      <TierBadge tier={me.tier} daysLeft={daysLeft} />
      <button onClick={() => setOpen(!open)} aria-expanded={open}
        className="flex size-9 items-center justify-center rounded-full bg-ink text-sm font-bold uppercase text-ink-fg">
        {me.username.slice(0, 1)}
      </button>
      {open && (
        <div className="absolute right-0 top-11 w-56 rounded-xl border border-line bg-surface p-1.5 shadow-lg">
          <div className="px-3 py-2">
            <div className="font-semibold">{me.username}</div>
            <div className="truncate text-xs text-muted">{me.email}</div>
          </div>
          <div className="my-1 border-t border-line" />
          <Link href="/pricing" className="block rounded-lg px-3 py-2 text-sm hover:bg-surface-2">
            {me.tier === "premium" ? "Premium" : "Plans & pricing"}
            {me.tier === "premium" && me.premiumUntil && <span className="block text-xs text-muted">until {new Date(me.premiumUntil).toLocaleDateString()}</span>}
          </Link>
          {me.isAdmin && <Link href="/app/admin" className="block rounded-lg px-3 py-2 text-sm hover:bg-surface-2">Admin · users</Link>}
          <button onClick={signOut} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-2">Sign out</button>
        </div>
      )}
    </div>
  );
}

/** Header badge: trial days left, Free with an upgrade link, or Premium. */
function TierBadge({ tier, daysLeft }: { tier?: string; daysLeft: number | null }) {
  const cls = "hidden rounded-full px-3 py-1 text-xs font-semibold sm:inline";
  if (tier === "premium") return <span className={`${cls} bg-violet-bg text-violet-fg`}>★ Premium</span>;
  if (tier === "free") return <Link href="/pricing" className={`${cls} bg-surface-2 text-muted hover:text-fg`}>Free · <span className="text-brand">Upgrade</span></Link>;
  if (daysLeft === null) return null;
  return (
    <Link href="/pricing" className={`${cls} bg-brand-soft text-brand`}>
      Free trial · {daysLeft} day{daysLeft === 1 ? "" : "s"} left
    </Link>
  );
}
