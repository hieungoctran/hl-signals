"use client";
import { useParams } from "next/navigation";
import { useLive, LiveDot } from "@/components/live";
import { EventFeed } from "@/components/events";
import { PositionsTable } from "@/components/positions-table";
import { Notice, Stat } from "@/components/ui";
import type { EventRow, PositionRow, Status, TraderRow } from "@/lib/queries";
import { TrustToggle } from "@/app/app/admin/admin-trust";
import { ago, pct, signedUsd, traderName, usd } from "@/lib/format";

type TraderData = { status: Status; trader: TraderRow; positions: PositionRow[]; events: EventRow[] };

export function TraderView() {
  const { address } = useParams<{ address: string }>();
  const { data, error, now } = useLive<TraderData>(`/api/trader/${address}`, 10_000);

  if (error && !data) return <Notice>Can&apos;t load trader: {error}</Notice>;
  if (!data) return <Notice>Loading…</Notice>;
  const t = data.trader;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs text-muted">
            {t.rank ? `Rank #${t.rank} of tracked traders`
              : t.source === "stocks" ? "Followed for stock trading (profitable on the leaderboard, active on US stocks)"
              : "No longer in the top list"}
          </p>
          <h1 className="text-3xl font-extrabold tracking-tight">{traderName(t)}</h1>
          <p className="num text-xs text-muted mt-1 break-all">
            {t.address} ·{" "}
            <a className="underline hover:text-fg" target="_blank" rel="noreferrer"
              href={`https://app.hyperliquid.xyz/explorer/address/${t.address}`}>Hyperliquid explorer ↗</a>
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted">
          <TrustToggle address={t.address} />
          <LiveDot at={Math.max(t.last_polled ?? 0, t.last_polled_xyz ?? 0) || null} now={now} />
          polled {ago(Math.max(t.last_polled ?? 0, t.last_polled_xyz ?? 0) || null, now)}
        </div>
      </div>

      <section className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Account (crypto / stocks)" value={`${usd(t.account_value)} / ${usd(t.stock_account_value)}`} />
        <Stat label="PnL 30d" value={signedUsd(t.pnl_month)} />
        <Stat label="ROI 30d" value={pct(t.roi_month)} />
        <Stat label="PnL all-time" value={signedUsd(t.pnl_all)} />
        <Stat label="PnL 7d" value={signedUsd(t.pnl_week)} />
        <Stat label="ROI 7d" value={pct(t.roi_week)} />
        <Stat label="Open long" value={usd(t.long_ntl)} mark="long" />
        <Stat label="Open short" value={usd(t.short_ntl)} mark="short" />
      </section>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <section className="card overflow-hidden">
          <h2 className="border-b border-line px-5 py-3.5 text-sm font-semibold">Open positions ({data.positions.length})</h2>
          <PositionsTable rows={data.positions} by="coin" now={now} />
        </section>
        <aside className="card overflow-hidden h-fit">
          <h2 className="border-b border-line px-5 py-3.5 text-sm font-semibold">Recent changes</h2>
          <div className="max-h-[70vh] overflow-y-auto">
            <EventFeed events={data.events} now={now} showTrader={false} />
          </div>
        </aside>
      </div>
    </div>
  );
}
