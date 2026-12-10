"use client";
import { useState } from "react";
import Link from "next/link";
import { CoinName } from "@/components/coin";
import { SidePill } from "@/components/signal-card";
import { Panel, Pills, Stat, Td, Th } from "@/components/ui";
import type { SetupRow } from "@/lib/queries";
import { pct, price } from "@/lib/format";
import { isStock } from "@/lib/markets";
import { group, minute, OUTCOME, setting, sideOf } from "./shared";
import { EntryPx } from "./watchlist";

type Filter = "all" | "open" | "closed";
type Market = "all" | "crypto" | "stocks";

/** Everything worth judging a signal on, worked out from its row. */
function measure(r: SetupRow) {
  const entry = r.entry!, stop = r.stop0 ?? r.stop!, target = r.target!;
  const s = r.side;
  const risk = s * (entry - stop) / entry;      // fraction lost at the first stop (ladder trades move theirs up)
  const reward = s * (target - entry) / entry;  // fraction made at target
  const open = r.state === "entry";
  const last = open ? r.mark_px ?? entry : r.exit_px ?? entry;
  const ret = open ? s * (last / entry - 1) : r.ret;
  // Best and worst the price went for the trade while it was on (hi/lo are tracked from the entry).
  const hi = Math.max(r.hi ?? entry, open ? last : entry), lo = Math.min(r.lo ?? entry, open ? last : entry);
  const best = s > 0 ? hi / entry - 1 : 1 - lo / entry;
  const worst = s > 0 ? lo / entry - 1 : 1 - hi / entry;
  const end = open ? null : r.closed_at;
  return { risk, reward, ret, r: ret !== null && risk > 0 ? ret / risk : null, best, worst, open, last, end };
}

