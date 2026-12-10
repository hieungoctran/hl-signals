"use client";
import { CoinName } from "@/components/coin";
import Link from "next/link";
import { useState } from "react";
import { useLive, LiveDot } from "@/components/live";
import { SidePill } from "@/components/signal-card";
import { Notice, Panel, Pills, Td, Th } from "@/components/ui";
import type { BacktestRun, SignalRow, Status, TrackRecord } from "@/lib/queries";
import type { Params } from "@/worker/signals";
import { ago, pct, price } from "@/lib/format";
import { isStock } from "@/lib/markets";
import { PremiumLock, type Gate } from "@/components/premium";

type Market = "crypto" | "stocks";
type Data = {
  status: Status;
  open: SignalRow[];
  closed: SignalRow[];
  live: TrackRecord[];
  runs: BacktestRun[];
  btSignals: SignalRow[];
  params: Record<Market, Params>;
  liveRunIds: Record<Market, string>;
  gate?: Gate;
};

const marketOf = (coin: string): Market => (isStock(coin) ? "stocks" : "crypto");
const sideOf = (s: SignalRow) => (s.side > 0 ? "long" : "short") as "long" | "short";

export default function SignalsPage() {
  const { data, error, now } = useLive<Data>("/api/signals", 15_000);
  const [market, setMarket] = useState<Market>("crypto");

  if (error && !data) return <Notice>Can&apos;t load signals: {error}</Notice>;
  if (!data) return <Notice>Loading…</Notice>;

  const p = data.params[market];
  const open = data.open.filter((s) => marketOf(s.coin) === market);
  const closed = data.closed.filter((s) => marketOf(s.coin) === market);
  const nouns = market === "stocks" ? "tickers" : "coins";
  const limited = data.gate && !data.gate.full;
  const hidden = data.gate?.locked[market] ?? 0;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-extrabold tracking-tight">Signals</h1>
          <p className="mt-1 text-muted">
            A signal opens when at least <b className="text-fg">{p.minTraders} top traders</b> hold a {market === "stocks" ? "ticker" : "coin"} and
            their weighted consensus reaches <b className="text-fg">{p.enter * 100}</b> on one side. It closes when consensus
            fades below {p.exit * 100}, flips side, or the traders leave.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Pills value={market} onChange={setMarket} options={[{ id: "crypto", label: "Crypto" }, { id: "stocks", label: "US Stocks" }]} />
          <span className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-muted">
            <LiveDot at={data.status.lastCycleAt} now={now} />
          </span>
        </div>
      </div>

      {/* Active */}
      <section>
        <h2 className="mb-3 text-lg font-bold tracking-tight">Active now <span className="font-normal text-muted">· {open.length + hidden}</span></h2>
        {open.length ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {open.map((s) => <ActiveCard key={s.id} s={s} now={now} />)}
          </div>
        ) : (
          !hidden && <Notice>No active {market === "stocks" ? "stock" : "crypto"} signals right now — top traders don&apos;t agree strongly enough on any {nouns}.</Notice>
        )}
        {limited && hidden > 0 && (
          <PremiumLock className="mt-4" title={`${hidden} more active signal${hidden === 1 ? "" : "s"}`}
            body="Free shows the strongest 30%, an hour late. Premium shows all of them in real time." />
        )}
      </section>

      <SignalTable title="Closed live signals" rows={closed} now={now}
        empty="None closed yet. Signals close when the consensus fades or flips." />
    </div>
  );
}

function ActiveCard({ s, now }: { s: SignalRow; now: number }) {
  const ret = s.mark_px ? s.side * (s.mark_px / s.open_px - 1) : null;
  return (
    <Link href={`/app/coin/${encodeURIComponent(s.coin)}`} className="card block p-5 transition-transform hover:-translate-y-0.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <CoinName coin={s.coin} size="lg" className="text-2xl font-extrabold tracking-tight" />
          <SidePill side={sideOf(s)} />
        </div>
        <div className="text-right">
          <div className={`num text-lg font-bold ${ret === null ? "" : ret >= 0 ? "text-long" : "text-short"}`}>{pct(ret, 2)}</div>
          <div className="text-[11px] text-muted">since signal</div>
        </div>
      </div>
      <p className="mt-1.5 text-sm text-muted">
        Opened {ago(s.opened_at, now)} · <span className="font-semibold text-fg">{s.open_agree} of {s.open_traders}</span> agreed
      </p>
      <div className="mt-4 grid grid-cols-3 gap-2">
        <Mini label="Signal price" value={price(s.open_px)} />
        <Mini label="Now" value={price(s.mark_px)} />
        <Mini label="Consensus" value={`${s.open_bias > 0 ? "+" : ""}${Math.round(s.open_bias * 100)}`} />
      </div>
    </Link>
  );
}

function SignalTable({ title, rows, now, empty }: { title: string; rows: SignalRow[]; now: number; empty: string }) {
  return (
    <Panel title={title}>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-muted">
              <tr className="border-b border-line">
                <Th left>Ticker</Th><Th left>Side</Th><Th>Opened</Th><Th>Agree</Th><Th>Price</Th>
                <Th>1h</Th><Th>4h</Th><Th>24h</Th><Th>Held</Th><Th left>Closed because</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const held = s.closed_at && s.close_px ? s.side * (s.close_px / s.open_px - 1) : null;
                return (
                  <tr key={s.id} className="border-b border-line/70 last:border-0">
                    <td className="px-3 py-2.5">
                      <Link href={`/app/coin/${encodeURIComponent(s.coin)}`} className="font-bold hover:underline"><CoinName coin={s.coin} size="sm" /></Link>
                    </td>
                    <td className="px-3 py-2.5"><SidePill side={sideOf(s)} size="sm" /></td>
                    <Td muted>{ago(s.opened_at, now)}</Td>
                    <Td>{s.open_agree}/{s.open_traders}</Td>
                    <Td>{price(s.open_px)}</Td>
                    <Ret v={s.ret_1h} /><Ret v={s.ret_4h} /><Ret v={s.ret_24h} /><Ret v={held} />
                    <td className="px-3 py-2.5 text-xs text-muted whitespace-nowrap">{s.close_reason ?? (s.closed_at ? "" : "still open")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="p-5 text-sm text-muted">{empty}</p>
      )}
    </Panel>
  );
}

function Ret({ v }: { v: number | null }) {
  if (v === null) return <Td muted>—</Td>;
  return (
    <td className={`num px-3 py-2.5 text-right whitespace-nowrap font-semibold ${v >= 0 ? "text-long" : "text-short"}`}>
      {v >= 0 ? "▲" : "▼"} {pct(v, 2)}
    </td>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface-2 px-3 py-2">
      <div className="text-[11px] text-muted">{label}</div>
      <div className="num text-sm font-semibold">{value}</div>
    </div>
  );
}
