"use client";
import Link from "next/link";
import { useLive, LiveDot } from "@/components/live";
import { SplitBar } from "@/components/bias";
import { Notice, Td, Th } from "@/components/ui";
import type { Status, TraderRow } from "@/lib/queries";
import { ago, pct, signedUsd, traderName, usd } from "@/lib/format";

export default function TradersPage() {
  const { data, error, now } = useLive<{ status: Status; traders: TraderRow[] }>("/api/traders", 30_000);
  if (error && !data) return <Notice>Can&apos;t load traders: {error}</Notice>;
  if (!data) return <Notice>Loading…</Notice>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Top traders we follow</h1>
          <p className="text-sm text-muted mt-1 max-w-2xl">
            Picked from the Hyperliquid leaderboard: profitable this month and all-time, at least $50K account,
            and not a market-making bot (very high volume vs. account size). Ranked by a blend of 30-day ROI,
            30-day PnL, all-time PnL and 7-day ROI. Rows marked S are extra wallets that pass the same filter and
            actively trade US stocks. List refreshes every 6 hours (last {ago(data.status.leaderboardAt, now)}).
          </p>
        </div>
        <LiveDot at={data.status.lastCycleAt} now={now} />
      </div>

      <section className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-muted">
            <tr className="border-b border-line">
              <Th>#</Th>
              <Th left>Trader</Th>
              <Th>Account</Th>
              <Th>PnL 30d</Th>
              <Th>ROI 30d</Th>
              <Th>ROI 7d</Th>
              <Th>PnL all-time</Th>
              <Th>Score</Th>
              <Th>Positions</Th>
              <Th>Stocks</Th>
              <Th left>Book: long vs short $</Th>
            </tr>
          </thead>
          <tbody>
            {data.traders.map((t) => (
              <tr key={t.address} className="border-b border-line/60 hover:bg-surface-2/60">
                <Td muted>{t.rank ?? (t.source === "stocks" ? "S" : "—")}</Td>
                <td className="px-3 py-2 whitespace-nowrap">
                  <Link href={`/app/trader/${t.address}`} className="hover:underline">{traderName(t)}</Link>
                </td>
                <Td>{usd((t.account_value ?? 0) + (t.stock_account_value ?? 0) || t.lb_account_value)}</Td>
                <Td>{signedUsd(t.pnl_month)}</Td>
                <Td>{pct(t.roi_month)}</Td>
                <Td>{pct(t.roi_week)}</Td>
                <Td>{signedUsd(t.pnl_all)}</Td>
                <Td>{(t.score * 100).toFixed(0)}</Td>
                <Td>{t.open_positions}</Td>
                <Td muted={!t.stock_positions}>{t.stock_positions || "—"}</Td>
                <td className="px-3 py-2 min-w-44">
                  {t.open_positions ? <SplitBar long={t.long_ntl} short={t.short_ntl} fmt={(n) => usd(n)} /> : <span className="text-xs text-muted">Flat</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
