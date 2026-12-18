// "Fresh agreement" rules, one per market: what the Alerts page shows (since Dec 10, 2026). Found in the Dec 10
// backtest (backtest-report.md): the signal is strong when top traders have JUST opened positions in the same
// direction, not when they sit on old ones.
//
//   crypto  ≥8 traders from the top 25% by score hold the coin, their consensus ≥0.5, and ≥2 traders opened
//           (or flipped into) a position within the last 12h, those fresh positions agreeing ≥0.9 on that side.
//           At most 5 crypto trades open on one side at a time.
//   stocks  ≥3 traders hold the ticker, consensus ≥0.5, ≥2 fresh positions (24h) agreeing ≥0.5 on that side.
//
// Exit: take profit at +0.5 × daily volatility, stop at −1 × daily volatility, or at the market after 72h.
// Trades go to the `setups` table (params_id = the rule id), so the Alerts page and its history read them as is.
// Run `npm run fresh:report` to see how they do.
import type { DatabaseSync } from "node:sqlite";
import { marketOf, type Market } from "./signals.ts";

const HOUR = 3_600_000;
const COOLDOWN_H = 12;
/** After a trade on a coin closes (basket take-profit included), the rule enters it again only on a new signal:
 * at least this many positions on its side opened after the close. A signal still standing from before does not count. */
export const REENTRY_NEW = 3;
/** Basket take-profit: when the open Alerts trades add up to this many R, all of them are closed at market.
 * 0 = off: each trade runs to its own exit (off on Dec 11, 2026 to test closing trades one by one; back on at 3 the same day). */
export const BASKET_R = 3;

/** Admin trust dip, per wallet (Dec 13, 2026, from each wallet's 14-day stock trades): enter when its position is down
 * pct or more (no upper limit since Dec 13, 2026: a deeper loss is entered too). A trusted wallet not listed here uses
 * the rule's own trustDip (2%). */
export const TRUST_DIP_WALLETS: Record<string, { pct: number; maxPct?: number }> = {
  "0xac142fee46f8dacbfef23e1e41d79f1f7233487e": { pct: 0.03 }, // NVDA: dips under 3% are noise for it
  "0xa26b1dbe4890fb19d1b94e35bc7f612ecb892f4a": { pct: 0.015 }, // ANT: most orders dip under 0.3%; at -1.5% all 6 hit +1%
  "0x11eee2e0a613af4f636e23ff295e2dac6a191d1d": { pct: 0.05 }, // NEAR shorts: early, median dip -5%; at -5% all 7 hit +1%
};

/** Coins the Alerts rules never enter (Dec 14, 2026: BTC, at the owner's request). Watching Pro Trade still shows them. */
export const BLOCKED_COINS = new Set(["BTC"]);
/**
 * The automatic Alerts rules (top5 and trust dip) skip a coin moving less than this a day (daily volatility at entry).
 * Dec 18, 2026: under 2% (indices, big stocks) the +1% / 0.5R target took 10h+ on average, 58% reached it and most
 * breakevens and manual closes came from there; a smaller target did not help (those trades never got half a day's move).
 * Admin Pick is not limited.
 */
export const MIN_VOL = 0.02;
/** Breakeven exit (Dec 14, 2026): a trade held this long that is under water is armed; once armed, it closes at its
 * entry price as soon as the price gets back there (outcome "breakeven"). Open trades included. */
export const BREAKEVEN_AFTER_H = 8;

export type FreshRule = {
  id: string; market: Market;
  topOnly: boolean;      // count only traders in the top 25% by score
  /** No stop: held until the target or a basket close (every stocks rule has none since Dec 12, 2026). */
  noStop?: boolean;
  minFill?: number;      // count only traders whose shown score (fill score, 0–1) is at least this
  minTraders: number;    // traders in the coin (either side) among those counted
  minBias: number;       // their score-weighted consensus
  freshH: number;        // a position is fresh if it was opened or flipped this recently
  minFresh: number;      // fresh positions needed
  minFreshBias: number;  // their score-weighted consensus must be at least this, on our side
  maxSameSide: number;   // at most this many of the rule's trades open on one side at once (0 = no cap)
  /** Buy cheaper than the crowd: don't enter at the signal; wait up to waitH for the price to be k × daily vol
   * worse than the fresh traders' average entry, and drop it if they are cancelK × vol in profit first. */
  dip?: { k: number; waitH: number; cancelK: number };
  /** Traders underwater: instead of fresh agreement, at least n counted traders on our side are each down pct or more
   * from their own entry (price moved against them). minFresh/minFreshBias are not used then. */
  underwater?: { n: number; pct: number; minScore: number };
  /** More than this share of the counted traders (by head count) must hold our side. */
  crowdShare?: number; // minScore: only traders whose shown score (fill score, 0–1) is at least this count
  /** A group just went in: at least n traders opened or flipped here within h hours (per person), at least share of
   * those recent entrants on one side, and their median profit from their own entry at most tolVol × daily vol.
   * Replaces the counts above (minTraders, minBias, fresh*). */
  recent?: { h: number; n: number; share: number; tolVol: number };
  /** Retired: no new signals or watch rows; its open trades still run to their exits. */
  off?: boolean;
  /** Admin trust: no consensus check; every new position an admin-trusted wallet opens or flips is entered
   * (meta.admin_trust, see worker/admin-trust.ts), and the trade closes when that wallet closes or flips. */
  trust?: boolean;
  /** Admin trust dip: enter on the side an admin-trusted wallet holds once that position is down pct or more from the
   * wallet's own average entry. After a close, the wallet must come back to half that loss before the coin is entered again. */
  trustDip?: { pct: number; maxPct?: number };
  /** Admin pick: entered only when an admin picks a Watching Pro Trade row (pickTrade), never by the rules. */
  pick?: boolean; // maxPct: not deeper than this (a dip, not a position already deep in loss)
  /** Target exit: take profit at +tpK × vol or at +tpPct of the price, whichever is nearer. */
  tpPct?: number;
  /** Only these sides are entered (1 long, -1 short). A signal on another side is only shown in Watching Pro Trade. */
  sides?: number[];
  tpK: number; slK: number;
  maxH: number;          // 0 = no time limit
  /** target: all out at +tpK (R:R tpK/slK). ladder: no target; at +1R the stop locks +0.5R, then +0.5R per 0.5R. */
  exit: "target" | "ladder";
};

