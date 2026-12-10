// "Defended dip" entry setups, shared by the live worker and the backtest so both judge alike.
//
// Idea: when most top traders on one side are underwater (price went against them), the market is
// offering a better price than they got. We don't jump in right away: first we check they are
// defending the position (adding, not cutting) and that price has stopped moving against them.
// Only then do we suggest an entry, with a stop below the recent extreme and a target at the
// crowd's average entry (their break-even).
import type { Market } from "./signals.ts";

export type SetupParams = {
  minTraders: number;   // top traders on the crowd's side
  minBias: number;      // weighted consensus toward that side (0..1)
  dipK: number;         // price past the crowd's avg entry by at least dipK × daily volatility
  minUnder: number;     // share of the crowd (with a known entry) that is underwater
  reactH: number;       // hours of reaction to look at (adds vs cuts)
  stabilizeH: number;   // no new extreme in the last N hours
  lowH: number;         // window for the recent extreme (stop reference)
  stopBufK: number;     // stop buffer beyond the extreme, × daily volatility
  minRR: number;        // reward/risk to the target
  targetFrac: number;   // target sits this far from price to the crowd's avg entry (1 = their break-even)
  maxRR: number;        // ...but never more than this many R away (0 = no cap)
  expiryH: number;      // a trade that hits neither target nor stop is closed after this (0 = never)
  watchH: number;       // drop a "watching" setup that never triggers after this
};

// Best settings in the first backtest (7 days, in-sample) — still being proven live.
// Target: 85% of the way to the crowd's break-even, capped where 90% of top traders' profit-taking
// had already happened (Dec 2026 fills: crypto ~3.3R, stocks ~2.7R; rounded down).
export const LIVE_SETUP_PARAMS: Record<Market, SetupParams> = {
// Dec 10: stocks need 50% underwater (was 70%), no 48h expiry, and entry also allowed right at a fresh extreme.
  crypto: { minTraders: 5, minBias: 0.5, dipK: 0.25, minUnder: 0.5, reactH: 6, stabilizeH: 2, lowH: 12, stopBufK: 0.25, minRR: 1.5, targetFrac: 0.85, maxRR: 3, expiryH: 0, watchH: 24 },
  stocks: { minTraders: 3, minBias: 0.5, dipK: 0.25, minUnder: 0.5, reactH: 6, stabilizeH: 2, lowH: 12, stopBufK: 0.25, minRR: 1.5, targetFrac: 0.85, maxRR: 2.5, expiryH: 0, watchH: 24 },
};

/** Settings scored side by side in the background, to compare on real data. */
export const SHADOW_SETUP_PARAMS: { market: Market; p: SetupParams }[] = [
  { market: "crypto", p: LIVE_SETUP_PARAMS.crypto },
  { market: "crypto", p: { ...LIVE_SETUP_PARAMS.crypto, minUnder: 0.7 } },
  { market: "crypto", p: { ...LIVE_SETUP_PARAMS.crypto, minTraders: 8 } },
  { market: "stocks", p: LIVE_SETUP_PARAMS.stocks },
  { market: "stocks", p: { ...LIVE_SETUP_PARAMS.stocks, minUnder: 0.7 } }, // the old live setting: keeps its open trades managed
  { market: "stocks", p: { ...LIVE_SETUP_PARAMS.stocks, minTraders: 5 } },
];

/** What we know about one coin at one moment, seen from the crowd's side. */
export type CoinState = {
  side: 1 | -1;              // the crowd's side
  traders: number;           // traders on that side
  bias: number;              // weighted consensus, signed
  crowdEntry: number | null; // size-weighted average entry of the crowd (known entries only)
  entryKnown: number;        // share of the crowd whose entry we know
  underwater: number;        // share of those that are losing
  adders: number;            // crowd traders that added during the reaction window
  cutters: number;           // crowd traders that cut or closed during the window
  sizeChange: number;        // crowd's total size now vs window start, -0.2 = shrank 20%
  addPx: number | null;      // volume-weighted price of those adds
  px: number;                // current price
  extreme: number;           // lowest (long) / highest (short) price over lowH hours
  extremeAgeH: number;       // hours since that extreme was printed
  volDaily: number;          // daily volatility as a fraction (e.g. 0.04 = 4%)
};

