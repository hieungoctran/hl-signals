// "Fresh agreement" rules, one per market, scored live in the background (shadow mode): nothing here is
// shown to users. Found in the Dec 10 backtest (backtest-report.md): the signal is strong when top traders
// have JUST opened positions in the same direction, not when they sit on old ones.
//
//   crypto  ≥8 traders from the top 25% by score hold the coin, their consensus ≥0.5, and ≥2 traders opened
//           (or flipped into) that side within the last 24h, their consensus pointing the same way.
//   stocks  ≥3 traders hold the ticker, consensus ≥0.5, and the same fresh agreement.
//
// Exit: take profit at +0.5 × daily volatility, stop at −1 × daily volatility, or at the market after 72h.
// Run `npm run fresh:report` to see how they do.
import type { DatabaseSync } from "node:sqlite";
import { marketOf, type Market } from "./signals.ts";

const HOUR = 3_600_000;

export type FreshRule = {
  id: string; market: Market;
  topOnly: boolean;      // count only traders in the top 25% by score
  minTraders: number;    // traders in the coin (either side) among those counted
  minBias: number;       // their score-weighted consensus
  freshH: number;        // a position is fresh if it was opened or flipped this recently
  minFresh: number;      // fresh positions needed
  tpK: number; slK: number; maxH: number;
};

export const FRESH_RULES: FreshRule[] = [
  { id: "fresh:crypto:v1", market: "crypto", topOnly: true, minTraders: 8, minBias: 0.5, freshH: 24, minFresh: 2, tpK: 0.5, slK: 1, maxH: 72 },
  { id: "fresh:stocks:v1", market: "stocks", topOnly: false, minTraders: 3, minBias: 0.5, freshH: 24, minFresh: 2, tpK: 0.5, slK: 1, maxH: 72 },
];

/** Until Dec 11 15:00 UTC positions of traders who re-entered the followed list could carry a fake recent
 * opened_at (fixed in the same change); trades are only recorded once those have aged out of the 24h window. */
const RECORD_FROM = Date.parse("2026-12-11T15:00:00Z");

