import Link from "next/link";
import { CoinName } from "@/components/coin";
import type { PositionRow } from "@/lib/queries";
import { TraderLink } from "./trader-link";
import { ago, pct, price, signedUsd, traderName, usd } from "@/lib/format";
import { Side } from "./bias";
import { Td, Th } from "./ui";

/** "#12 " for leaderboard traders, a small "stocks" tag for traders picked for their stock trading. */
export function TraderTag({ rank, source }: { rank: number | null; source: string | null }) {
  if (rank) return <span className="text-muted">#{rank} </span>;
  if (source === "stocks") return <span className="mr-1 rounded border border-line px-1 text-[10px] text-muted">stocks</span>;
  return null;
}

/** Open positions; `by` picks whether the first column is the trader or the coin. */
export function PositionsTable({ rows, by, now }: { rows: PositionRow[]; by: "trader" | "coin"; now: number }) {
  if (!rows.length) return <p className="text-sm text-muted p-4">No open positions.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted">
          <tr className="border-b border-line">
            <Th left>{by === "trader" ? "Trader" : "Coin"}</Th>
            <Th left>Side</Th>
            <Th>Size</Th>
            <Th>Entry</Th>
            <Th>Mark</Th>
            <Th>uPnL</Th>
            <Th>ROE</Th>
            <Th>Lev</Th>
            <Th>Liq. price</Th>
            <Th>Opened</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={`${p.address}-${p.coin}`} className="border-b border-line/60 hover:bg-surface-2">
              <td className="px-3 py-2 whitespace-nowrap">
                {by === "trader" ? (
                  <TraderLink address={p.address} className="hover:underline">
                    <TraderTag rank={p.rank} source={p.source} />{traderName(p)}
                  </TraderLink>
                ) : (
                  <Link href={`/app/coin/${encodeURIComponent(p.coin)}`} className="font-semibold hover:underline"><CoinName coin={p.coin} size="sm" /></Link>
                )}
              </td>
              <td className="px-3 py-2"><Side szi={p.szi} /></td>
              <Td>{usd(p.position_value)}</Td>
              <Td>{price(p.entry_px)}</Td>
              <Td>{price(p.mark_px)}</Td>
              <Td>{signedUsd(p.upnl)}</Td>
              <Td>{pct(p.roe)}</Td>
              <Td>{p.leverage}x {p.lev_type === "isolated" ? <span className="text-muted">iso</span> : null}</Td>
              <Td muted={p.liq_px === null}>{price(p.liq_px)}</Td>
              <Td muted>{p.opened_at ? ago(p.opened_at, now)
                : p.opened_before ? <span title="Opened before the oldest trade we can see">over {ago(p.opened_before, now)}</span>
                : "checking…"}</Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
