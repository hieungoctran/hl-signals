import Link from "next/link";
import { CoinName } from "@/components/coin";
import type { EventRow } from "@/lib/queries";
import { ago, price, traderName, usd } from "@/lib/format";
import { TraderTag } from "./positions-table";
import { TraderLink } from "./trader-link";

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
              {/* What happened first — coin, action, size — so it never gets cut off; who did it goes below. */}
              <div className="flex min-w-0 items-center gap-1.5">
                {showCoin && (
                  <Link href={`/app/coin/${encodeURIComponent(e.coin)}`} className="shrink-0 font-semibold hover:underline">
                    <CoinName coin={e.coin} size="xs" />
                  </Link>
                )}
                <span className="truncate">
                  <span className="text-muted">{VERB[e.kind] ?? e.kind}</span>{" "}
                  <span className={`font-semibold ${side === "long" ? "text-long" : "text-short"}`}>{side.toUpperCase()}</span>
                </span>
                <span className="num ml-auto shrink-0 pl-2 font-medium">{usd(e.ntl)}</span>
              </div>
              <div className="num truncate text-xs text-muted">
                {showTrader && (
                  <><TraderLink address={e.address} className="font-sans hover:text-fg hover:underline">
                    <TraderTag rank={e.rank} source={e.source} />{traderName(e)}
                  </TraderLink> · </>
                )}
                @ {price(e.px)} · {ago(e.ts, now)}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