export type TradePlan = { entry: number; entryLo: number; entryHi: number; stop: number; target: number; rr: number };

/** Price is past the crowd's entry by enough, and most of them are losing. */
export function inPain(s: CoinState, p: SetupParams): boolean {
  if (s.traders < p.minTraders || s.side * s.bias < p.minBias || s.crowdEntry === null || s.entryKnown < 0.5) return false;
  const dip = s.side * (s.crowdEntry - s.px) / s.crowdEntry; // >0 when price went against the crowd
  return dip >= p.dipK * s.volDaily && s.underwater >= p.minUnder;
}

/** They are holding or adding, not running. */
export const defended = (s: CoinState) => s.adders >= 1 && s.adders >= s.cutters && s.sizeChange > -0.1;

/** They are bailing out: the setup no longer stands. */
export const capitulating = (s: CoinState) => s.cutters > s.adders && s.sizeChange < -0.25;

/** Price stopped making new extremes against the crowd. */
export const stabilized = (s: CoinState, p: SetupParams) => s.extremeAgeH >= p.stabilizeH;

/** Confluence: price is printing the extreme right now (a fresh low when buying, a fresh high when selling). */
export const atExtreme = (s: CoinState) => s.extremeAgeH <= 1;

export function tradePlan(s: CoinState, p: SetupParams): TradePlan | null {
  if (s.crowdEntry === null) return null;
  const buf = p.stopBufK * s.volDaily * s.px;
  const stop = s.extreme - s.side * buf;
  // Short of the crowd's break-even: price often stalls just before it, as they close at cost.
  const risk = s.side * (s.px - stop);
  let target = s.px + p.targetFrac * (s.crowdEntry - s.px);
  if (p.maxRR > 0 && risk > 0 && s.side * (target - s.px) > p.maxRR * risk) target = s.px + s.side * p.maxRR * risk;
  const reward = s.side * (target - s.px);
  if (risk <= 0 || reward <= 0) return null;
  const add = s.addPx ?? s.px;
  return {
    entry: s.px,
    entryLo: Math.min(s.px, add), entryHi: Math.max(s.px, add),
    stop, target, rr: reward / risk,
  };
}

export type SetupState = "watching" | "entry";
export type Step =
  | { action: "none" }
  | { action: "watch" }
  | { action: "enter"; plan: TradePlan }
  | { action: "drop"; reason: "recovered" | "crowd left" | "capitulated" | "timed out" };

/** One evaluation of the state machine for a coin that is idle (null) or being watched. */
export function step(state: { since: number } | null, s: CoinState | null, p: SetupParams, now: number): Step {
  if (!state) return s && inPain(s, p) && !capitulating(s) ? { action: "watch" } : { action: "none" };
  if (!s || s.traders < Math.ceil(p.minTraders * 0.6)) return { action: "drop", reason: "crowd left" };
  if (capitulating(s)) return { action: "drop", reason: "capitulated" };
  if (s.crowdEntry !== null && s.side * (s.crowdEntry - s.px) <= 0) return { action: "drop", reason: "recovered" };
  if (now - state.since > p.watchH * 3_600_000) return { action: "drop", reason: "timed out" };
  if (defended(s) && (stabilized(s, p) || atExtreme(s))) {
    const plan = tradePlan(s, p);
    if (plan && plan.rr >= p.minRR) return { action: "enter", plan };
  }
  return { action: "none" };
}

export type Outcome = "hit_target" | "hit_stop";

/** Did a price bar reach the stop or the target? If both, assume the stop (conservative). */
export function checkExit(side: 1 | -1, plan: TradePlan, high: number, low: number): Outcome | null {
  const stopHit = side > 0 ? low <= plan.stop : high >= plan.stop;
  const targetHit = side > 0 ? high >= plan.target : low <= plan.target;
  if (stopHit) return "hit_stop";
  if (targetHit) return "hit_target";
  return null;
}

export const setupId = (market: Market, p: SetupParams) =>
  `setup:${market}:m${p.minTraders}:d${p.dipK}:u${p.minUnder}:r${p.reactH}`;
