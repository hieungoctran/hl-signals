"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Me = { username: string; email: string; trialEndsAt: number; premiumUntil?: number | null; isAdmin?: boolean;
  tier?: "trial" | "free" | "premium"; viewAs?: "premium" | "trial" | "free" | null; paidBefore?: boolean;
  billing?: { period: "month" | "year" | null; status: string | null; manageUrl: string } | null } | null;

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
            {me.tier === "premium" && me.premiumUntil && <span className="block text-xs text-muted">
              {me.billing?.status === "active" ? "renews" : "until"} {new Date(me.premiumUntil).toLocaleDateString()}
            </span>}
          </Link>
          {me.billing && (
            <a href={me.billing.manageUrl} target="_blank" rel="noopener noreferrer" className="block rounded-lg px-3 py-2 text-sm hover:bg-surface-2">
              Manage subscription ↗
            </a>
          )}
          {me.isAdmin && <Link href="/app/admin" className="block rounded-lg px-3 py-2 text-sm hover:bg-surface-2">Admin · users</Link>}
          {me.isAdmin && (
            <div className="px-3 py-2">
              <div className="text-xs text-muted">View as</div>
              <div className="mt-1.5 grid grid-cols-4 gap-1 rounded-lg bg-surface-2 p-0.5">
                {VIEW_AS.map(([id, label]) => {
                  const on = (me.viewAs ?? "admin") === id;
                  return (
                    <button key={id} type="button" onClick={() => switchView(id)} disabled={on}
                      className={`rounded-md py-1 text-[11px] font-semibold ${on ? "bg-surface text-fg shadow-sm" : "text-muted hover:text-fg"}`}>
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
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

// ---------------------------------------------------------------- after checkout

/**
 * Whop sends the buyer back with ?upgraded=1. The webhook usually lands within seconds: wait for Premium to show
 * on the account, say so, and reload so every page drops its Free limits.
 */
export function UpgradedNotice() {
  const [state, setState] = useState<"idle" | "waiting" | "done" | "slow">("idle");
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("upgraded")) return;
    let alive = true, tries = 0;
    const tick = async () => {
      if (!alive) return;
      const j = await fetch("/api/auth/me", { cache: "no-store" }).then((r) => r.json()).catch(() => null) as { user: Me } | null;
      if (!alive) return;
      if (j?.user?.tier === "premium") {
        setState("done");
        const url = new URL(window.location.href);
        url.searchParams.delete("upgraded");
        window.history.replaceState(null, "", url);
        setTimeout(() => window.location.reload(), 2500);
      } else if (++tries >= 20) setState("slow");
      else setTimeout(tick, 3000);
    };
    setTimeout(() => { setState("waiting"); tick(); }, 0);
    return () => { alive = false; };
  }, []);
  if (state === "idle") return null;
  const text = {
    waiting: "Payment received — switching your account to Premium…",
    done: "Welcome to Premium 🎉 Everything is unlocked.",
    slow: "Your payment is still being confirmed. Premium turns on by itself within a few minutes — refresh later.",
  }[state];
  return (
    <div className={`border-b border-line px-4 py-2 text-center text-sm font-medium ${state === "done" ? "bg-brand-soft text-brand" : "bg-surface-2 text-muted"}`}>
      {text}
    </div>
  );
}

// ---------------------------------------------------------------- admin "View as"

const VIEW_AS = [["admin", "Admin"], ["premium", "Premium"], ["trial", "Trial"], ["free", "Free"]] as const;

/** Switch the admin's view, then reload so every page and API answers as that tier. */
async function switchView(as: string) {
  await fetch("/api/admin/view-as", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ as }) });
  location.reload();
}

/** A strip at the top while an admin is viewing the site as another tier. */
export function ViewAsBanner() {
  const { me } = useMe();
  if (!me?.isAdmin || !me.viewAs) return null;
  const name = { premium: "Premium", trial: "Trial", free: "Free" }[me.viewAs];
  return (
    <div className="bg-violet-bg text-violet-fg">
      <div className="mx-auto flex max-w-7xl items-center justify-center gap-3 px-4 py-1.5 text-xs font-semibold">
        <span>Viewing as {name}: the site treats your admin account like a {name} user.</span>
        <button type="button" onClick={() => switchView("admin")} className="rounded-full bg-violet-fg px-2.5 py-0.5 text-violet-bg hover:opacity-90">
          Back to admin
        </button>
      </div>
    </div>
  );
}
