"use client";
import { useEffect, useState } from "react";
import { Notice, Td, Th } from "@/components/ui";
import { AdminStats } from "./stats";

type U = {
  id: number; username: string; email: string; created_at: number; trial_ends_at: number; premium_until: number | null;
  subscription_status: string | null; whop_membership_id: string | null; billing_period: string | null; tier: "trial" | "free" | "premium"; admin: boolean;
};

const date = (t: number | null) => (t ? new Date(t).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" }) : "—");
const TIER: Record<U["tier"], string> = { premium: "bg-violet-bg text-violet-fg", trial: "bg-brand-soft text-brand", free: "bg-surface-2 text-muted" };

/** Accounts and manual Premium: until Stripe is wired up, this is how someone gets Premium. */
export function AdminUsers() {
  const [users, setUsers] = useState<U[] | null>(null);
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState("");

  const load = () => fetch("/api/admin/users", { cache: "no-store" }).then((r) => r.json()).then((j) => setUsers(j.users ?? []));
  useEffect(() => { load(); }, []);

  const grant = async (username: string, days: number) => {
    if (days <= 0 && !confirm(`Remove Premium from ${username}?`)) return;
    const r = await fetch("/api/admin/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, days }) });
    const j = await r.json();
    setMsg(r.ok ? (days > 0 ? `${username}: Premium until ${date(j.premium_until)}` : `${username}: Premium removed`) : `Error: ${j.error}`);
    load();
  };

  const capTrials = async () => {
    if (!confirm("Shorten every trial longer than 7 days to 7 days from that account's signup? Accounts already past day 7 drop to Free right away. This can't be undone.")) return;
    const r = await fetch("/api/admin/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cap_trials" }) });
    const j = await r.json();
    setMsg(r.ok ? `Trial set to 7 days for ${j.changed} account${j.changed === 1 ? "" : "s"}` : `Error: ${j.error}`);
    load();
  };

  if (!users) return <Notice>Loading…</Notice>;
  const longTrials = users.filter((u) => u.trial_ends_at - u.created_at > 7 * 86_400_000 + 60_000).length;
  const shown = users.filter((u) => (u.username + u.email).toLowerCase().includes(q.toLowerCase()));
  const count = (t: U["tier"]) => users.filter((u) => u.tier === t).length;

  return (
    <div className="space-y-8">
      <h1 className="text-3xl font-extrabold tracking-tight">Admin</h1>
      <AdminStats />
      <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold tracking-tight">Users</h2>
          <p className="text-sm text-muted">{users.length} accounts · {count("premium")} Premium · {count("trial")} on trial · {count("free")} Free</p>
        </div>
        <div className="flex items-center gap-2">
          {longTrials > 0 && (
            <button onClick={capTrials} className="btn btn-ghost btn-sm">Set 7-day trial for {longTrials} older account{longTrials === 1 ? "" : "s"}</button>
          )}
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search username or email" className="input w-64" />
        </div>
      </div>
      {msg && <p className="rounded-lg bg-brand-soft px-4 py-2 text-sm text-brand">{msg}</p>}
      <section className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line">
            <Th left>User</Th><Th left>Tier</Th><Th>Joined</Th><Th>Trial ends</Th><Th>Premium until</Th><Th>Paid</Th><Th>Give Premium</Th>
          </tr></thead>
          <tbody>
            {shown.map((u) => (
              <tr key={u.id} className="border-t border-line">
                <Td><div className="text-left"><div className="font-semibold">{u.username}</div><div className="text-xs text-muted">{u.email}</div></div></Td>
                <Td><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TIER[u.tier]}`}>{u.admin ? "admin" : u.tier}</span></Td>
                <Td>{date(u.created_at)}</Td>
                <Td>{date(u.trial_ends_at)}</Td>
                <Td>{date(u.premium_until)}</Td>
                <Td>{u.whop_membership_id ? `Whop · ${u.billing_period === "year" ? "yearly" : "monthly"}${u.subscription_status && u.subscription_status !== "active" ? ` · ${u.subscription_status}` : ""}` : "—"}</Td>
                <Td>
                  <span className="flex justify-end gap-1.5">
                    <button onClick={() => grant(u.username, 30)} className="btn btn-ghost btn-sm">+30 days</button>
                    <button onClick={() => grant(u.username, 365)} className="btn btn-ghost btn-sm">+1 year</button>
                    {u.premium_until && <button onClick={() => grant(u.username, 0)} className="btn btn-ghost btn-sm text-short">Remove</button>}
                  </span>
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      </div>
    </div>
  );
}
