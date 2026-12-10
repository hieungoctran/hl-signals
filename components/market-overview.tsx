"use client";
import { CoinName } from "@/components/coin";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useLive, LiveDot } from "@/components/live";
import { BiasMeter, SplitBar } from "@/components/bias";
import { EventFeed } from "@/components/events";
import { SignalCard, pickSignals } from "@/components/signal-card";
import { Notice, Panel, Pills, Select, Stat, Td, Th } from "@/components/ui";
import type { CoinRow, EventRow, Market, Status } from "@/lib/queries";
import { ago, pct, price, usd } from "@/lib/format";
import { PremiumLock, UpgradeButton, type Gate } from "@/components/premium";
import { STOCK_GROUPS, stockGroup, ticker, type StockGroup } from "@/lib/markets";

type Overview = { status: Status; coins: CoinRow[]; events: EventRow[]; gate?: Gate; totals?: { long: number; short: number } };
type SortKey = "traders" | "notional" | "bias";

const COPY: Record<Market, { title: string; sub: string; unit: string; minSignal: number }> = {
  crypto: {
    title: "Crypto", sub: "Where Hyperliquid's best traders are positioned right now.",
    unit: "coins", minSignal: 8,
  },
  stocks: {
    title: "US Stocks", sub: "Top traders' long/short books on US stocks, indices and commodities.",
    unit: "tickers", minSignal: 5,
  },
};

