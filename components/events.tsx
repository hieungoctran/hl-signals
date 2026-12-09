import Link from "next/link";
import { CoinName } from "@/components/coin";
import type { EventRow } from "@/lib/queries";
import { ago, price, traderName, usd } from "@/lib/format";
import { TraderTag } from "./positions-table";

const VERB: Record<string, string> = {
  open: "opened", close: "closed", increase: "added to", decrease: "trimmed", flip: "flipped to",
};

function sideOf(e: EventRow): "long" | "short" {
  // For a close the side is the one being closed; otherwise the resulting side.
  const s = e.kind === "close" ? e.old_szi : e.new_szi;
  return s > 0 ? "long" : "short";
}

export function EventFeed({ events, now, showCoin = true, showTrader = true }: {
  events: EventRow[]; now: number; showCoin?: boolean; showTrader?: boolean;
}) {
  if (!events.length) {
    return <p className="text-sm text-muted p-4">No position changes yet. Changes show up here as top traders open, add, trim or close.</p>;
  }
  return (
    <ul className="divide-y divide-line">
      {events.map((e) => {
        const side = sideOf(e);
        return (
          <li key={e.id} className="px-4 py-2.5 text-sm flex gap-3">
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${side === "long" ? "bg-long" : "bg-short"}`} />
            <div className="min-w-0 flex-1">
              <div className="truncate">
                {showTrader && (
                  <Link href={`/app/trader/${e.address}`} className="hover:underline">
                    <TraderTag rank={e.rank} source={e.source} />{traderName(e)}
                  </Link>
                )}{" "}
                <span className="text-muted">{VERB[e.kind] ?? e.kind}</span>{" "}
                <span className="font-medium">{side.toUpperCase()}</span>
                {showCoin && <> <Link href={`/app/coin/${encodeURIComponent(e.coin)}`} className="font-semibold hover:underline"><CoinName coin={e.coin} size="xs" /></Link></>}
              </div>
              <div className="num text-xs text-muted">
                {usd(e.ntl)} @ {price(e.px)} · {ago(e.ts, now)}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
