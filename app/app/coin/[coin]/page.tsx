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

type CoinData = {
  status: Status;
  coin: string;
  price: { mark_px: number; prev_day_px: number; funding: number; open_interest: number } | null;
  positions: PositionRow[];
  history: SnapshotRow[];
  events: EventRow[];
};

export default function CoinPage() {
  const { coin } = useParams<{ coin: string }>();
  const { data, error, now } = useLive<CoinData>(`/api/coin/${coin}`, 10_000);
  const name = ticker(decodeURIComponent(coin));
  const stock = isStock(decodeURIComponent(coin));

  if (error && !data) return <Notice>Can&apos;t load {name}: {error}</Notice>;
  if (!data) return <Notice>Loading {name}…</Notice>;

  const longs = data.positions.filter((p) => p.szi > 0);
  const shorts = data.positions.filter((p) => p.szi < 0);
  const wl = longs.reduce((s, p) => s + (p.score ?? 0), 0);
  const ws = shorts.reduce((s, p) => s + (p.score ?? 0), 0);
  const bias = wl + ws ? (wl - ws) / (wl + ws) : 0;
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
        </div>
        <div className="flex items-center gap-3">
          <BiasMeter bias={bias} traders={data.positions.length} />
          <LiveDot at={data.status.lastCycleAt} now={now} />
          <span className="text-xs text-muted">{ago(data.status.lastCycleAt, now)}</span>
        </div>
      </div>

      <section className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label={`Long · ${longs.length} traders`} value={usd(longs.reduce((s, p) => s + p.position_value, 0))} mark="long" />
        <Stat label={`Short · ${shorts.length} traders`} value={usd(shorts.reduce((s, p) => s + p.position_value, 0))} mark="short" />
        <Stat label="Avg long entry" value={price(avgEntry(longs))} />
        <Stat label="Avg short entry" value={price(avgEntry(shorts))} />
      </section>

      <section className="card px-5 py-4">
        <SplitBar long={longs.length} short={shorts.length} />
      </section>

      <section className="card">
        <h2 className="border-b border-line px-5 py-3.5 text-sm font-semibold">Weighted consensus, last 24h</h2>
        <div className="p-3"><BiasChart history={data.history} /></div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <section className="card overflow-hidden">
          <h2 className="border-b border-line px-5 py-3.5 text-sm font-semibold">Top traders in {name}</h2>
          <PositionsTable rows={data.positions} by="trader" now={now} />
        </section>
        <aside className="card overflow-hidden h-fit">
          <h2 className="border-b border-line px-5 py-3.5 text-sm font-semibold">Recent changes in {name}</h2>
          <div className="max-h-[70vh] overflow-y-auto">
            <EventFeed events={data.events} now={now} showCoin={false} />
          </div>
        </aside>
      </div>
    </div>
  );
}