/** Signals + full long/short table for one market (crypto on the main dex, stocks on the xyz dex). */
export function MarketOverview({ market }: { market: Market }) {
  const { data, error, now } = useLive<Overview>(`/api/overview?market=${market}`, 10_000);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("traders");
  // Fewer traders hold any single stock, so the stock view starts with a lower bar.
  const [minTraders, setMinTraders] = useState(market === "stocks" ? 2 : 3);
  const [group, setGroup] = useState<StockGroup | "all">(market === "stocks" ? "tech" : "all");
  const copy = COPY[market];

  const inGroup = (c: CoinRow) => market !== "stocks" || group === "all" || stockGroup(c.coin) === group;

  const coins = useMemo(() => {
    const rows = (data?.coins ?? []).filter(
      (c) => c.long_count + c.short_count >= minTraders
        && ticker(c.coin).toLowerCase().includes(q.toLowerCase())
        && (market !== "stocks" || group === "all" || stockGroup(c.coin) === group),
    );
    const key: Record<SortKey, (c: CoinRow) => number> = {
      traders: (c) => c.long_count + c.short_count,
      notional: (c) => c.long_ntl + c.short_ntl,
      bias: (c) => Math.abs(c.bias),
    };
    return rows.sort((a, b) => key[sort](b) - key[sort](a));
  }, [data, q, sort, minTraders, group, market]);

  if (error && !data) return <Notice>Can&apos;t load data: {error}</Notice>;
  if (!data) return <Notice>Loading…</Notice>;
  if (!data.status.ready) return <Notice>The worker is still doing its first pass over the top traders. Start it with <code className="num">npm run worker</code> and refresh in a minute.</Notice>;

  const signals = pickSignals(data.coins.filter(inGroup), copy.minSignal);
  const totals = data.totals ?? data.coins.reduce(
    (t, c) => ({ long: t.long + c.long_ntl, short: t.short + c.short_ntl }),
    { long: 0, short: 0 },
  );
  const longShare = totals.long + totals.short ? totals.long / (totals.long + totals.short) : 0;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">{copy.title}</h1>
          <p className="mt-1 text-muted">{copy.sub}</p>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-muted">
          <LiveDot at={data.status.lastCycleAt} now={now} />
          <span>· updated {ago(data.status.lastCycleAt, now)}</span>
        </div>
      </div>

      {market === "stocks" && (
        <Pills value={group} onChange={setGroup} options={STOCK_GROUPS} />
      )}

      <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label="Traders followed" value={String(data.status.tracked)} hint="ranked by PnL & ROI" />
        <Stat label={`${copy.unit[0].toUpperCase()}${copy.unit.slice(1)} with positions`} value={String(data.coins.length)} />
        <Stat label="Total long" value={usd(totals.long)} mark="long" hint={`${Math.round(longShare * 100)}% of the book`} />
        <Stat label="Total short" value={usd(totals.short)} mark="short" hint={`${Math.round((1 - longShare) * 100)}% of the book`} />
      </section>

      <section>
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-bold tracking-tight">Signals now</h2>
          <span className="text-xs text-muted">
            ≥ {copy.minSignal} traders and consensus ≥ 30 either way · strongest first
          </span>
        </div>
        {signals.length ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {signals.map((c) => <SignalCard key={c.coin} c={c} />)}
          </div>
        ) : (
          <Notice>No {copy.unit} have a clear consensus right now — top traders are split. Check the table below.</Notice>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Panel>
          <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3.5">
            <h2 className="mr-auto text-sm font-semibold">All {copy.unit} <span className="text-muted font-normal">· {coins.length}</span></h2>
            <input
              value={q} onChange={(e) => setQ(e.target.value)} placeholder={market === "stocks" ? "Search ticker" : "Search coin"}
              className="h-9 w-36 rounded-full border border-line bg-surface px-3.5 text-sm outline-none focus:border-fg/40"
            />
            <Select label="Sort" value={sort} onChange={(v) => setSort(v as SortKey)}
              options={[["traders", "Most traders"], ["notional", "Most $ in"], ["bias", "Strongest consensus"]]} />
            <Select label="Min traders" value={String(minTraders)} onChange={(v) => setMinTraders(Number(v))}
              options={[["1", "1+"], ["2", "2+"], ["3", "3+"], ["5", "5+"], ["10", "10+"]]} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-muted">
                <tr className="border-b border-line">
                  <Th left>{market === "stocks" ? "Ticker" : "Coin"}</Th>
                  <Th>Price</Th>
                  <Th>24h</Th>
                  <Th>Traders L / S</Th>
                  <Th left>Long vs short</Th>
                  <Th>Long $</Th>
                  <Th>Short $</Th>
                  <Th left>Consensus</Th>
                  <Th>Avg lev</Th>
                </tr>
              </thead>
              <tbody>
                {coins.map((c) => {
                  const n = c.long_count + c.short_count;
                  const chg = c.mark_px && c.prev_day_px ? c.mark_px / c.prev_day_px - 1 : null;
                  return (
                    <tr key={c.coin} className="border-b border-line/70 last:border-0 hover:bg-surface-2/60">
                      <td className="px-3 py-2.5">
                        <Link href={`/app/coin/${encodeURIComponent(c.coin)}`} className="font-bold hover:underline"><CoinName coin={c.coin} size="md" /></Link>
                      </td>
                      <Td>{price(c.mark_px)}</Td>
                      <Td muted={chg === null}>{pct(chg)}</Td>
                      <Td>{c.long_count} / {c.short_count}</Td>
                      <td className="min-w-44 px-3 py-2.5"><SplitBar long={c.long_count} short={c.short_count} /></td>
                      <Td>{usd(c.long_ntl)}</Td>
                      <Td>{usd(c.short_ntl)}</Td>
                      <td className="px-3 py-2.5"><BiasMeter bias={c.bias} traders={n} compact /></td>
                      <Td>{c.avg_lev ? `${c.avg_lev.toFixed(1)}x` : "—"}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {data.gate && !data.gate.full && (data.gate.locked.tickers ?? 0) > 0 && (
            <PremiumLock className="m-4" rows={4} title={`${data.gate.locked.tickers} more ${market === "stocks" ? "tickers" : "coins"}`}
              body={`Free shows the ${market === "stocks" ? "12 busiest tickers in each group" : `${data.coins.length} coins`} most top traders hold. Premium unlocks every market they trade.`} />
          )}
          <p className="border-t border-line px-5 py-3 text-xs text-muted">
            Consensus weighs each trader by their performance score: −100 = all short, +100 = all long.
          </p>
        </Panel>

        <Panel title="Live position changes" className="h-fit lg:sticky lg:top-24"
          right={<span className="h-2 w-2 animate-pulse rounded-full bg-brand" />}>
          {data.gate && !data.gate.full && (
            <div className="flex items-center justify-between gap-2 border-b border-line bg-brand-soft/40 px-4 py-2 text-xs text-muted">
              <span>Free: {data.gate.locked.eventDelayMin} min delayed</span>
              <UpgradeButton label="Go real-time" className="shrink-0 whitespace-nowrap" />
            </div>
          )}
          <div className="max-h-[70vh] overflow-y-auto">
            <EventFeed events={data.events} now={now} />
          </div>
        </Panel>
      </div>
    </div>
  );
}
