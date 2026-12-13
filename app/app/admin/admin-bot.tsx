"use client";
import { useEffect, useState } from "react";
import { Td, Th } from "@/components/ui";

type Trade = {
  setup_id: number; mode: string; coin: string; side: number; rule: string | null; state: string; at: number;
  sz: number | null; entry: number | null; tp: number | null; sl: number | null; closed_at: number | null; exit: number | null; pnl: number | null; reason: string | null;
};
type Status = {
  mode: "off" | "dry" | "live"; at: number; equity?: number; dayStart?: number; paused?: boolean; halted?: boolean; open?: number;
  account?: string | null; agent?: string; error?: string | null;
  cfg?: { sizePct: number; leverage: number; slPct: number; dayLossPct: number; maxOpen: number; maxMarginPct: number };
};

const usd = (x: number) => `${x < 0 ? "-" : ""}$${Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const time = (t: number) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;

/** Admin page: the Hyperliquid bot that mirrors the Alerts trades (worker/bot.ts). Mode and keys are set in Railway. */
export function AdminBot() {
  const [data, setData] = useState<{ status: Status | null; trades: Trade[] } | null>(null);
  const [msg, setMsg] = useState("");
  const load = () => fetch("/api/admin/bot", { cache: "no-store" }).then((r) => r.json()).then(setData);
  useEffect(() => { load(); const t = setInterval(load, 15_000); return () => clearInterval(t); }, []);

  const act = async (action: "bot_pause" | "bot_resume" | "bot_close_all", ask?: string) => {
    if (ask && !confirm(ask)) return;
    const r = await fetch("/api/admin/bot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
    setMsg(r.ok ? "Sent. The worker acts within a few seconds." : `Error: ${(await r.json()).error}`);
    setTimeout(load, 5_000);
  };

  const s = data?.status;
  const day = s?.equity != null && s.dayStart ? s.equity - s.dayStart : null;
  const state = !s ? "No status yet" : s.mode === "off" ? "Off" : s.halted ? "Stopped for today (daily loss limit)" : s.paused ? "Paused" : "Running";
  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-lg font-bold tracking-tight">Hyperliquid bot</h2>
        <p className="text-sm text-muted">
          Mirrors the Alerts trades on a Hyperliquid account through an API wallet (it can place orders, not withdraw).
          Mode and keys are set in Railway: <span className="num">HL_BOT_MODE</span> off / dry / live, <span className="num">HL_BOT_KEY</span>, <span className="num">HL_BOT_ACCOUNT</span>.
        </p>
      </div>
      {!data ? <p className="text-sm text-muted">Loading…</p> : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="Mode" value={s?.mode ?? "off"} sub={state} />
            <Tile label="Equity" value={s?.equity != null && s.mode !== "off" ? usd(s.equity) : "—"} sub={s?.mode === "dry" ? "simulated" : s?.account ? `${s.account.slice(0, 6)}…${s.account.slice(-4)}` : ""} />
            <Tile label="Today" value={day != null ? usd(day) : "—"} sub={s?.cfg ? `stops new entries at -${pct(s.cfg.dayLossPct)}` : ""} />
            <Tile label="Open" value={String(s?.open ?? 0)} sub={s?.cfg ? `max ${s.cfg.maxOpen} · ${pct(s.cfg.sizePct)} margin × ${s.cfg.leverage}x · stop -${pct(s.cfg.slPct)}` : ""} />
          </div>
          {s?.error && <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm text-short">Last error: {s.error}</p>}
          <div className="flex flex-wrap gap-2">
            {s?.paused
              ? <button className="btn btn-sm" onClick={() => act("bot_resume")}>Resume</button>
              : <button className="btn btn-sm" onClick={() => act("bot_pause")}>Pause new entries</button>}
            <button className="btn btn-sm" onClick={() => act("bot_close_all", "Close every bot position at market now and pause the bot?")}>Close all now</button>
            {s?.at && <span className="self-center text-xs text-muted">Updated {time(s.at)}</span>}
          </div>
          {msg && <p className="text-sm text-muted">{msg}</p>}
          {data.trades.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead><tr><Th left>Coin</Th><Th left>Mode</Th><Th left>State</Th><Th>Opened</Th><Th>Size</Th><Th>Entry</Th><Th>Target</Th><Th>Stop</Th><Th>Exit</Th><Th>P&L</Th><Th left>Note</Th></tr></thead>
                <tbody>
                  {data.trades.map((t) => (
                    <tr key={`${t.setup_id}-${t.mode}`} className="border-t border-line">
                      <Td><span className="font-semibold">{t.coin.replace("xyz:", "")}</span> <span className={t.side > 0 ? "text-long" : "text-short"}>{t.side > 0 ? "Long" : "Short"}</span></Td>
                      <Td muted>{t.mode}</Td>
                      <Td>{t.state}</Td>
                      <Td muted>{time(t.at)}</Td>
                      <Td>{t.sz ?? "—"}</Td>
                      <Td>{t.entry ?? "—"}</Td>
                      <Td>{t.tp != null ? +t.tp.toPrecision(6) : "—"}</Td>
                      <Td>{t.sl != null ? +t.sl.toPrecision(6) : "—"}</Td>
                      <Td>{t.exit != null ? +t.exit.toPrecision(6) : "—"}</Td>
                      <Td>{t.pnl != null ? <span className={t.pnl >= 0 ? "text-long" : "text-short"}>{usd(t.pnl)}</span> : "—"}</Td>
                      <Td muted>{t.reason ?? ""}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="num text-lg font-semibold">{value}</div>
      {sub && <div className="text-xs text-muted">{sub}</div>}
    </div>
  );
}