const fmtTime = (t: number | null) => (t ? new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const dur = (ms: number) => {
  const h = ms / 3_600_000;
  return h < 1 ? `${Math.max(1, Math.round(h * 60))}m` : h < 48 ? `${h.toFixed(h < 10 ? 1 : 0)}h` : `${(h / 24).toFixed(1)}d`;
};
const rText = (x: number | null) => (x === null ? "—" : `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`);
const tone = (x: number | null) => (x === null ? "" : x >= 0 ? "text-long" : "text-short");

export function SignalHistory({ rows, now }: { rows: SetupRow[]; now: number }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [market, setMarket] = useState<Market>("all");

  const all = group(rows, (r) => `${r.coin}|${r.side}|${minute(r.entry_at)}`)
    .filter(({ row }) => market === "all" || (market === "stocks") === isStock(row.coin))
    .map((g) => ({ ...g, m: measure(g.row) }));
  const shown = all.filter(({ m }) => filter === "all" || (filter === "open") === m.open);

  // Track record over closed signals only.
  const closed = all.filter(({ m }) => !m.open);
  const rs = closed.map(({ m }) => m.r).filter((x): x is number => x !== null);
  const rets = closed.map(({ m }) => m.ret).filter((x): x is number => x !== null);
  const wins = rets.filter((x) => x > 0).length;
  const targets = closed.filter(({ row }) => row.outcome === "hit_target" || row.outcome === "locked_profit").length;
  const sumR = rs.reduce((a, x) => a + x, 0);

  return (
    <Panel
      title={<>Signal history <span className="font-normal text-muted">· {all.length} signals, {all.length - closed.length} open</span></>}
      right={
        <div className="flex flex-wrap items-center gap-2">
          <Pills value={market} onChange={setMarket} options={[{ id: "all", label: "All" }, { id: "crypto", label: "Crypto" }, { id: "stocks", label: "Stocks" }]} />
          <Pills value={filter} onChange={setFilter} options={[{ id: "all", label: "All" }, { id: "open", label: "Open" }, { id: "closed", label: "Closed" }]} />
        </div>
      }
    >
      {/* Record */}
      <div className="grid grid-cols-2 gap-3 border-b border-line p-4 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label="Closed" value={String(closed.length)} hint={`${all.length - closed.length} still open`} />
        <Stat label="Win rate" value={rets.length ? pct(wins / rets.length, 0, false) : "—"} hint={`${wins} of ${rets.length} in profit`} />
        <Stat label="Target hit" value={closed.length ? pct(targets / closed.length, 0, false) : "—"} hint={`${targets} reached target`} />
        <Stat label="Avg result" value={rs.length ? rText(sumR / rs.length) : "—"} hint={rets.length ? `${pct(rets.reduce((a, x) => a + x, 0) / rets.length)} per trade` : "per trade"} />
        <Stat label="Total" value={rs.length ? rText(sumR) : "—"} hint="1R = what the stop risks" />
      </div>

      {shown.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted">No signals here yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <Th left>Entered</Th><Th left>Signal</Th><Th>Entry</Th><Th>Stop</Th><Th>Target</Th><Th>R:R</Th>
                <Th>Result</Th><Th>Exit / now</Th><Th>P/L</Th><Th>R</Th><Th>Best · worst</Th><Th>Held</Th><Th>24h after</Th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ row: r, settings, m }) => {
                const o = m.open ? { label: "Open", cls: "bg-brand-soft text-brand" } : OUTCOME[r.outcome ?? ""] ?? { label: r.outcome ?? "—", cls: "bg-surface-2 text-muted" };
                return (
                  <tr key={r.id} className="border-t border-line align-top">
                    <Td><span className="whitespace-nowrap text-muted">{fmtTime(r.entry_at)}</span></Td>
                    <Td>
                      <span className="flex items-center gap-2 whitespace-nowrap"><Link href={`/app/coin/${encodeURIComponent(r.coin)}`} className="hover:underline"><CoinName coin={r.coin} /></Link> <SidePill side={sideOf(r)} size="sm" /></span>
                      <span className="mt-0.5 block whitespace-nowrap text-[11px] text-muted"
                        title={settings.map(setting).join("\n")}>
                        {r.params_id.startsWith("fresh:")
                          ? <>{r.crowd} traders · {r.adders} just opened</>
                          : <>{r.crowd} traders · {pct(r.underwater, 0, false)} losing · +{r.adders}/−{r.cutters}</>}
                      </span>
                    </Td>
                    <Td><EntryPx v={r.entry} /></Td>
                    <Td><span className="block">{price(r.stop)}</span><span className="text-[11px] text-short">−{pct(m.risk, 1, false)}</span></Td>
                    <Td><span className="block">{price(r.target)}</span><span className="text-[11px] text-long">+{pct(m.reward, 1, false)}</span></Td>
                    <Td>{r.rr ? r.rr.toFixed(1) : "—"}</Td>
                    <Td><span className={`whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-bold ${o.cls}`}>{o.label}</span></Td>
                    <Td>{price(m.last)}</Td>
                    <Td><span className={`font-semibold ${tone(m.ret)}`}>{pct(m.ret)}</span></Td>
                    <Td><span className={`font-semibold ${tone(m.r)}`}>{rText(m.r)}</span></Td>
                    <Td><span className="whitespace-nowrap"><span className="text-long">{pct(m.best)}</span> · <span className="text-short">{pct(m.worst)}</span></span></Td>
                    <Td muted>{r.entry_at ? dur((m.end ?? now) - r.entry_at) : "—"}</Td>
                    <Td><span className={tone(r.ret_24h)}>{pct(r.ret_24h)}</span></Td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t border-line px-5 py-3 text-xs text-muted">
        R = result measured in units of the risk taken: −1R is a full stop-out. Stocks: all out at +0.5R. Crypto: no fixed target; at +1R the stop locks +0.5R, at +1.5R it locks +1R, and so on.
        Best · worst = furthest the price moved for and against the trade while it was open.
        P/L for open signals is at the current price.
      </p>
    </Panel>
  );
}
