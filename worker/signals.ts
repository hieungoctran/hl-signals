// Signal rules, shared by the live worker and the backtest so both judge the same way.

export type Market = "crypto" | "stocks";

export type Params = {
  enter: number;        // open when |consensus| reaches this (0..1)
  exit: number;         // close when |consensus| falls below this, or flips side
  minTraders: number;   // need at least this many top traders in the coin
  /** Judge each coin against the market-wide mean consensus instead of against zero. */
  relative?: boolean;
};

/** Stable id for a backtest setting, shared by the backtest and the web app. */
export function runId(market: Market, p: Params): string {
  return `bt:${market}:${p.relative ? "rel" : "abs"}:e${Math.round(p.enter * 100)}:m${p.minTraders}`;
}

/** Defaults used for live signals. Tuned with `npm run backtest`. */
export const LIVE_PARAMS: Record<Market, Params> = {
  crypto: { enter: 0.5, exit: 0.2, minTraders: 8 },
  stocks: { enter: 0.5, exit: 0.2, minTraders: 5 },
};

export const HORIZONS = [1, 4, 24] as const; // hours

export function marketOf(coin: string): Market | null {
  if (coin.startsWith("xyz:")) return "stocks";
  if (coin.includes(":") || coin.startsWith("@")) return null; // other dexes / spot: not followed
  return "crypto";
}

/** Score-weighted consensus of the traders positioned in one coin at one moment. */
export type Agg = { traders: number; bias: number; long: number; short: number; px: number };

export type Open = { side: 1 | -1; openedAt: number; openPx: number; openBias: number; traders: number; agree: number; peak: number };

/** Advance one coin's signal state by one observation. Returns what happened. */
export function step(open: Open | null, a: Agg | null, p: Params, ts: number):
  { open: Open | null; opened?: Open; closed?: { sig: Open; reason: string } } {
  if (open) {
    if (!a || a.traders < Math.ceil(p.minTraders * 0.6)) return { open: null, closed: { sig: open, reason: "traders left" } };
    if (Math.sign(a.bias) !== open.side) return { open: null, closed: { sig: open, reason: "flipped" } };
    if (Math.abs(a.bias) < p.exit) return { open: null, closed: { sig: open, reason: "consensus faded" } };
    open.peak = Math.max(open.peak, Math.abs(a.bias));
    return { open };
  }
  if (a && a.traders >= p.minTraders && Math.abs(a.bias) >= p.enter && a.px > 0) {
    const side = a.bias > 0 ? 1 : -1;
    const sig: Open = {
      side, openedAt: ts, openPx: a.px, openBias: a.bias, traders: a.traders,
      agree: side > 0 ? a.long : a.short, peak: Math.abs(a.bias),
    };
    return { open: sig, opened: sig };
  }
  return { open: null };
}

/** Return in the signal's direction. */
export const signedReturn = (side: number, from: number, to: number) => side * (to / from - 1);
