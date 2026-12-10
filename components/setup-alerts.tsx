"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useMe } from "@/components/account";
import { price } from "@/lib/format";
import { ticker } from "@/lib/markets";
import type { SetupRow } from "@/lib/queries";

const SEEN_KEY = "alerts_seen";
const POLL_MS = 30_000;

const supported = () => typeof window !== "undefined" && "Notification" in window;
const noop = () => () => {};

/** "Turn on notifications" for the admin alerts. */
export function NotifyButton() {
  const [, bump] = useState(0);
  const perm = useSyncExternalStore(noop, () => (supported() ? Notification.permission : "unsupported"), () => "default");
  if (perm === "unsupported") return null;
  if (perm === "granted") {
    return <span className="rounded-full bg-brand-soft px-3 py-1.5 text-xs font-semibold text-brand">🔔 Notifications on</span>;
  }
  if (perm === "denied") {
    return <span className="text-xs text-muted">Notifications are blocked in this browser&apos;s site settings.</span>;
  }
  return (
    <button type="button" className="btn btn-brand btn-sm"
      onClick={() => Notification.requestPermission().then(() => bump((n) => n + 1))}>
      🔔 Turn on notifications
    </button>
  );
}

/**
 * Pops a browser notification when a new defended-dip entry triggers. Runs on every app page,
 * for Premium and trial accounts that allowed notifications; the first check only records what is already open.
 */
export function SetupAlertsWatcher() {
  const { me } = useMe();
  const router = useRouter();
  const admin = me?.tier === "trial" || me?.tier === "premium";
  useEffect(() => {
    if (!admin || !supported()) return;
    let alive = true;
    const check = async () => {
      if (Notification.permission !== "granted") return;
      try {
        const res = await fetch("/api/setups", { cache: "no-store" });
        if (!res.ok || !alive) return;
        const { open } = (await res.json()) as { open: SetupRow[] };
        const stored = localStorage.getItem(SEEN_KEY);
        const seen = new Set<string>(stored ? JSON.parse(stored) : []);
        const keyOf = (r: SetupRow) => `${r.coin}|${r.side}|${Math.floor((r.entry_at ?? 0) / 60_000)}`;
        const fresh = new Map<string, SetupRow>();
        for (const r of open) if (!seen.has(keyOf(r))) fresh.set(keyOf(r), r);
        if (stored) {
          for (const r of fresh.values()) {
            const n = new Notification(`${ticker(r.coin)} ${r.side > 0 ? "LONG" : "SHORT"} @ ${price(r.entry)}`, {
              body: `Stop ${price(r.stop)} · target ${price(r.target)} · R:R ${r.rr?.toFixed(1)}\n` +
                `${r.crowd} top traders, ${Math.round((r.underwater ?? 0) * 100)}% losing, ${r.adders} added / ${r.cutters} cut`,
              tag: keyOf(r),
              icon: "/icon.png",
            });
            n.onclick = () => { window.focus(); router.push("/app/alerts"); };
          }
        }
        for (const k of fresh.keys()) seen.add(k);
        localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-500)));
      } catch { /* try again next time */ }
    };
    check();
    const id = setInterval(check, POLL_MS);
    return () => { alive = false; clearInterval(id); };
  }, [admin, router]);
  return null;
}