/** The profit-lock ladder, in R (R = the first stop's distance). */
export const LADDER = { start: 1, step: 0.5, gap: 0.5 };
/** Stop (in R) the ladder allows after the best price reached peakR: −1 until +1R, then locks in 0.5R steps. */
/** A Watching Pro Trade row for a side the rule does not enter (marked in its ctx JSON). */
export const WATCH_ONLY = "\"watchOnly\":true";
const isWatchOnly = (ctx: string | null) => !!ctx && ctx.includes(WATCH_ONLY);

export const ladderStop = (peakR: number) =>
  peakR < LADDER.start ? -1 : LADDER.start + Math.floor((peakR - LADDER.start) / LADDER.step + 1e-9) * LADDER.step - LADDER.gap;

export const FRESH_RULES: FreshRule[] = [
  // Tightened Dec 10, 2026 (docs/signal-rules.md): crypto fresh window 24h → 12h and the fresh group nearly unanimous;
  // stocks' fresh group must agree ≥0.5; at most 5 crypto trades open on one side.
  // Waiting for a dip (dip: { k: 0.25, waitH: 12, cancelK: 0.5 }) is switched off for now: crypto enters at the signal.
  // Crypto from Dec 13, 2026: 5+ traders opened the same side within 4h (6+ in 2h until Dec 11 afternoon, then 4+ in 2h, then 4+ in 4h) (80%+ of those who went in), most of them at
  // break-even or losing (median at most +0.1 vol). Short only; ladder exit; no cap on open trades.
  // Off since Dec 13, 2026: no new trades; open ones run to their exits.
  { id: "fresh:crypto:v2", off: true, market: "crypto", topOnly: false, minTraders: 0, minBias: 0, freshH: 2, minFresh: 0, minFreshBias: 0, maxSameSide: 0,
    recent: { h: 4, n: 5, share: 0.8, tolVol: 0.1 }, tpK: 0.5, slK: 1, maxH: 0, exit: "ladder", sides: [-1] },
  // Crypto from Dec 13, 2026: the stocks rule on crypto. The crowd is the followed traders with a shown score of 80+
  // holding the coin (more than 10); more than half of them (by head count) on one side, and on that side a trader rated
  // 95+ is down 10% or more from their entry. Long or short; like stocks: +0.5R target, no stop (held to watch).
  { id: "fresh:crypto:top5", noStop: true, market: "crypto", topOnly: false, minFill: 0.8, minTraders: 11, minBias: 0, crowdShare: 0.5, freshH: 24, minFresh: 0, minFreshBias: 0, maxSameSide: 0,
    underwater: { n: 1, pct: 0.1, minScore: 0.95 }, tpK: 0.5, tpPct: 0.01, slK: 1, maxH: 0, exit: "target" },
  // Admin trust dip (Dec 13, 2026): an admin-trusted wallet's position is down 2%+ (per-wallet threshold) from its own entry: enter its side,
  // take profit at +1%, no stop. Every coin of every trusted wallet.
  { id: "fresh:crypto:trustdip", trustDip: { pct: 0.02 }, noStop: true, market: "crypto", topOnly: false, minTraders: 0, minBias: 0, freshH: 0,
    minFresh: 0, minFreshBias: 0, maxSameSide: 0, tpK: 99, tpPct: 0.01, slK: 1, maxH: 0, exit: "target" },
  { id: "fresh:stocks:trustdip", trustDip: { pct: 0.02 }, noStop: true, market: "stocks", topOnly: false, minTraders: 0, minBias: 0, freshH: 0,
    minFresh: 0, minFreshBias: 0, maxSameSide: 0, tpK: 99, tpPct: 0.01, slK: 1, maxH: 0, exit: "target" },
  // Admin pick (Dec 14, 2026): an admin picks a ★ row in Watching Pro Trade; entered at market on the top trader's side,
  // take profit at +1%, no stop (breakeven exit and basket TP apply).
  { id: "fresh:crypto:pick", pick: true, noStop: true, market: "crypto", topOnly: false, minTraders: 0, minBias: 0, freshH: 0,
    minFresh: 0, minFreshBias: 0, maxSameSide: 0, tpK: 99, tpPct: 0.01, slK: 1, maxH: 0, exit: "target" },
  { id: "fresh:stocks:pick", pick: true, noStop: true, market: "stocks", topOnly: false, minTraders: 0, minBias: 0, freshH: 0,
    minFresh: 0, minFreshBias: 0, maxSameSide: 0, tpK: 99, tpPct: 0.01, slK: 1, maxH: 0, exit: "target" },
  // Admin trust wallets (Dec 11, 2026): long or short, crypto on the ladder, stocks at +0.5R (no stop).
  // Both are off since Dec 13, 2026 (one wallet alone was too thin a reason): no new trades.
  { id: "fresh:crypto:trust", off: true, trust: true, market: "crypto", topOnly: false, minTraders: 0, minBias: 0, freshH: 0, minFresh: 0, minFreshBias: 0,
    maxSameSide: 0, tpK: 0.5, slK: 1, maxH: 0, exit: "ladder" },
  { id: "fresh:stocks:trust", off: true, trust: true, market: "stocks", topOnly: false, minTraders: 0, minBias: 0, freshH: 0, minFresh: 0, minFreshBias: 0,
    maxSameSide: 0, tpK: 0.5, slK: 1, maxH: 0, exit: "target" },
  // Retired Dec 11, 2026 (replaced by v2): open trades run to their exits.
  { id: "fresh:crypto:v1", off: true, market: "crypto", topOnly: true, minTraders: 8, minBias: 0.5, freshH: 12, minFresh: 2, minFreshBias: 0.9, maxSameSide: 8, tpK: 0.5, slK: 1, maxH: 0, exit: "ladder",
    sides: [-1] }, // Short only since Dec 11, 2026: Long signals are watched, not entered
  // Stocks, the one stocks rule (Dec 11, 2026): the crowd is the followed traders with a shown score of 80+ holding the
  // stock (more than 10 since Dec 12, 2026; was 3); more than half of them (by head count) on one side, and on that side a trader rated 95+ is down
  // 10% or more from their entry (5% until Dec 12, 2026). +0.5R target, no stop.
  { id: "fresh:stocks:top5", market: "stocks", topOnly: false, minFill: 0.8, minTraders: 11, minBias: 0, crowdShare: 0.5, freshH: 24, minFresh: 0, minFreshBias: 0, maxSameSide: 0,
    underwater: { n: 1, pct: 0.1, minScore: 0.95 }, tpK: 0.5, slK: 1, maxH: 0, exit: "target" },
  // Retired Dec 11, 2026 (replaced by top5): 3+ traders rated 95+ each down 3%+, any side. Open trades run to their exits.
  { id: "fresh:stocks:dip", off: true, market: "stocks", topOnly: false, minTraders: 3, minBias: 0, freshH: 24, minFresh: 0, minFreshBias: 0, maxSameSide: 0,
    underwater: { n: 3, pct: 0.03, minScore: 0.95 }, tpK: 0.5, slK: 1, maxH: 0, exit: "target" },
  // Counted traders (holding the stock, and the consensus among them) must have a shown score of 95+ (Dec 11, 2026).
  // Retired Dec 11, 2026 (merged into top5). Open trades run to their exits.
  { id: "fresh:stocks:v1", off: true, market: "stocks", topOnly: false, minFill: 0.95, minTraders: 3, minBias: 0.5, freshH: 24, minFresh: 2, minFreshBias: 0.5, maxSameSide: 0, tpK: 0.5, slK: 1, maxH: 0, exit: "target" }, // no time limit since Dec 11, 2026 (was 72h)
];

