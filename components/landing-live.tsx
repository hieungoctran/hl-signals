"use client";
import { AppLink } from "@/components/account";
import { CoinName } from "@/components/coin";
import { useState } from "react";
import { useLive } from "@/components/live";
import { SignalCard, SidePill, pickSignals } from "@/components/signal-card";
import { Pills } from "@/components/ui";
import type { CoinRow, EventRow, Market, Status } from "@/lib/queries";
import { ago, traderName, usd } from "@/lib/format";

type Overview = { status: Status; coins: CoinRow[]; events: EventRow[] };

const VERB: Record<string, string> = {
  open: "opened", close: "closed", increase: "added to", decrease: "trimmed", flip: "flipped to",
};

/** "Live · following 217 top wallets" pill for the hero. */
export function LiveBadge() {
  const { data } = useLive<Overview>("/api/overview?market=crypto", 30_000);
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-sm font-medium shadow-sm">
      <span className="h-2 w-2 animate-pulse rounded-full bg-brand" />
      Live · following {data ? data.status.tracked : "200+"} top Hyperliquid wallets
    </span>
  );
}

/** Hero visual: the strongest live signal, with the latest moves floating around it. */
export function HeroVisual() {
  const { data, now } = useLive<Overview>("/api/overview?market=crypto", 15_000);
  const top = data ? pickSignals(data.coins, 8, 1)[0] : undefined;
  const moves = data?.events.slice(0, 2) ?? [];
  const book = data?.coins.reduce((s, c) => s + c.long_ntl + c.short_ntl, 0);

  return (
    <div className="relative mx-auto w-full max-w-md py-20">
      <div className="absolute inset-x-0 inset-y-8 -z-10 rounded-[2.5rem] bg-gradient-to-br from-brand-soft via-surface to-long/10" />
      <div className="rotate-[-1deg] px-4">
        {top ? <SignalCard c={top} /> : <div className="card h-56 animate-pulse" />}
      </div>

      {moves[0] && <MoveChip e={moves[0]} now={now} className="-left-4 top-0 rotate-[1.5deg]" />}
      {moves[1] && <MoveChip e={moves[1]} now={now} className="-right-4 bottom-0 rotate-[-1.5deg]" />}

      <div className="card absolute -right-4 top-1 hidden px-3.5 py-2.5 sm:block">
        <div className="text-[11px] text-muted">Positions watched</div>
        <div className="num text-base font-bold">{book ? usd(book, 2) : "—"}</div>
      </div>
    </div>
  );
}

function MoveChip({ e, now, className }: { e: EventRow; now: number; className: string }) {
  const side = (e.kind === "close" ? e.old_szi : e.new_szi) > 0 ? "long" : "short";
  return (
    <div className={`card absolute hidden max-w-[260px] px-3.5 py-2.5 sm:block ${className}`}>
      <div className="flex items-center gap-2 text-[11px] text-muted">
        <span className="font-semibold text-fg">{e.rank ? `#${e.rank} ` : ""}{traderName(e)}</span> · {ago(e.ts, now)}
      </div>
      <div className="mt-0.5 flex items-center gap-1.5 text-sm">
        <span className="text-muted">{VERB[e.kind]}</span>
        <SidePill side={side} size="sm" />
        <CoinName coin={e.coin} size="xs" className="font-bold" />
        <span className="num text-muted">{usd(e.ntl)}</span>
      </div>
    </div>
  );
}

/** Tabbed live signals block (Crypto / US Stocks). */
export function LiveSignals() {
  const [market, setMarket] = useState<Market>("crypto");
  const { data } = useLive<Overview>(`/api/overview?market=${market}`, 15_000);
  const signals = data ? pickSignals(data.coins, market === "stocks" ? 5 : 8, 20) : [];
  // One "lap" must be wider than the screen for a seamless loop: repeat short lists.
  const lap = signals.length ? Array.from({ length: Math.ceil(8 / signals.length) }, () => signals).flat() : [];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Pills value={market} onChange={setMarket}
          options={[{ id: "crypto", label: "Crypto" }, { id: "stocks", label: "US Stocks" }]} />
        {data && signals.length > 0 && (
          <span className="text-xs text-muted">{signals.length} {market === "stocks" ? "tickers" : "coins"} with a clear signal · hover to pause</span>
        )}
      </div>
      {!data && (
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {[0, 1, 2].map((i) => <div key={i} className="card h-56 animate-pulse" />)}
        </div>
      )}
      {data && signals.length > 0 && (
        <div className="marquee mt-6 -mx-2 py-2">
          {/* Two identical laps; the track slides left by one lap, then starts over. */}
          <div className="marquee-track" key={market} style={{ animationDuration: `${lap.length * 6}s` }}>
            {[0, 1].map((copy) => (
              <div key={copy} className="flex shrink-0 gap-4 pr-4" aria-hidden={copy === 1 || undefined}>
                {lap.map((c, i) => (
                  <div key={`${c.coin}-${i}`} className="w-[360px] shrink-0 [&>*]:h-full"><SignalCard c={c} /></div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
      {data && !signals.length && (
        <div className="card mt-6 p-6 text-sm text-muted">
          Top traders are split on every {market === "stocks" ? "ticker" : "coin"} right now — no clear signal. That happens; we only call it when they agree.
        </div>
      )}
      <AppLink href={market === "stocks" ? "/app/stocks" : "/app"} className="mt-5 inline-block text-sm font-semibold text-brand hover:underline"
        signedOut={<>Sign up to see every {market === "stocks" ? "ticker" : "coin"} →</>}>
        See every {market === "stocks" ? "ticker" : "coin"} in the dashboard →
      </AppLink>
    </div>
  );
}
