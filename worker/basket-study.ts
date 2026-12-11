// "Basket or each trade alone?": replays the live Alerts entries (fresh:* rules) on their 15-minute price paths
// under several basket take-profit levels, and with no basket at all (each trade runs to its own exit).
// For the report only: the live level (BASKET_R) changes only on approval. Re-entries after a basket close are
// not replayed, so the basket levels miss the trades the live system would have opened again.
import type { DatabaseSync } from "node:sqlite";
import { BASKET_R, FRESH_RULES, ladderStop } from "./fresh-rules.ts";

const HOUR = 3_600_000;
const STEP = 15 * 60_000;
export const BASKET_LEVELS = [0, 2, 3, 4, 5, 6, 8]; // 0 = no basket
/** A level is suggested only after this many simulated basket closes. */
const MIN_BASKETS = 3;

export type LevelResult = {
  level: number; trades: number; closed: number; open: number; baskets: number;
  totalR: number; avgR: number; win: number; maxDD: number; firstHalf: number; secondHalf: number;
};
export type BasketStudy = { current: number; levels: LevelResult[]; best: number; suggestion: string | null; trades: number; since: number | null };

type T = { id: number; coin: string; side: number; e: number; R: number; at: number; ladder: boolean; maxH: number; tp: number; path: { ts: number; px: number }[] };

export function basketStudy(db: DatabaseSync, now = Date.now()): BasketStudy {
  const ids = FRESH_RULES.map((r) => r.id);
  const rule = new Map(FRESH_RULES.map((r) => [r.id, r]));
  const rows = db.prepare(`SELECT id, params_id, coin, side, entry, COALESCE(stop0, stop) stop0, entry_at FROM setups
    WHERE entry_at IS NOT NULL AND params_id IN (${ids.map(() => "?").join(",")}) ORDER BY entry_at`).all(...ids) as
    { id: number; params_id: string; coin: string; side: number; entry: number; stop0: number; entry_at: number }[];
  const pathQ = db.prepare("SELECT ts, px FROM price_hist WHERE coin = ? AND ts > ? ORDER BY ts");
  const trades: T[] = [];
  for (const r of rows) {
    const R = Math.abs(r.entry - r.stop0) / r.entry, ru = rule.get(r.params_id)!;
    if (!R) continue;
    trades.push({ id: r.id, coin: r.coin, side: r.side, e: r.entry, R, at: r.entry_at, ladder: ru.exit === "ladder",
      maxH: ru.maxH, tp: ru.tpK / ru.slK, path: pathQ.all(r.coin, r.entry_at) as { ts: number; px: number }[] });
  }
  const mid = trades.length ? trades[Math.floor(trades.length / 2)].at : 0;
  const levels = BASKET_LEVELS.map((L) => replay(trades, L, mid, now));
  // Best: the most total R; a level other than the live one is suggested only when it also wins both halves.
  const best = [...levels].sort((a, b) => b.totalR - a.totalR)[0];
  const cur = levels.find((l) => l.level === BASKET_R);
  let suggestion: string | null = null;
  if (best && cur && best.level !== BASKET_R && best.firstHalf > cur.firstHalf && best.secondHalf > cur.secondHalf
    && best.maxDD <= cur.maxDD + 1e-9 && Math.max(best.baskets, cur.baskets) >= MIN_BASKETS) {
    const name = best.level ? `chốt rổ ở +${best.level}R` : "bỏ chốt rổ (chốt riêng từng lệnh)";
    const now = BASKET_R ? `mức rổ +${BASKET_R}R đang dùng` : "chốt riêng đang dùng";
    suggestion = `Nên cân nhắc ${name}: ${fR(best.totalR)} so với ${fR(cur.totalR)} của ${now}, tốt hơn ở cả hai nửa dữ liệu, sụt tối đa không tệ hơn.`;
  }
  return { current: BASKET_R, levels, best: best?.level ?? 0, suggestion, trades: trades.length, since: trades[0]?.at ?? null };
}

const fR = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`;

function replay(trades: T[], level: number, mid: number, now: number): LevelResult {
  if (!trades.length) return { level, trades: 0, closed: 0, open: 0, baskets: 0, totalR: 0, avgR: 0, win: 0, maxDD: 0, firstHalf: 0, secondHalf: 0 };
  type S = { t: T; i: number; peak: number; last: number; done: boolean; r: number; closedAt: number };
  const st: S[] = trades.map((t) => ({ t, i: 0, peak: 0, last: 0, done: false, r: 0, closedAt: 0 }));
  const closes: { at: number; r: number }[] = [];
  const finish = (s: S, r: number, at: number) => { s.done = true; s.r = r; s.closedAt = at; closes.push({ at, r }); };
  let baskets = 0;
  const start = Math.floor(trades[0].at / STEP) * STEP;
  for (let ts = start; ts <= now; ts += STEP) {
    for (const s of st) {
      if (s.done || s.t.at > ts) continue;
      const t = s.t;
      while (s.i < t.path.length && t.path[s.i].ts <= ts) {
        const r = (t.side * (t.path[s.i].px / t.e - 1)) / t.R, pts = t.path[s.i].ts;
        s.i++; s.last = r;
        if (t.ladder) {
          const stop = ladderStop(s.peak);
          if (r <= stop) { finish(s, stop, pts); break; }
          s.peak = Math.max(s.peak, r);
        } else {
          if (r <= -1) { finish(s, -1, pts); break; }
          if (r >= t.tp) { finish(s, t.tp, pts); break; }
          if (t.maxH && pts - t.at >= t.maxH * HOUR) { finish(s, r, pts); break; }
        }
      }
    }
    if (level) {
      const live = st.filter((s) => !s.done && s.t.at <= ts && s.i > 0);
      if (live.length && live.reduce((a, s) => a + s.last, 0) >= level) { baskets++; for (const s of live) finish(s, s.last, ts); }
    }
  }
  const open = st.filter((s) => !s.done);
  closes.sort((a, b) => a.at - b.at);
  let eq = 0, pk = 0, dd = 0;
  for (const c of closes) { eq += c.r; pk = Math.max(pk, eq); dd = Math.max(dd, pk - eq); }
  // Trades still running count at their latest price.
  const all = st.map((s) => ({ r: s.done ? s.r : s.last, at: s.t.at }));
  const totalR = all.reduce((a, x) => a + x.r, 0);
  return {
    level, trades: all.length, closed: closes.length, open: open.length, baskets, totalR, avgR: totalR / all.length,
    win: all.filter((x) => x.r > 0).length / all.length, maxDD: dd,
    firstHalf: all.filter((x) => x.at < mid).reduce((a, x) => a + x.r, 0), secondHalf: all.filter((x) => x.at >= mid).reduce((a, x) => a + x.r, 0),
  };
}
