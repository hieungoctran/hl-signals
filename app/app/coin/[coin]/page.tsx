"use client";
import { CoinName } from "@/components/coin";
import { useParams } from "next/navigation";
import { useLive, LiveDot } from "@/components/live";
import { BiasMeter, SplitBar } from "@/components/bias";
import { BiasChart } from "@/components/bias-chart";
import { EventFeed } from "@/components/events";
import { PositionsTable } from "@/components/positions-table";
import { Notice, Stat } from "@/components/ui";
import type { EventRow, PositionRow, SnapshotRow, Status } from "@/lib/queries";
import { ago, pct, price, usd } from "@/lib/format";
import { isStock, ticker } from "@/lib/markets";
import { useState } from "react";
import { Pills } from "@/components/ui";
import { liquidTradeUrl } from "@/components/brand";
import { PremiumLock, UpgradeButton, type Gate } from "@/components/premium";

type CoinData = {
  status: Status;
  coin: string;
  price: { mark_px: number; prev_day_px: number; funding: number; open_interest: number } | null;
  positions: PositionRow[];
  history: SnapshotRow[];
  events: EventRow[];
  gate?: Gate;
  /** Free: the crowd's totals in place of the position list. */
  summary?: { long_count: number; short_count: number; long_ntl: number; short_ntl: number; bias: number };
};

export default function CoinPage() {
  const { coin } = useParams<{ coin: string }>();
  const [range, setRange] = useState<"24h" | "7d">("24h");
  const { data, error, now } = useLive<CoinData>(`/api/coin/${coin}?range=${range}`, 10_000);
  const name = ticker(decodeURIComponent(coin));
  const stock = isStock(decodeURIComponent(coin));

  if (error && !data) return <Notice>Can&apos;t load {name}: {error}</Notice>;
  if (!data) return <Notice>Loading {name}…</Notice>;

  const longs = data.positions.filter((p) => p.szi > 0);
  const shorts = data.positions.filter((p) => p.szi < 0);
  const wl = longs.reduce((s, p) => s + (p.score ?? 0), 0);
  const ws = shorts.reduce((s, p) => s + (p.score ?? 0), 0);
  const sum = data.summary;
  const full = !data.gate || data.gate.full;
  const bias = sum ? sum.bias : wl + ws ? (wl - ws) / (wl + ws) : 0;
  const nLong = sum ? sum.long_count : longs.length, nShort = sum ? sum.short_count : shorts.length;
  const ntlLong = sum ? sum.long_ntl : longs.reduce((s, p) => s + p.position_value, 0);
  const ntlShort = sum ? sum.short_ntl : shorts.reduce((s, p) => s + p.position_value, 0);
  const lockedStat = <span className="flex items-center gap-2 text-base text-muted">Premium <UpgradeButton label="Unlock" /></span>;
  const avgEntry = (rows: PositionRow[]) => {
    const sz = rows.reduce((s, p) => s + Math.abs(p.szi), 0);
    return sz ? rows.reduce((s, p) => s + Math.abs(p.szi) * p.entry_px, 0) / sz : null;
  };
  const chg = data.price ? data.price.mark_px / data.price.prev_day_px - 1 : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs text-muted">{stock ? "US stocks & TradFi · xyz perp" : "Crypto perp"}</p>
          <h1 className="text-3xl font-extrabold tracking-tight"><CoinName coin={decodeURIComponent(coin)} size="xl" /></h1>
          <p className="num text-sm text-muted mt-1">
            {price(data.price?.mark_px)} <span>{pct(chg)} 24h</span> · funding {pct(data.price?.funding, 4)}/h
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <a href={liquidTradeUrl(decodeURIComponent(coin))} target="_blank" rel="noopener noreferrer"
              className="btn btn-brand btn-sm inline-flex items-center gap-1.5">
              Trade {name} on Liquid
              <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 17 17 7M8 7h9v9" /></svg>
            </a>
            <a href={`https://app.hyperliquid.xyz/trade/${decodeURIComponent(coin)}`} target="_blank" rel="noopener noreferrer"
              className="text-xs text-muted hover:text-fg hover:underline">or on Hyperliquid ↗</a>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <BiasMeter bias={bias} traders={nLong + nShort} />
          <LiveDot at={data.status.lastCycleAt} now={now} />
          <span className="text-xs text-muted">{ago(data.status.lastCycleAt, now)}</span>
        </div>
      </div>

      <section className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label={`Long · ${nLong} traders`} value={usd(ntlLong)} mark="long" />
        <Stat label={`Short · ${nShort} traders`} value={usd(ntlShort)} mark="short" />
        <Stat label="Avg long entry" value={full ? price(avgEntry(longs)) : lockedStat} />
        <Stat label="Avg short entry" value={full ? price(avgEntry(shorts)) : lockedStat} />
      </section>

      <section className="card px-5 py-4">
        <SplitBar long={nLong} short={nShort} />
      </section>

      <section className="card">
        <div className="flex items-center justify-end gap-2 px-5 pt-4">
          {full ? <Pills value={range} onChange={setRange} options={[{ id: "24h", label: "24h" }, { id: "7d", label: "7 days" }]} />
            : <span className="flex items-center gap-2 text-xs text-muted">7-day history is Premium <UpgradeButton label="Unlock" /></span>}
        </div>
        <BiasChart history={data.history} ticker={name} />
      </section>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <section className="card overflow-hidden">
          <h2 className="border-b border-line px-5 py-3.5 text-sm font-semibold">Top traders in {name}</h2>
          {full ? <PositionsTable rows={data.positions} by="trader" now={now} />
            : <PremiumLock className="m-4" rows={5} title={`See all ${data.gate?.locked.positions ?? 0} top traders in ${name}`}
                body="Who they are, size, entry price, P&L and liquidation price of every top trader in this market." />}
        </section>
        <aside className="card overflow-hidden h-fit">
          <h2 className="border-b border-line px-5 py-3.5 text-sm font-semibold">Recent changes in {name}</h2>
          {!full && <p className="border-b border-line bg-brand-soft/40 px-4 py-2 text-xs text-muted">Free: {data.gate?.locked.eventDelayMin} min delayed</p>}
          <div className="max-h-[70vh] overflow-y-auto">
            <EventFeed events={data.events} now={now} showCoin={false} />
          </div>
        </aside>
      </div>
    </div>
  );
}
