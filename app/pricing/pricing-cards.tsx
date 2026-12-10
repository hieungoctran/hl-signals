"use client";
import Link from "next/link";
import { useState } from "react";
import { useMe } from "@/components/account";
import type { Row } from "./page";

export function PricingCards({ canPay, monthly, firstMonth, yearly, saving, rows, telegram }: {
  canPay: boolean; monthly: number; firstMonth: number; yearly: number; saving: number; rows: Row[]; telegram: string;
}) {
  const [period, setPeriod] = useState<"month" | "year">("year");
  const { me } = useMe();
  const premium = me?.tier === "premium";
  // The $9 first month is for accounts that never paid (the server decides; this only keeps the card honest).
  const intro = !me?.paidBefore;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const checkout = async () => {
    setBusy(true); setErr("");
    const r = await fetch("/api/billing/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ period }) });
    const j = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
    if (j.url) { window.location.href = j.url; return; }
    setErr(j.error ?? "Something went wrong. Try again.");
    setBusy(false);
  };
  const price = period === "year" ? yearly : monthly;

  return (
    <div className="space-y-5">
      <div className="flex justify-center">
        <div className="flex items-center gap-1 rounded-full border border-line bg-surface p-1 text-sm">
          {(["month", "year"] as const).map((p) => (
            <button key={p} onClick={() => setPeriod(p)}
              className={`rounded-full px-4 py-1.5 font-medium ${period === p ? "bg-ink text-ink-fg" : "text-muted hover:text-fg"}`}>
              {p === "month" ? "Monthly" : <>Yearly <span className="text-brand">−{saving}%</span></>}
            </button>
          ))}
        </div>
      </div>

      <div className="mx-auto grid max-w-3xl gap-5 md:grid-cols-2">
        <div className="card flex flex-col p-6">
          <h2 className="text-lg font-bold">Free</h2>
          <p className="mt-1 text-sm text-muted">See how top traders lean.</p>
          <p className="mt-5 text-4xl font-extrabold">$0</p>
          <ul className="mt-5 flex-1 space-y-2 text-sm text-muted">
            {rows.filter((r) => r.free !== "—").map((r) => <li key={r.label}>✓ {r.label}: {r.free}</li>)}
          </ul>
          {!me && <Link href="/login#signup" className="btn btn-ghost mt-6">Sign up free</Link>}
        </div>

        <div className="card flex flex-col border-2 border-brand p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold">Premium</h2>
            {period === "year"
              ? <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand">2 months free</span>
              : intro && <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand">−{Math.round((1 - firstMonth / monthly) * 100)}% first month</span>}
          </div>
          <p className="mt-1 text-sm text-muted">Everything, real-time, with Alerts.</p>
          {period === "month" && intro ? <>
            <p className="mt-5 text-4xl font-extrabold">
              ${firstMonth}<span className="text-base font-medium text-muted"> first month</span>
            </p>
            <p className="text-xs text-muted"><s>${monthly}</s> · then ${monthly}/month, cancel anytime</p>
          </> : (
            <p className="mt-5 text-4xl font-extrabold">
              ${price}<span className="text-base font-medium text-muted">/{period}</span>
            </p>
          )}
          {period === "year" && <p className="text-xs text-muted">${(yearly / 12).toFixed(2)}/month, billed yearly</p>}
          <ul className="mt-5 flex-1 space-y-2 text-sm">
            {rows.filter((r) => r.premium !== r.free).map((r) => <li key={r.label}>✓ {r.label}{r.premium === "✓" ? "" : `: ${r.premium}`}</li>)}
          </ul>
          {premium ? (
            <span className="btn btn-ghost mt-6 cursor-default">You&apos;re on Premium</span>
          ) : canPay ? (
            <>
              {me
                ? <button onClick={checkout} disabled={busy} className="btn btn-brand mt-6">{busy ? "Opening checkout…" : "Upgrade to Premium"}</button>
                : <Link href="/login#signup" className="btn btn-brand mt-6">Sign up to upgrade</Link>}
              {err && <p className="mt-2 text-center text-xs text-short">{err}</p>}
              <p className="mt-2 text-center text-xs text-muted">Card, Apple Pay, Google Pay, PayPal or crypto · secure checkout by Whop · cancel anytime</p>
            </>
          ) : (
            <>
              <button disabled className="btn btn-brand mt-6 cursor-not-allowed opacity-60">Card payments open soon</button>
              <a href={telegram} target="_blank" rel="noopener noreferrer" className="mt-2 text-center text-xs text-muted hover:text-fg">
                Want it now? Message us on Telegram for early access →
              </a>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