/**
 * Shadow rule (not shown): a trader scoring 90+ opens or flips a crypto position (a new star_watch row), and the
 * coin already moved their way over the last 4h. TP and stop both at 0.5 × daily volatility, 72h max.
 * Backtest (Dec 10): 73% win vs ~49% for random entries with the same exits, but only 22 trades and 82% / 64%
 * in the two halves, so it runs hidden until live data says more.
 */
export const STAR_RULE = { id: "star:crypto:v1", market: "crypto" as Market, momH: 4, tpK: 0.5, slK: 0.5, maxH: 72, exit: "target" as const };

/** stop0: the first stop, kept while a ladder trade's stop moves up (R is measured from it). */
/** Stop and target for a new trade at px. Ladder trades show the first rung (+1R) as their target. */
function levels(rule: FreshRule, side: number, px: number, vol: number) {
  const stop = px * (1 - side * rule.slK * vol);
  const tp = Math.min(rule.tpK * vol, rule.tpPct ?? Infinity); // the nearer of +tpK R and +tpPct
  const target = rule.exit === "ladder" ? px * (1 + side * LADDER.start * rule.slK * vol) : px * (1 + side * tp);
  return { stop, target, rr: rule.exit === "ladder" ? LADDER.start : tp / (rule.slK * vol) };
}

