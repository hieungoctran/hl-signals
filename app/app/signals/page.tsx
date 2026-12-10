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
import { FreeNote, PremiumLock, type Gate } from "@/components/premium";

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
  const live = data.live.find((r) => r.market === market);
  const runs = data.runs.filter((r) => r.market === market);
  const liveRun = runs.find((r) => r.id === data.liveRunIds[market]);
  const btSignals = data.btSignals.filter((s) => s.source === data.liveRunIds[market]);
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
            fades below {p.exit * 100}, flips side, or the traders leave. Every result below is measured, not promised.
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
        {limited && <div className="mb-3"><FreeNote>Free shows the {open.length ? "strongest " : ""}3 signals, 1 hour after they open. Premium sees every signal the moment it opens.</FreeNote></div>}
        {open.length ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {open.map((s) => <ActiveCard key={s.id} s={s} now={now} />)}
          </div>
        ) : (
          !hidden && <Notice>No active {market === "stocks" ? "stock" : "crypto"} signals right now — top traders don&apos;t agree strongly enough on any {nouns}.</Notice>
        )}
        {limited && hidden > 0 && (
          <PremiumLock className="mt-4" title={`${hidden} more active signal${hidden === 1 ? "" : "s"}`}
            body="Includes signals opened in the last hour. Premium shows all of them in real time." />
        )}
      </section>

      {/* Track record */}
      <section>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-bold tracking-tight">Live track record</h2>
          <span className="text-xs text-muted">Recorded as signals happen — no hindsight. A signal “wins” if price moved its way.</span>
        </div>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <RecordTile label="Signals logged" main={String(live?.n ?? 0)} sub="since tracking started" />
          <RecordTile label="Won after 1h" main={pct(live?.win_1h ?? null, 0, false)} sub={`${live?.n_1h ?? 0} scored · avg ${pct(live?.avg_1h ?? null, 2)}`} />
          <RecordTile label="Won after 4h" main={pct(live?.win_4h ?? null, 0, false)} sub={`${live?.n_4h ?? 0} scored · avg ${pct(live?.avg_4h ?? null, 2)}`} />
          <RecordTile label="Won after 24h" main={pct(live?.win_24h ?? null, 0, false)} sub={`${live?.n_24h ?? 0} scored · avg ${pct(live?.avg_24h ?? null, 2)}`} />
        </div>
        {(live?.n_24h ?? 0) < 30 && (
          <p className="mt-2 text-xs text-muted">Still early: fewer than 30 signals scored at 24h, so these rates can swing a lot.</p>
        )}
      </section>

      {/* Backtest */}
      <Panel
        title={<>Backtest · last {liveRun ? Math.round((liveRun.window_end - liveRun.window_start) / 86_400_000) : 7} days</>}
        right={liveRun && <span className="text-xs text-muted">run {ago(liveRun.batch, now)}</span>}>
        {runs.length ? (
          <>
            <div className="border-b border-line bg-warn-bg px-5 py-3 text-xs text-warn-fg">
              <b>Optimistic by design.</b> Positions are rebuilt from fills of today&apos;s top traders — wallets picked because they did well
              recently. Use it to compare settings, not as a promise. The live track record above is the honest number.
              <br />“Absolute” = consensus vs zero. “VS market” = a coin&apos;s consensus minus the average across all {nouns}, so a
              market-wide lean (e.g. everyone short) doesn&apos;t turn every coin into a signal.
            </div>
            {liveRun && (
              <div className="grid grid-cols-2 gap-4 p-5 md:grid-cols-4">
                <RecordTile flat label="Signals (current settings)" main={String(liveRun.n)} sub={`${liveRun.n_24h ?? 0} with a 24h result`} />
                <RecordTile flat label="Won after 4h" main={pct(liveRun.win_4h, 0, false)} sub={`avg ${pct(liveRun.avg_4h, 2)}`} />
                <RecordTile flat label="Won after 24h" main={pct(liveRun.win_24h, 0, false)} sub={`avg ${pct(liveRun.avg_24h, 2)}`} />
                <RecordTile flat label="Market went up (24h)" main={pct(liveRun.base_up_24h, 0, false)}
                  sub="share of hours — the base rate to beat" />
              </div>
            )}
            <div className="overflow-x-auto border-t border-line">
              <table className="w-full text-sm">
                <thead className="text-muted">
                  <tr className="border-b border-line">
                    <Th left>Settings</Th><Th>Signals</Th><Th>Win 1h</Th><Th>Win 4h</Th><Th>Win 24h</Th>
                    <Th>Avg 4h</Th><Th>Avg 24h</Th><Th>Scored 24h</Th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => {
                    const current = r.id === data.liveRunIds[market];
                    return (
                      <tr key={r.id} className={`border-b border-line/70 last:border-0 ${current ? "bg-brand-soft" : ""}`}>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className={`mr-2 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${r.mode === "relative" ? "bg-violet-bg text-violet-fg" : "bg-surface-2 text-muted"}`}>
                            {r.mode === "relative" ? "VS MARKET" : "ABSOLUTE"}
                          </span>
                          Consensus ≥ {r.enter * 100}, ≥ {r.min_traders} traders
                          {current && <span className="ml-2 rounded-md bg-brand px-1.5 py-0.5 text-[10px] font-bold text-white">LIVE</span>}
                        </td>
                        <Td>{r.n}</Td>
                        <Td>{pct(r.win_1h, 0, false)}</Td>
                        <Td>{pct(r.win_4h, 0, false)}</Td>
                        <Td>{pct(r.win_24h, 0, false)}</Td>
                        <Td>{pct(r.avg_4h, 2)}</Td>
                        <Td>{pct(r.avg_24h, 2)}</Td>
                        <Td muted>{r.n_24h ?? 0}</Td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="p-5 text-sm text-muted">No backtest yet. Run <code className="num">npm run backtest</code> (first run takes a while: it downloads a week of fills).</p>
        )}
      </Panel>

      <SignalTable title="Closed live signals" rows={closed} now={now}
        empty="None closed yet. Signals close when the consensus fades or flips." />
      {btSignals.length > 0 && (
        <SignalTable title="Backtest signals (current settings, most recent first)" rows={btSignals} now={now} empty="" />
      )}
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

function RecordTile({ label, main, sub, flat }: { label: string; main: string; sub: string; flat?: boolean }) {
  return (
    <div className={flat ? "rounded-xl bg-surface-2 px-4 py-3" : "card px-5 py-4"}>
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className="num mt-1.5 text-2xl font-semibold tracking-tight">{main}</div>
      <div className="mt-0.5 text-xs text-muted">{sub}</div>
    </div>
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