export function ensureFreshTables(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS fresh_trades (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      rule      TEXT NOT NULL,
      coin      TEXT NOT NULL,
      side      INTEGER NOT NULL,
      opened_at INTEGER NOT NULL,
      entry     REAL NOT NULL,
      tp        REAL NOT NULL,
      sl        REAL NOT NULL,
      vol       REAL NOT NULL,     -- daily volatility used for tp/sl
      traders   INTEGER, bias REAL, fresh INTEGER,
      closed_at INTEGER, exit_px REAL,
      outcome   TEXT,              -- hit_tp | hit_sl | timeout
      ret       REAL               -- in the trade's direction
    );
    CREATE INDEX IF NOT EXISTS idx_fresh_open ON fresh_trades(closed_at, rule, coin);
  `);
}

/** Daily volatility from the 15-minute price history of the last 24h (same scaling as the setups). */
function dailyVol(pts: { ts: number; px: number }[], now: number): number | null {
  if (pts.length < 24) return null;
  const rets: number[] = [];
  for (let k = 1; k < pts.length; k++) if (pts[k].px > 0 && pts[k - 1].px > 0) rets.push(Math.log(pts[k].px / pts[k - 1].px));
  if (rets.length < 12) return null;
  const mean = rets.reduce((a, r) => a + r, 0) / rets.length;
  const perBar = Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length);
  return Math.max(0.002, perBar * Math.sqrt(rets.length * (24 * HOUR) / Math.max(HOUR, now - pts[0].ts)));
}

const sgn = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);

/** One round: close trades that reached TP/SL/timeout, then open new ones. Returns opened/closed counts. */
export function updateFreshRules(db: DatabaseSync, tx: (fn: () => void) => void, now = Date.now()) {
  const prices = new Map((db.prepare("SELECT coin, mark_px FROM prices WHERE mark_px > 0").all() as
    { coin: string; mark_px: number }[]).map((r) => [r.coin, r.mark_px]));
  // opened_at: when the worker saw this position open or flip (null if it was already open on first sight).
  const pos = db.prepare(`SELECT p.address, p.coin, p.szi, p.opened_at, t.score FROM positions p
    JOIN traders t ON t.address = p.address AND t.active = 1 WHERE p.szi != 0`).all() as
    { address: string; coin: string; szi: number; opened_at: number | null; score: number }[];
  // Top 25% cut, over every followed trader's score.
  const scores = (db.prepare("SELECT score FROM traders WHERE active = 1").all() as { score: number }[]).map((r) => r.score).sort((a, b) => a - b);
  const topCut = scores.length ? scores[Math.floor(0.75 * (scores.length - 1))] : Infinity;
  const byCoin = new Map<string, typeof pos>();
  for (const q of pos) (byCoin.get(q.coin) ?? byCoin.set(q.coin, []).get(q.coin)!).push(q);

  const openRows = db.prepare("SELECT id, rule, coin, side, opened_at, entry, tp, sl FROM fresh_trades WHERE closed_at IS NULL").all() as
    { id: number; rule: string; coin: string; side: number; opened_at: number; entry: number; tp: number; sl: number }[];
  const openKey = new Set(openRows.map((r) => `${r.rule}|${r.coin}`));
  const histStmt = db.prepare("SELECT ts, px FROM price_hist WHERE coin = ? AND ts >= ? ORDER BY ts");
  const close = db.prepare("UPDATE fresh_trades SET closed_at=?, exit_px=?, outcome=?, ret=? WHERE id=?");
  const insert = db.prepare(`INSERT INTO fresh_trades(rule, coin, side, opened_at, entry, tp, sl, vol, traders, bias, fresh)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  let opened = 0, closed = 0;
  const recording = now >= RECORD_FROM;

  tx(() => {
    for (const r of openRows) {
      const rule = FRESH_RULES.find((x) => x.id === r.rule);
      const px = prices.get(r.coin);
      if (!rule || !px) continue;
      const s = r.side;
      let outcome: string | null = null, exit = px;
      if (s * (px - r.sl) <= 0) { outcome = "hit_sl"; exit = r.sl; }
      else if (s * (px - r.tp) >= 0) { outcome = "hit_tp"; exit = r.tp; }
      else if (now - r.opened_at >= rule.maxH * HOUR) outcome = "timeout";
      if (outcome) { close.run(now, exit, outcome, s * (exit / r.entry - 1), r.id); openKey.delete(`${r.rule}|${r.coin}`); closed++; }
    }

    for (const [coin, list] of byCoin) {
      if (!recording) break;
      const market = marketOf(coin);
      const px = prices.get(coin);
      if (!market || !px) continue;
      for (const rule of FRESH_RULES) {
        if (rule.market !== market || openKey.has(`${rule.id}|${coin}`)) continue;
        const counted = rule.topOnly ? list.filter((q) => q.score >= topCut) : list;
        if (counted.length < rule.minTraders) continue;
        let w = 0, wt = 0;
        for (const q of counted) { w += sgn(q.szi) * q.score; wt += q.score; }
        const bias = wt ? w / wt : 0;
        if (Math.abs(bias) < rule.minBias) continue;
        const side = sgn(bias);
        // Fresh agreement: positions (any followed trader) opened within freshH, weighted consensus on our side.
        let fw = 0, fwt = 0, fresh = 0;
        for (const q of list) {
          if (!q.opened_at || now - q.opened_at > rule.freshH * HOUR) continue;
          fresh++; fw += sgn(q.szi) * q.score; fwt += q.score;
        }
        if (fresh < rule.minFresh || !fwt || sgn(fw) !== side) continue;
        const vol = dailyVol(histStmt.all(coin, now - 24 * HOUR) as { ts: number; px: number }[], now);
        if (!vol) continue;
        insert.run(rule.id, coin, side, now, px, px * (1 + side * rule.tpK * vol), px * (1 - side * rule.slK * vol),
          vol, counted.length, bias, fresh);
        openKey.add(`${rule.id}|${coin}`);
        opened++;
      }
    }
  });
  return { opened, closed };
}