export function ensureFreshColumns(db: DatabaseSync) {
  const cols = (db.prepare("PRAGMA table_info(setups)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("stop0")) db.exec("ALTER TABLE setups ADD COLUMN stop0 REAL");
  if (!cols.includes("ctx")) db.exec("ALTER TABLE setups ADD COLUMN ctx TEXT"); // JSON EntryContext, for the daily report
}

/** What the market and the crowd looked like when a trade was opened (worker/daily-report.ts groups trades by it). */
export type EntryContext = {
  hourVN: number;                              // 0–23, Vietnam time
  btc4: number | null; btc24: number | null;   // BTC return over the last 4h / 24h
  coin4: number | null; coin24: number | null; // this coin's return over the last 4h / 24h
  vol: number;                                 // daily volatility used for the stop
  funding: number | null;                      // hourly funding rate
  traders: number; bias: number;               // traders counted and their weighted consensus
  fresh: number;                               // fresh positions agreeing
  avgScore: number | null; avgTrust: number | null; // of the counted traders
};

function entryContext(db: DatabaseSync, coin: string, now: number, vol: number,
  crowd: { score: number; trust: number | null }[], bias: number, fresh: number): EntryContext {
  const pxAt = db.prepare("SELECT px FROM price_hist WHERE coin = ? AND ts <= ? ORDER BY ts DESC LIMIT 1");
  const mark = db.prepare("SELECT mark_px, funding FROM prices WHERE coin = ?");
  const ret = (c: string, h: number) => {
    const cur = (mark.get(c) as { mark_px: number } | undefined)?.mark_px;
    const then = (pxAt.get(c, now - h * HOUR) as { px: number } | undefined)?.px;
    return cur && then ? cur / then - 1 : null;
  };
  const trusts = crowd.map((q) => q.trust).filter((t): t is number => t !== null);
  return {
    hourVN: (new Date(now).getUTCHours() + 7) % 24,
    btc4: ret("BTC", 4), btc24: ret("BTC", 24), coin4: ret(coin, 4), coin24: ret(coin, 24), vol,
    funding: (mark.get(coin) as { funding: number | null } | undefined)?.funding ?? null,
    traders: crowd.length, bias, fresh,
    avgScore: crowd.length ? crowd.reduce((a, q) => a + q.score, 0) / crowd.length : null,
    avgTrust: trusts.length ? trusts.reduce((a, t) => a + t, 0) / trusts.length : null,
  };
}

/** One-time wipe of the Alerts data before the switch to these rules (Dec 10, 2026). Signals are not touched. */
export function resetAlertsOnce(db: DatabaseSync, log: (...a: unknown[]) => void) {
  const KEY = "alerts_reset_2026_12_10";
  if (db.prepare("SELECT 1 FROM meta WHERE key=?").get(KEY)) return;
  db.exec("BEGIN");
  try {
    db.exec("DELETE FROM setups");
    db.exec("DELETE FROM star_watch");
    db.exec("DROP TABLE IF EXISTS fresh_trades"); // the short-lived shadow table: now the rules write to setups
    // "Just opened" times recorded before the rejoin fix can be fake: only opens seen from now on count.
    db.exec("UPDATE positions SET opened_at = NULL");
    db.prepare("INSERT INTO meta(key,value) VALUES(?,?)").run(KEY, String(Date.now()));
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  log("alerts reset: setups, star watch and opened_at cleared");
}

/**
 * Dec 11, 2026, once: the closed Alerts trades are removed from the record, except the latest DELL Short. Open trades
 * stay. Each removed trade leaves its coin, rule, entry and close times in alerts_closes, so the 12h wait and the
 * re-entry rule (3 new positions after a close) still see it: removing the record changes nothing about what enters next.
 */
export function clearClosedOnce(db: DatabaseSync, log: (...a: unknown[]) => void) {
  const KEY = "alerts_history_cleared_2026_12_11";
  db.exec(`CREATE TABLE IF NOT EXISTS alerts_closes (params_id TEXT NOT NULL, coin TEXT NOT NULL, entry_at INTEGER,
    closed_at INTEGER, outcome TEXT)`);
  db.exec("CREATE INDEX IF NOT EXISTS alerts_closes_coin ON alerts_closes(coin, closed_at)");
  if (db.prepare("SELECT 1 FROM meta WHERE key=?").get(KEY)) return;
  const keep = (db.prepare(`SELECT id FROM setups WHERE coin LIKE '%DELL' AND side < 0 AND state = 'closed'
    AND params_id LIKE 'fresh:%' ORDER BY entry_at DESC LIMIT 1`).get() as { id: number } | undefined)?.id ?? -1;
  db.exec("BEGIN");
  try {
    const sel = "FROM setups WHERE state = 'closed' AND params_id LIKE 'fresh:%' AND id != ?";
    db.prepare(`INSERT INTO alerts_closes SELECT params_id, coin, entry_at, closed_at, outcome ${sel}`).run(keep);
    const n = db.prepare(`DELETE ${sel}`).run(keep).changes;
    db.prepare("INSERT INTO meta(key,value) VALUES(?,?)").run(KEY, String(Date.now()));
    db.exec("COMMIT");
    log(`alerts history cleared: ${n} closed trades removed, kept #${keep} (DELL Short)`);
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

/** Daily volatility from the 15-minute price history of the last 24h (same scaling as the setups). */
export function dailyVol(pts: { ts: number; px: number }[], now: number): number | null {
  if (pts.length < 24) return null;
  const rets: number[] = [];
  for (let k = 1; k < pts.length; k++) if (pts[k].px > 0 && pts[k - 1].px > 0) rets.push(Math.log(pts[k].px / pts[k - 1].px));
  if (rets.length < 12) return null;
  const mean = rets.reduce((a, r) => a + r, 0) / rets.length;
  const perBar = Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length);
  return Math.max(0.002, perBar * Math.sqrt(rets.length * (24 * HOUR) / Math.max(HOUR, now - pts[0].ts)));
}

const sgn = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);

/** Admin "close the basket now": every open Alerts trade closed at the current price, profit or loss. Returns how many. */
export function closeAllNow(db: DatabaseSync, tx: (fn: () => void) => void, now = Date.now(), onlyId?: number): number {
  const ids = FRESH_RULES.map((r) => r.id);
  // onlyId: the admin closing one trade by hand (same outcome as the basket close by hand).
  const rows = db.prepare(`SELECT s.id, s.side, s.entry, p.mark_px px FROM setups s JOIN prices p ON p.coin = s.coin
    WHERE s.state = 'entry' AND p.mark_px > 0 AND s.params_id IN (${ids.map(() => "?").join(",")})${onlyId !== undefined ? " AND s.id = ?" : ""}`)
    .all(...ids, ...(onlyId !== undefined ? [onlyId] : [])) as
    { id: number; side: number; entry: number; px: number }[];
  const close = db.prepare("UPDATE setups SET state='closed', closed_at=?, exit_px=?, outcome='manual_close', ret=? WHERE id=?");
  tx(() => { for (const r of rows) close.run(now, r.px, r.side * (r.px / r.entry - 1), r.id); });
  return rows.length;
}

/**
 * Admin pick: open an Alerts trade on a Watching Pro Trade row (a top trader still holding coin on side), at market.
 * Refused for a blocked coin, a coin with an open Alerts trade, or a row no longer on watch. Returns why, or the trade id.
 */
export function pickTrade(db: DatabaseSync, tx: (fn: () => void) => void, coin: string, side: number, by: string, now = Date.now()): string {
  const market = marketOf(coin);
  const rule = FRESH_RULES.find((x) => x.pick && !x.off && x.market === market);
  if (!rule || (side !== 1 && side !== -1)) return "no pick rule for " + coin;
  if (BLOCKED_COINS.has(coin)) return coin + " is blocked";
  const shown = FRESH_RULES.map((r) => r.id);
  if (db.prepare(`SELECT 1 FROM setups WHERE coin = ? AND state = 'entry' AND params_id IN (${shown.map(() => "?").join(",")})`).get(coin, ...shown))
    return coin + " already has an open trade";
  const star = db.prepare("SELECT COUNT(DISTINCT address) n FROM star_watch WHERE coin = ? AND side = ? AND ended_at IS NULL").get(coin, side) as { n: number };
  if (!star?.n) return coin + " is no longer on watch on that side";
  const px = (db.prepare("SELECT mark_px FROM prices WHERE coin = ? AND mark_px > 0").get(coin) as { mark_px: number } | undefined)?.mark_px;
  if (!px) return "no price for " + coin;
  const vol = dailyVol(db.prepare("SELECT ts, px FROM price_hist WHERE coin = ? AND ts >= ? ORDER BY ts").all(coin, now - 24 * HOUR) as
    { ts: number; px: number }[], now) ?? 0.03;
  const lv = levels(rule, side, px, vol);
  const ctx = JSON.stringify({ pick: by, ...entryContext(db, coin, now, vol, [], side, star.n) });
  let id = 0;
  tx(() => {
    id = Number(db.prepare(`INSERT INTO setups(params_id, coin, side, state, watch_at, entry_at, entry, entry_lo, entry_hi,
      stop, target, rr, crowd, adders, hi, lo, stop0, ctx) VALUES(?,?,?,'entry',?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(rule.id, coin, side, now, now, px, px, px, lv.stop, lv.target, lv.rr, star.n, star.n, px, px, lv.stop, ctx).lastInsertRowid);
  });
  return `#${id} ${coin} ${side > 0 ? "long" : "short"} at ${px}`;
}

/**
 * Once per key (Dec 12 and Dec 13, 2026): start Alerts over. Every Alerts trade goes (open, closed and watching), and so do the
 * guards kept for earlier removals, so a coin that still qualifies can be entered again at once. The paper account
 * starts again at $1,000 from now.
 */
export function resetAllOnce(db: DatabaseSync, log: (...a: unknown[]) => void, KEY = "alerts_full_reset_2026_12_12") {
  if (db.prepare("SELECT 1 FROM meta WHERE key=?").get(KEY)) return;
  const now = String(Date.now());
  db.exec("BEGIN");
  try {
    const n = db.prepare("DELETE FROM setups WHERE params_id LIKE 'fresh:%'").run().changes;
    db.exec("DELETE FROM alerts_closes");
    db.prepare("INSERT INTO meta(key,value) VALUES('paper_start', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(now);
    db.prepare("INSERT INTO meta(key,value) VALUES(?,?)").run(KEY, now);
    db.exec("COMMIT");
    log("alerts reset: " + n + " trades removed (open, closed, watching); paper account restarts at $1,000");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

/** One round: close trades that reached TP/SL/timeout, then open new ones. Returns opened/closed counts. */
export function updateFreshRules(db: DatabaseSync, tx: (fn: () => void) => void, now = Date.now()) {
  const prices = new Map((db.prepare("SELECT coin, mark_px FROM prices WHERE mark_px > 0").all() as
    { coin: string; mark_px: number }[]).map((r) => [r.coin, r.mark_px]));
  // opened_at: when the worker saw this position open or flip (null if it was already open on first sight).
  // fill: the score the site shows (trader_stats, from the trader's fills); score: the follow score used for top 25%.
  const hasFill = !!(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'trader_stats'").get());
  const pos = db.prepare(`SELECT p.address, p.coin, p.szi, p.opened_at, p.entry_px, t.score, t.trust, ${hasFill ? "st.score" : "NULL"} fill
    FROM positions p JOIN traders t ON t.address = p.address AND t.active = 1
    ${hasFill ? "LEFT JOIN trader_stats st ON st.address = p.address" : ""} WHERE p.szi != 0`).all() as
    { address: string; coin: string; szi: number; opened_at: number | null; entry_px: number | null; score: number; trust: number | null; fill: number | null }[];
  // Top 25% cut, over every followed trader's score.
  const scores = (db.prepare("SELECT score FROM traders WHERE active = 1").all() as { score: number }[]).map((r) => r.score).sort((a, b) => a - b);
  const topCut = scores.length ? scores[Math.floor(0.75 * (scores.length - 1))] : Infinity;
  const byCoin = new Map<string, typeof pos>();
  for (const q of pos) (byCoin.get(q.coin) ?? byCoin.set(q.coin, []).get(q.coin)!).push(q);

  const ids = [...FRESH_RULES.map((r) => r.id), STAR_RULE.id];
  const openRows = db.prepare(`SELECT id, params_id rule, coin, side, entry_at opened_at, entry, target tp, stop sl,
      COALESCE(stop0, stop) sl0, hi, lo, ctx, be_at FROM setups
    WHERE state = 'entry' AND params_id IN (${ids.map(() => "?").join(",")})`).all(...ids) as
    { id: number; rule: string; coin: string; side: number; opened_at: number; entry: number; tp: number; sl: number;
      sl0: number; hi: number | null; lo: number | null; ctx: string | null; be_at: number | null }[];
  // One trade per rule and coin at a time, and none within 12h of the last entry (as in the backtest);
  // a trade closed by the basket take-profit does not block its coin: it may be entered again as soon as the rule fires.
  const openKey = new Set(openRows.map((r) => `${r.rule}|${r.coin}`));
  // A coin waiting for its dip is taken too, and a dropped wait (no dip, or the traders already in profit) blocks it 12h.
  for (const r of db.prepare(`SELECT DISTINCT params_id, coin FROM setups WHERE params_id IN (${ids.map(() => "?").join(",")})
      AND ((entry_at >= ? AND (outcome IS NULL OR outcome NOT IN ('basket_tp', 'manual_close'))) OR (state = 'watching' AND COALESCE(ctx, '') NOT LIKE '%${WATCH_ONLY}%')
        OR (state = 'dropped' AND outcome NOT IN ('dip_off', 'watch_end') AND closed_at >= ?))`)
    .all(...ids, now - COOLDOWN_H * HOUR, now - COOLDOWN_H * HOUR) as { params_id: string; coin: string }[]) openKey.add(`${r.params_id}|${r.coin}`);
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'alerts_closes'").get())
    for (const r of db.prepare(`SELECT DISTINCT params_id, coin FROM alerts_closes WHERE entry_at >= ?
        AND (outcome IS NULL OR outcome NOT IN ('basket_tp', 'manual_close'))`).all(now - COOLDOWN_H * HOUR) as { params_id: string; coin: string }[])
      openKey.add(`${r.params_id}|${r.coin}`);
  const histStmt = db.prepare("SELECT ts, px FROM price_hist WHERE coin = ? AND ts >= ? ORDER BY ts");
  // One open trade per coin, whichever rule holds it.
  // Only the shown rules count: the hidden star rule and older study rows (setup:*) are not Alerts trades.
  const shownIds = FRESH_RULES.map((r) => r.id);
  const coinTaken = db.prepare(`SELECT 1 FROM setups WHERE coin = ? AND state = 'entry' AND params_id != ?
    AND params_id IN (${shownIds.map(() => "?").join(",")}) LIMIT 1`);
  // Last close on the coin by any shown rule (a v1 trade closed by the basket counts for v2 too).
  // Closed trades removed from the record (alerts_closes) still count for the re-entry rule and the 12h wait.
  const hasCloses = !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'alerts_closes'").get();
  const inShown = `params_id IN (${shownIds.map(() => "?").join(",")})`;
  const lastCloseQ = db.prepare(`SELECT MAX(t) t FROM (SELECT closed_at t FROM setups WHERE coin = ? AND state = 'closed' AND ${inShown}
    ${hasCloses ? `UNION ALL SELECT closed_at FROM alerts_closes WHERE coin = ? AND ${inShown}` : ""})`);
  const lastClose = { get: (coin: string, ...ids: string[]) => lastCloseQ.get(...(hasCloses ? [coin, ...ids, coin, ...ids] : [coin, ...ids])) };
  const close = db.prepare("UPDATE setups SET state='closed', closed_at=?, exit_px=?, outcome=?, ret=? WHERE id=?");
  // crowd = traders counted, adders = fresh positions agreeing, underwater/cutters unused by these rules.
  const insert = db.prepare(`INSERT INTO setups(params_id, coin, side, state, watch_at, entry_at, entry, entry_lo, entry_hi,
    stop, target, rr, crowd, adders, hi, lo, stop0, ctx) VALUES(?,?,?,'entry',?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const range = db.prepare("UPDATE setups SET hi=?, lo=? WHERE id=?");
  const armBe = db.prepare("UPDATE setups SET be_at=? WHERE id=?");
  const watch = db.prepare(`INSERT INTO setups(params_id, coin, side, state, watch_at, entry_lo, entry_hi, crowd_entry, crowd, adders, ctx)
    VALUES(?,?,?,'watching',?,?,?,?,?,?,?)`);
  const fill = db.prepare(`UPDATE setups SET state='entry', entry_at=?, entry=?, entry_lo=?, entry_hi=?, stop=?, target=?, rr=?, hi=?, lo=?, stop0=?
    WHERE id=?`);
  const drop = db.prepare("UPDATE setups SET state='dropped', closed_at=?, outcome=? WHERE id=?");
  // A watch-only row carries the levels the trade would have had (entry, stop, target), but is never entered.
  const watchLevels = db.prepare(`INSERT INTO setups(params_id, coin, side, state, watch_at, entry, stop, target, rr, stop0, crowd, adders, ctx)
    VALUES(?,?,?,'watching',?,?,?,?,?,?,?,?,?)`);
  const trail = db.prepare(`UPDATE setups SET stop=?, target=?, hi=?, lo=?, rr=${LADDER.start}, stop0=COALESCE(stop0, ?) WHERE id=?`);
  // Admin trust wallets and what they hold now (followed or trust-only), for their entries and exits.
  const trusted: string[] = JSON.parse((db.prepare("SELECT value FROM meta WHERE key = 'admin_trust'").get() as { value: string } | undefined)?.value ?? "[]");
  const trustPos = new Map((trusted.length ? db.prepare(`SELECT address, coin, szi FROM positions WHERE szi != 0
    AND address IN (${trusted.map(() => "?").join(",")})`).all(...trusted) as { address: string; coin: string; szi: number }[] : [])
    .map((p) => [`${p.address}|${p.coin}`, p.szi]));
  let opened = 0, closed = 0, basketLog: string | null = null;

  tx(() => {
    const basket: { id: number; side: number; entry: number; px: number; r: number }[] = [];
    for (const r of openRows) {
      const rule = r.rule === STAR_RULE.id ? STAR_RULE : FRESH_RULES.find((x) => x.id === r.rule);
      const px = prices.get(r.coin);
      if (!rule || !px) continue;
      const s = r.side;
      let outcome: string | null = null, exit = px;
      // Admin trust trades run to their own exits like the others: the wallet closing or flipping does not close them
      // (Dec 12, 2026; until then they closed as "trader_exit").
      // Stocks have no stop since Dec 12, 2026 (open trades included): held until the target or a basket close, to watch
      // how they play out. The stored stop stays as the 1R reference that R is measured against.
      if (rule.market !== "stocks" && !("noStop" in rule && rule.noStop) && s * (px - r.sl) <= 0) { outcome = s * (r.sl - r.entry) > 0 ? "locked_profit" : "hit_stop"; exit = r.sl; }
      else if (rule.exit === "target" && s * (px - r.tp) >= 0) { outcome = "hit_target"; exit = r.tp; }
      else if (rule !== STAR_RULE && r.be_at && s * (px - r.entry) >= 0) { outcome = "breakeven"; exit = r.entry; }
      else if (rule.maxH > 0 && now - r.opened_at >= rule.maxH * HOUR) outcome = "expired";
      else if (rule.exit === "ladder") {
        // Move the stop up the ladder from the best price so far; target = the price where it next moves.
        const R = Math.abs(r.entry - r.sl0);
        const hi = Math.max(r.hi ?? r.entry, px), lo = Math.min(r.lo ?? r.entry, px);
        const peakR = (s > 0 ? hi - r.entry : r.entry - lo) / R;
        const stopR = Math.max(ladderStop(peakR), s * (r.sl - r.entry) / R);
        const nextR = peakR < LADDER.start ? LADDER.start : stopR + LADDER.gap + LADDER.step;
        trail.run(r.entry + s * stopR * R, r.entry + s * nextR * R, hi, lo, r.sl0, r.id);
      }
      else range.run(Math.max(r.hi ?? r.entry, px), Math.min(r.lo ?? r.entry, px), r.id); // best/worst price, for the report
      if (!outcome && rule !== STAR_RULE && !r.be_at && now - r.opened_at >= BREAKEVEN_AFTER_H * HOUR && s * (px - r.entry) < 0) armBe.run(now, r.id);
      if (outcome) { close.run(now, exit, outcome, s * (exit / r.entry - 1), r.id); closed++; }
      else if (rule !== STAR_RULE && r.sl0 !== r.entry) basket.push({ id: r.id, side: s, entry: r.entry, px, r: (s * (px - r.entry)) / Math.abs(r.entry - r.sl0) });
    }
    // Basket take-profit, over the trades users see (the hidden star rule is left out).
    const basketR = basket.reduce((a, b) => a + b.r, 0);
    if (BASKET_R > 0 && basket.length && basketR >= BASKET_R) {
      for (const b of basket) close.run(now, b.px, "basket_tp", b.side * (b.px / b.entry - 1), b.id);
      closed += basket.length;
      basketLog = `basket TP: closed ${basket.length} trades at +${basketR.toFixed(2)}R`;
    }

    // Open trades per rule and side (after this round's closes), for maxSameSide.
    const sideCount = new Map<string, number>();
    for (const r of db.prepare(`SELECT params_id, side, COUNT(*) n FROM setups WHERE state = 'entry' AND params_id IN (${FRESH_RULES.map(() => "?").join(",")})
      GROUP BY params_id, side`).all(...FRESH_RULES.map((x) => x.id)) as { params_id: string; side: number; n: number }[])
      sideCount.set(`${r.params_id}|${r.side}`, r.n);

    // Waiting for the dip: enter when the price reaches the wait price; drop when the traders are in profit or time is up.
    for (const w of db.prepare(`SELECT id, params_id, coin, side, watch_at, entry_lo, entry_hi, ctx FROM setups WHERE state = 'watching'
        AND params_id IN (${FRESH_RULES.map(() => "?").join(",")})`).all(...FRESH_RULES.map((x) => x.id)) as
        { id: number; params_id: string; coin: string; side: number; watch_at: number; entry_lo: number; entry_hi: number; ctx: string | null }[]) {
      if (isWatchOnly(w.ctx)) continue; // handled with the signals below
      const rule = FRESH_RULES.find((x) => x.id === w.params_id);
      if (!rule?.dip) { drop.run(now, "dip_off", w.id); continue; } // waiting switched off: let the coin signal again
      const px = prices.get(w.coin);
      if (!px) continue;
      const s = w.side;
      if (s * (px - w.entry_hi) >= 0) { drop.run(now, "trader_profit", w.id); continue; }
      if (now - w.watch_at >= rule.dip.waitH * HOUR) { drop.run(now, "no_dip", w.id); continue; }
      if (s * (px - w.entry_lo) > 0) continue;
      if (rule.maxSameSide && (sideCount.get(`${rule.id}|${s}`) ?? 0) >= rule.maxSameSide) continue;
      let vol = 0;
      try { vol = (JSON.parse(w.ctx ?? "{}") as { vol?: number }).vol ?? 0; } catch { vol = 0; }
      if (!vol) vol = dailyVol(histStmt.all(w.coin, now - 24 * HOUR) as { ts: number; px: number }[], now) ?? 0;
      if (!vol) continue;
      const lv = levels(rule, s, px, vol);
      fill.run(now, px, px, px, lv.stop, lv.target, lv.rr, px, px, lv.stop, w.id);
      sideCount.set(`${rule.id}|${s}`, (sideCount.get(`${rule.id}|${s}`) ?? 0) + 1);
      opened++;
    }

    // Watch-only rows (a side the rule does not enter): kept while the signal holds, dropped when it stops.
    const watchOnly = new Map<string, number>();
    for (const w of db.prepare(`SELECT id, params_id, coin FROM setups WHERE state = 'watching' AND ctx LIKE '%${WATCH_ONLY}%'`).all() as
        { id: number; params_id: string; coin: string }[]) watchOnly.set(`${w.params_id}|${w.coin}`, w.id);
    const stillWatched = new Set<string>();

    for (const [coin, list] of byCoin) {
      const market = marketOf(coin);
      const px = prices.get(coin);
      if (!market || !px) continue;
      for (const rule of FRESH_RULES) {
        if (rule.market !== market) continue;
        const key = `${rule.id}|${coin}`;
        // A rule with a side filter is checked even while the coin is taken, so its watch-only row stays current.
        if (openKey.has(key) && !rule.sides) continue;
        if (rule.off || rule.trust || rule.trustDip || rule.pick) continue; // retired, admin trust (entered below) or admin pick
        let counted: typeof list, bias: number, side: number, fresh = 0;
        let vol: number | null | undefined;
        if (rule.recent) {
          // A group just went in: traders (counted per person, not by size) who opened or flipped here within h hours,
          // nearly all on one side, and most of them at break-even or losing (median, from each one's own entry).
          const { h, n, share, tolVol } = rule.recent;
          const recent = list.filter((q) => q.opened_at && now - q.opened_at <= h * HOUR);
          const longs = recent.filter((q) => q.szi > 0), shorts = recent.filter((q) => q.szi < 0);
          const grp = longs.length >= shorts.length ? longs : shorts;
          if (grp.length < n || grp.length < share * recent.length) continue;
          side = sgn(grp[0].szi);
          const pnl = grp.filter((q) => q.entry_px).map((q) => side * (px / q.entry_px! - 1)).sort((a, b) => a - b);
          vol = dailyVol(histStmt.all(coin, now - 24 * HOUR) as { ts: number; px: number }[], now);
          if (!pnl.length || !vol || pnl[Math.floor(pnl.length / 2)] > tolVol * vol) continue;
          counted = grp; bias = (side * grp.length) / recent.length; fresh = grp.length;
        } else {
        counted = (rule.topOnly ? list.filter((q) => q.score >= topCut) : list)
          .filter((q) => rule.minFill === undefined || (q.fill ?? 0) >= rule.minFill);
        if (counted.length < rule.minTraders) continue;
        let w = 0, wt = 0;
        for (const q of counted) { w += sgn(q.szi) * q.score; wt += q.score; }
        bias = wt ? w / wt : 0;
        if (Math.abs(bias) < rule.minBias) continue;
        side = sgn(bias);
        if (rule.underwater && !rule.minBias) {
          // No crowd condition: the side is where the traders are losing, the side with more of them down pct or more.
          // With a crowd share, the side is the crowd's majority (by head count); otherwise where more traders are losing.
          const { pct, minScore } = rule.underwater;
          const downOn = (sd: number) => counted.filter((q) => (q.fill ?? 0) >= minScore && sgn(q.szi) === sd && q.entry_px && sd * (px / q.entry_px - 1) <= -pct).length;
          const longs = counted.filter((q) => q.szi > 0).length;
          side = rule.crowdShare !== undefined ? (2 * longs >= counted.length ? 1 : -1) : downOn(1) >= downOn(-1) ? 1 : -1;
        }
        // Fresh agreement: positions (any followed trader) opened within freshH, weighted consensus on our side.
        let fw = 0, fwt = 0;
        for (const q of list) {
          if (!q.opened_at || now - q.opened_at > rule.freshH * HOUR) continue;
          fresh++; fw += sgn(q.szi) * q.score; fwt += q.score;
        }
        if (rule.underwater) {
          const { n, pct, minScore } = rule.underwater;
          const down = counted.filter((q) => (q.fill ?? 0) >= minScore && sgn(q.szi) === side && q.entry_px && side * (px / q.entry_px - 1) <= -pct).length;
          if (down < n) continue;
          fresh = down; // stored as "adders": the traders underwater
          if (rule.crowdShare !== undefined && counted.filter((q) => sgn(q.szi) === side).length <= rule.crowdShare * counted.length) continue;
        } else if (fresh < rule.minFresh || !fwt || sgn(fw) !== side || Math.abs(fw / fwt) < rule.minFreshBias) continue;
        }
        if (vol === undefined) vol = dailyVol(histStmt.all(coin, now - 24 * HOUR) as { ts: number; px: number }[], now);
        if (rule.sides && !rule.sides.includes(side)) {
          stillWatched.add(key);
          if (!watchOnly.has(key) && vol) {
            const lv = levels(rule, side, px, vol);
            watchLevels.run(rule.id, coin, side, now, px, lv.stop, lv.target, lv.rr, lv.stop, counted.length, fresh,
              JSON.stringify({ ...entryContext(db, coin, now, vol, counted, bias, fresh), watchOnly: true }));
            watchOnly.set(key, 0);
          }
          continue;
        }
        if (openKey.has(key)) continue;
        // Re-entry needs a new signal: REENTRY_NEW positions on our side opened since the last close on this coin.
        const closedAt = (lastClose.get(coin, ...shownIds) as { t: number | null } | undefined)?.t;
        if (closedAt && list.filter((q) => sgn(q.szi) === side && q.opened_at && q.opened_at > closedAt).length < REENTRY_NEW) continue;
        if (!vol || vol < MIN_VOL) continue;
        const ctx = JSON.stringify(entryContext(db, coin, now, vol, counted, bias, fresh));
        if (rule.dip) {
          // Wait price: the fresh traders' average entry on our side, k × vol worse for them.
          let ew = 0, ewt = 0;
          for (const q of list) if (q.opened_at && now - q.opened_at <= rule.freshH * HOUR && sgn(q.szi) === side && q.entry_px) { ew += q.entry_px * q.score; ewt += q.score; }
          const ref = ewt ? ew / ewt : px;
          const waitPx = ref * (1 - side * rule.dip.k * vol), cancelPx = ref * (1 + side * rule.dip.cancelK * vol);
          if (side * (px - cancelPx) >= 0) continue; // they are already well in profit: too late
          if (side * (px - waitPx) > 0) {
            watch.run(rule.id, coin, side, now, waitPx, cancelPx, ref, counted.length, fresh, ctx);
            openKey.add(`${rule.id}|${coin}`);
            continue;
          }
          // Already at or past the wait price: enter now.
        }
        if (rule.maxSameSide && (sideCount.get(`${rule.id}|${side}`) ?? 0) >= rule.maxSameSide) continue;
        if (BLOCKED_COINS.has(coin) || coinTaken.get(coin, rule.id, ...shownIds)) continue;
        const lv = levels(rule, side, px, vol);
        insert.run(rule.id, coin, side, now, now, px, px, px, lv.stop, lv.target, lv.rr, counted.length, fresh, px, px, lv.stop, ctx);
        openKey.add(`${rule.id}|${coin}`);
        sideCount.set(`${rule.id}|${side}`, (sideCount.get(`${rule.id}|${side}`) ?? 0) + 1);
        opened++;
      }
    }
    for (const [key, id] of watchOnly) if (id && !stillWatched.has(key)) drop.run(now, "watch_end", id);

    // Admin trust: a trusted wallet opened or flipped a position in the last 15 minutes and still holds it.
    if (trusted.length) {
      const used = db.prepare("SELECT 1 FROM setups WHERE params_id = ? AND ctx LIKE ? LIMIT 1");
      const holds = db.prepare("SELECT 1 FROM setups WHERE params_id = ? AND coin = ? AND state = 'entry' LIMIT 1");
      for (const e of db.prepare(`SELECT id, address, coin, new_szi FROM position_events WHERE kind IN ('open', 'flip') AND ts >= ?
          AND address IN (${trusted.map(() => "?").join(",")}) ORDER BY ts`).all(now - 15 * 60_000, ...trusted) as
          { id: number; address: string; coin: string; new_szi: number }[]) {
        const rule = FRESH_RULES.find((x) => x.trust && !x.off && x.market === marketOf(e.coin));
        const px = prices.get(e.coin), side = sgn(e.new_szi);
        if (!rule || !px || !side || BLOCKED_COINS.has(e.coin) || sgn(trustPos.get(`${e.address}|${e.coin}`) ?? 0) !== side) continue;
        if (used.get(rule.id, `{"ev":${e.id},%`) || holds.get(rule.id, e.coin) || coinTaken.get(e.coin, rule.id, ...shownIds)) continue;
        const vol = dailyVol(histStmt.all(e.coin, now - 24 * HOUR) as { ts: number; px: number }[], now);
        if (!vol || vol < MIN_VOL) continue;
        const lv = levels(rule, side, px, vol);
        const ctx = JSON.stringify({ ev: e.id, trust: e.address, ...entryContext(db, e.coin, now, vol, [{ score: 1, trust: null }], side, 1) });
        insert.run(rule.id, e.coin, side, now, now, px, px, px, lv.stop, lv.target, lv.rr, 1, 1, px, px, lv.stop, ctx);
        opened++;
      }
    }

    // Admin trust dip: a trusted wallet's open position is down trustDip.pct or more from its own average entry.
    if (trusted.length) {
      const holds = db.prepare("SELECT 1 FROM setups WHERE params_id = ? AND coin = ? AND state = 'entry' LIMIT 1");
      const lastOwn = db.prepare("SELECT MAX(closed_at) t FROM setups WHERE params_id = ? AND coin = ? AND state = 'closed'");
      for (const p of db.prepare(`SELECT address, coin, szi, entry_px FROM positions WHERE szi != 0 AND entry_px > 0
          AND address IN (${trusted.map(() => "?").join(",")})`).all(...trusted) as { address: string; coin: string; szi: number; entry_px: number }[]) {
        const rule = FRESH_RULES.find((x) => x.trustDip && !x.off && x.market === marketOf(p.coin));
        const px = prices.get(p.coin), side = sgn(p.szi);
        if (!rule?.trustDip || !px || !side || BLOCKED_COINS.has(p.coin)) continue;
        const band = TRUST_DIP_WALLETS[p.address] ?? rule.trustDip;
        const loss = side * (px / p.entry_px - 1);
        if (loss > -band.pct || (band.maxPct && loss < -band.maxPct)) continue; // at least the wallet's threshold (default -2%)
        if (holds.get(rule.id, p.coin) || coinTaken.get(p.coin, rule.id, ...shownIds)) continue;
        const pts = histStmt.all(p.coin, now - 24 * HOUR) as { ts: number; px: number }[];
        // After our last close here, the wallet must have come back to half the trigger loss: a new dip, not the same one.
        const since = (lastOwn.get(rule.id, p.coin) as { t: number | null }).t;
        if (since) {
          const back = (histStmt.all(p.coin, since) as { ts: number; px: number }[]).some((q) => side * (q.px / p.entry_px - 1) > -band.pct / 2);
          if (!back) continue;
        }
        const vol = dailyVol(pts, now);
        if (!vol || vol < MIN_VOL) continue;
        const lv = levels(rule, side, px, vol);
        const ctx = JSON.stringify({ trust: p.address, walletEntry: p.entry_px, walletLoss: loss, ...entryContext(db, p.coin, now, vol, [{ score: 1, trust: null }], side, 1) });
        insert.run(rule.id, p.coin, side, now, now, px, px, px, lv.stop, lv.target, lv.rr, 1, 1, px, px, lv.stop, ctx);
        opened++;
      }
    }

    // Star shadow: star_watch rows written in the last few minutes (one worker round is ~1 minute).
    const stars = db.prepare(`SELECT coin, side, COUNT(DISTINCT address) n FROM star_watch WHERE at >= ? GROUP BY coin, side`)
      .all(now - 10 * 60_000) as { coin: string; side: number; n: number }[];
    for (const st of stars) {
      const px = prices.get(st.coin);
      if (marketOf(st.coin) !== STAR_RULE.market || !px || openKey.has(`${STAR_RULE.id}|${st.coin}`)) continue;
      const pts = histStmt.all(st.coin, now - 24 * HOUR) as { ts: number; px: number }[];
      const then = [...pts].reverse().find((q) => q.ts <= now - STAR_RULE.momH * HOUR);
      if (!then || sgn(px / then.px - 1) !== st.side) continue; // price must already move their way
      const vol = dailyVol(pts, now);
      if (!vol) continue;
      const sstop = px * (1 - st.side * STAR_RULE.slK * vol);
      insert.run(STAR_RULE.id, st.coin, st.side, now, now, px, px, px, sstop,
        px * (1 + st.side * STAR_RULE.tpK * vol), STAR_RULE.tpK / STAR_RULE.slK, st.n, st.n, px, px, sstop,
        JSON.stringify(entryContext(db, st.coin, now, vol, [], st.side, st.n)));
      openKey.add(`${STAR_RULE.id}|${st.coin}`);
      opened++;
    }
  });
  return { opened, closed, basket: basketLog };
}
