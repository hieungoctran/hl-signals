"use client";
import Link from "next/link";
import { useLive, LiveDot } from "@/components/live";
import { SplitBar } from "@/components/bias";
import { Notice, Td, Th } from "@/components/ui";
import type { Status, TraderRow } from "@/lib/queries";
import { ago, pct, signedUsd, traderName, usd } from "@/lib/format";

export function TradersView() {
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
            and not a market-making bot. The score (0–100) rates how they trade over the last 30 days, never how much
            money they move: seniority and regularity, number of trades × win rate, how many assets they trade, and
            how often they close within 3 days. 90+ is the top 10%; when one of them opens a position, the coin goes on
            the Alerts watch list. Traders not scored yet show — and keep their old leaderboard rank until scored. Rows marked S actively trade US stocks.
            List refreshes every 6 hours (last {ago(data.status.leaderboardAt, now)}).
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
              <Th>Trust</Th>
              <Th>Trades 30d</Th>
              <Th>Win rate</Th>
              <Th>Assets</Th>
              <Th>Closed ≤3d</Th>
              <Th>Trading since</Th>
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
                <Td>{t.fill_score === null || t.fill_score === undefined
                  ? <span className="text-muted" title="Not scored from trades yet">—</span>
                  : <span className={`font-semibold ${t.fill_score >= 0.9 ? "text-violet-fg" : ""}`}>{t.fill_score >= 0.9 ? "★ " : ""}{(t.fill_score * 100).toFixed(0)}</span>}</Td>
                <Td>{t.trust === null || t.trust === undefined
                  ? <span className="text-muted" title="No graded entries yet">—</span>
                  : <span title={`Entry quality from ${t.trust_n} graded trade${t.trust_n === 1 ? "" : "s"} (50 = average)`}
                      className={t.trust >= 60 ? "text-long" : t.trust <= 40 ? "text-short" : ""}>{t.trust.toFixed(0)}<span className="text-[10px] text-muted"> /{t.trust_n}</span></span>}</Td>
                <Td muted={!t.st_trades}>{t.st_trades ?? "—"}</Td>
                <Td>{t.st_trades ? pct((t.st_wins ?? 0) / t.st_trades, 0, false) : "—"}</Td>
                <Td muted={!t.st_coins}>{t.st_coins ?? "—"}</Td>
                <Td>{t.st_held ? pct((t.st_held_short ?? 0) / t.st_held, 0, false) : "—"}</Td>
                <Td muted>{t.st_first_at ? new Date(t.st_first_at).toLocaleDateString([], { month: "short", year: "numeric" }) : "—"}</Td>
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
