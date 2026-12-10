"use client";
import { useEffect, useState } from "react";
import { Notice, Td, Th } from "@/components/ui";

type U = {
  id: number; username: string; email: string; created_at: number; trial_ends_at: number; premium_until: number | null;
  subscription_status: string | null; tier: "trial" | "free" | "premium"; admin: boolean;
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

  if (!users) return <Notice>Loading…</Notice>;
  const shown = users.filter((u) => (u.username + u.email).toLowerCase().includes(q.toLowerCase()));
  const count = (t: U["tier"]) => users.filter((u) => u.tier === t).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Users</h1>
          <p className="text-sm text-muted">{users.length} accounts · {count("premium")} Premium · {count("trial")} on trial · {count("free")} Free</p>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search username or email" className="input w-64" />
      </div>
      {msg && <p className="rounded-lg bg-brand-soft px-4 py-2 text-sm text-brand">{msg}</p>}
      <section className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line">
            <Th left>User</Th><Th left>Tier</Th><Th>Joined</Th><Th>Trial ends</Th><Th>Premium until</Th><Th>Give Premium</Th>
          </tr></thead>
          <tbody>
            {shown.map((u) => (
              <tr key={u.id} className="border-t border-line">
                <Td><div className="text-left"><div className="font-semibold">{u.username}</div><div className="text-xs text-muted">{u.email}</div></div></Td>
                <Td><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TIER[u.tier]}`}>{u.admin ? "admin" : u.tier}</span></Td>
                <Td>{date(u.created_at)}</Td>
                <Td>{date(u.trial_ends_at)}</Td>
                <Td>{date(u.premium_until)}</Td>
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
  );
}
