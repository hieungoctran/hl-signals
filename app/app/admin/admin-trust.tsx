"use client";
import { useEffect, useState } from "react";
import { Td, Th } from "@/components/ui";

type W = { address: string; note: string | null; by_user: string; at: number };
const date = (t: number) => new Date(t).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });

async function post(address: string, on: boolean, note?: string): Promise<{ ok: boolean; wallets?: W[]; error?: string }> {
  const r = await fetch("/api/admin/trust", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address, on, note }) });
  return { ok: r.ok, ...(await r.json()) };
}

/** Admin page: wallets marked "Admin trust" (every new position they open becomes an entry signal), add and remove. */
export function AdminTrust() {
  const [wallets, setWallets] = useState<W[] | null>(null);
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => { fetch("/api/admin/trust", { cache: "no-store" }).then((r) => r.json()).then((j) => setWallets(j.wallets ?? [])); }, []);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const j = await post(address, true, note);
    if (j.ok) { setWallets(j.wallets ?? []); setAddress(""); setNote(""); setMsg("Marked. Its next new position becomes an entry signal."); }
    else setMsg(`Error: ${j.error}`);
  };
  const remove = async (w: W) => {
    if (!confirm(`Stop trusting ${w.address}? Trades already open keep running to their exits.`)) return;
    const j = await post(w.address, false);
    if (j.ok) setWallets(j.wallets ?? []); else setMsg(`Error: ${j.error}`);
  };

  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-lg font-bold tracking-tight">Admin trust wallets</h2>
        <p className="text-sm text-muted">Every new position one of these wallets opens (or flips) is entered on the Alerts board right away, crypto or stocks, long or short. The trade closes when the wallet closes or flips, or at its stop.</p>
      </div>
      <form onSubmit={add} className="flex flex-wrap gap-2">
        <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x… wallet address" required
          className="num min-w-[22rem] flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm" />
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)"
          className="min-w-[12rem] rounded-lg border border-line bg-surface px-3 py-2 text-sm" />
        <button className="btn btn-sm">Mark as trusted</button>
      </form>
      {msg && <p className="text-sm text-muted">{msg}</p>}
      {!wallets ? <p className="text-sm text-muted">Loading…</p> : wallets.length === 0 ? <p className="text-sm text-muted">No wallets marked yet.</p> : (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-sm">
            <thead><tr><Th left>Wallet</Th><Th left>Note</Th><Th left>Marked by</Th><Th>Since</Th><Th>{""}</Th></tr></thead>
            <tbody>
              {wallets.map((w) => (
                <tr key={w.address} className="border-t border-line">
                  <td className="num px-3 py-2.5"><a href={`/app/trader/${w.address}`} className="hover:text-brand">{w.address}</a></td>
                  <td className="px-3 py-2.5 text-muted">{w.note ?? "—"}</td>
                  <td className="px-3 py-2.5 text-muted">{w.by_user}</td>
                  <Td muted>{date(w.at)}</Td>
                  <Td><button onClick={() => remove(w)} className="btn btn-ghost btn-sm">Remove</button></Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Trader page: mark or unmark this wallet. */
export function TrustToggle({ address }: { address: string }) {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    fetch("/api/admin/trust", { cache: "no-store" }).then((r) => r.json())
      .then((j) => setOn(((j.wallets ?? []) as W[]).some((w) => w.address === address.toLowerCase())));
  }, [address]);
  if (on === null) return null;
  const flip = async () => {
    const note = on ? undefined : prompt("Note for this wallet (optional)") ?? undefined;
    if (on && !confirm("Stop trusting this wallet? Trades already open keep running to their exits.")) return;
    const j = await post(address, !on, note);
    if (j.ok) setOn(!on);
  };
  return (
    <button onClick={flip} title="Admin trust: every new position this wallet opens becomes an entry signal"
      className={`btn btn-sm ${on ? "" : "btn-ghost"}`}>{on ? "🛡 Admin trust · on" : "🛡 Mark as Admin trust"}</button>
  );
}
