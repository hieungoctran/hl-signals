// Trader score (0–100) from how someone trades, not how much money they move:
//
//   seniority  25%  how long the account has traded, and on how many of the last 30 days
//   trades     35%  closed trades in the last 30 days × win rate (more trades with a high win rate wins)
//   assets     20%  how many different assets the trades are spread over
//   holding    20%  share of trades closed within 3 days
//
// Dollar PnL, account size and volume are left out on purpose: they rank whales, not skill. The leaderboard
// filter (profitable this month and all-time, not a bot) still decides who can be scored at all.
// Each part becomes a 0–1 value, the weighted blend is ranked against every scored trader, and the score is
// that rank × 100, so a score above 95 means the top 5%.
// Few trades say little: only traders with MIN_TRADES or more are ranked, and the rank is scaled by
// min(1, trades / CONFIDENT_TRADES), so 2 trades can't reach more than 10 and under 10 trades never reaches 95.
import type { DatabaseSync } from "node:sqlite";

const DAY = 86_400_000;
export const SCORE_WINDOW_DAYS = 30;
const HOLD_DAYS = 3;
const FULL_TRADES = 50;           // this many closed trades counts as a full sample
export const MIN_TRADES = 10;      // fewer closed trades in 30 days: not ranked against the others
const CONFIDENT_TRADES = 20;       // from this many trades the score is not scaled down
export const RESCORE_MS = DAY; // every candidate's score is at most a day old at the daily pick
/** A trader at or above this score (0–1) opening a position puts the coin on the Alerts watch list. */
export const STAR_MIN_SCORE = 0.9;

export type Fill = { coin: string; px: string; sz: string; side: "A" | "B"; time: number; startPosition: string; closedPnl: string; fee: string; oid?: number };

export type Stats = {
  trades: number; wins: number; coins: number; effCoins: number;
  held: number; heldShort: number; holdMedH: number | null;
  activeDays: number; spanDays: number; firstAt: number | null;
};

/**
 * Trades from a trader's fills. A trade is an exit: the orders that reduce or close a position on one coin,
 * with closing orders less than an hour apart counted as one exit (so splitting an exit into many small orders
 * doesn't inflate the count). Big traders scale in and out and rarely go flat, so a round trip to zero would
 * miss most of what they do. Its result is the
 * realised PnL of that order's fills minus their fees; its holding time runs from when the position was opened
 * (left zero or flipped). Positions already open when the fills start have no known open time.
 */
export function tradeStats(fills: Fill[], firstAt: number | null, now = Date.now()): Stats {
  const byCoin = new Map<string, Fill[]>();
  for (const f of fills) {
    const l = byCoin.get(f.coin);
    if (l) l.push(f); else byCoin.set(f.coin, [f]);
  }
  const orders = new Map<string, { coin: string; at: number; pnl: number; hold: number | null }>();
  for (const [coin, list] of byCoin) {
    list.sort((a, b) => a.time - b.time);
    let openAt: number | null = null; // null: unknown, or flat
    for (const f of list) {
      const start = Number(f.startPosition), sz = Number(f.sz) * (f.side === "B" ? 1 : -1);
      const end = start + sz;
      const eps = Math.max(Math.abs(start), Math.abs(sz)) * 1e-9;
      const wasFlat = Math.abs(start) <= eps, flat = Math.abs(end) <= eps;
      const flip = !wasFlat && !flat && Math.sign(end) !== Math.sign(start);
      const reduces = !wasFlat && (flat || flip || Math.abs(end) < Math.abs(start));
      if (reduces) {
        const key = `${coin}|${f.oid ?? f.time}`;
        const o = orders.get(key) ?? { coin, at: f.time, pnl: 0, hold: openAt === null ? null : f.time - openAt };
        o.pnl += Number(f.closedPnl) - Number(f.fee);
        orders.set(key, o);
      }
      if (wasFlat || flip) openAt = f.time;
      else if (flat) openAt = null;
    }
  }
  const perCoinMap = new Map<string, number>();
  let trades = 0, wins = 0;
  const holds: number[] = [];
  // Merge closing orders on the same coin less than an hour apart into one exit.
  const exits: { coin: string; at: number; pnl: number; hold: number | null }[] = [];
  const last = new Map<string, (typeof exits)[number]>();
  for (const o of [...orders.values()].sort((a, b) => a.at - b.at)) {
    const prev = last.get(o.coin);
    if (prev && o.at - prev.at < 3_600_000) { prev.pnl += o.pnl; prev.at = o.at; continue; }
    const e = { ...o };
    exits.push(e);
    last.set(o.coin, e);
  }
  for (const o of exits) {
    trades++;
    if (o.pnl > 0) wins++;
    if (o.hold !== null) holds.push(o.hold);
    perCoinMap.set(o.coin, (perCoinMap.get(o.coin) ?? 0) + 1);
  }
  const perCoin = [...perCoinMap.values()];
  // Effective number of assets: exp(entropy) of trades per coin, so one stray trade barely counts.
  const total = perCoin.reduce((a, x) => a + x, 0);
  const effCoins = total ? Math.exp(-perCoin.reduce((a, x) => a + (x / total) * Math.log(x / total), 0)) : 0;
  holds.sort((a, b) => a - b);
  const days = new Set(fills.map((f) => Math.floor(f.time / DAY)));
  const oldest = fills.length ? Math.min(...fills.map((f) => f.time)) : now;
  return {
    trades, wins, coins: perCoin.length, effCoins,
    held: holds.length, heldShort: holds.filter((h) => h <= HOLD_DAYS * DAY).length,
    holdMedH: holds.length ? holds[Math.floor(holds.length / 2)] / 3_600_000 : null,
    activeDays: days.size, spanDays: Math.max(1, Math.ceil((now - oldest) / DAY)), firstAt,
  };
}

/** The four parts, each 0–1 before ranking. Win rate and holding share are smoothed so 2 lucky trades aren't 100%. */
export function parts(s: Stats, now = Date.now()) {
  const winRate = (s.wins + 1) / (s.trades + 2);
  const sample = Math.min(1, Math.log1p(s.trades) / Math.log1p(FULL_TRADES));
  return {
    ageDays: s.firstAt ? (now - s.firstAt) / DAY : 0,
    regularity: Math.min(1, s.activeDays / Math.min(SCORE_WINDOW_DAYS, s.spanDays)),  // share of days with a trade
    trades: winRate * sample,
    assets: s.effCoins,                                   // ranked, so no scale needed
    holding: (s.heldShort + 1) / (s.held + 2),
    winRate,
  };
}

/** Percentile of each value against the values at the reference indexes, in [0,1]. */
function rankWithin(values: number[], ref: number[]): number[] {
  const base = ref.map((i) => values[i]).sort((a, b) => a - b);
  if (base.length < 2) return values.map(() => 1);
  return values.map((v) => {
    let lo = 0, hi = base.length; // count of base values below v, plus half of the ties
    while (lo < hi) { const m = (lo + hi) >> 1; if (base[m] < v) lo = m + 1; else hi = m; }
    let eq = lo; while (eq < base.length && base[eq] === v) eq++;
    const below = lo + Math.max(0, eq - lo - 1);
    return Math.min(1, below / (base.length - 1));
  });
}

export function ensureScoreTables(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS trader_stats (
      address    TEXT PRIMARY KEY,
      fetched_at INTEGER NOT NULL,
      fills      INTEGER, trades INTEGER, wins INTEGER, coins INTEGER, eff_coins REAL,
      held       INTEGER, held_short INTEGER, hold_med_h REAL,
      active_days INTEGER, span_days INTEGER, first_at INTEGER,
      p_seniority REAL, p_trades REAL, p_assets REAL, p_holding REAL,
      score      REAL                -- 0–1; shown ×100
    );
    -- A trader scoring 90+ opened a position: the coin goes on the Alerts watch list for a day.
    -- The daily pick's adds and removes, with the reason (shown on the Traders page).
    CREATE TABLE IF NOT EXISTS trader_changes (
      id INTEGER PRIMARY KEY, day TEXT NOT NULL, at INTEGER NOT NULL, address TEXT NOT NULL,
      action TEXT NOT NULL, reason TEXT, score REAL, source TEXT);
    CREATE INDEX IF NOT EXISTS idx_tchg_day ON trader_changes(day);
    CREATE TABLE IF NOT EXISTS star_watch (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      coin    TEXT NOT NULL,
      side    INTEGER NOT NULL,
      address TEXT NOT NULL,
      score   REAL NOT NULL,
      px      REAL,
      at      INTEGER NOT NULL,
      ended_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_star_open ON star_watch(ended_at, coin);
  `);
}

/** Store one trader's stats and re-rank everybody (a few hundred rows: cheap). */
export function saveStats(db: DatabaseSync, address: string, fills: number, s: Stats, now = Date.now()) {
  db.prepare(`INSERT INTO trader_stats(address, fetched_at, fills, trades, wins, coins, eff_coins, held, held_short, hold_med_h,
      active_days, span_days, first_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(address) DO UPDATE SET fetched_at=excluded.fetched_at, fills=excluded.fills, trades=excluded.trades,
      wins=excluded.wins, coins=excluded.coins, eff_coins=excluded.eff_coins, held=excluded.held, held_short=excluded.held_short,
      hold_med_h=excluded.hold_med_h, active_days=excluded.active_days, span_days=excluded.span_days, first_at=excluded.first_at`)
    .run(address, now, fills, s.trades, s.wins, s.coins, s.effCoins, s.held, s.heldShort, s.holdMedH, s.activeDays, s.spanDays, s.firstAt);
  rerank(db, now);
}

export function rerank(db: DatabaseSync, now = Date.now()) {
  const rows = db.prepare("SELECT * FROM trader_stats").all() as {
    address: string; trades: number; wins: number; coins: number; eff_coins: number; held: number; held_short: number;
    hold_med_h: number | null; active_days: number; span_days: number; first_at: number | null;
  }[];
  if (!rows.length) return;
  const ps = rows.map((r) => parts({
    trades: r.trades, wins: r.wins, coins: r.coins, effCoins: r.eff_coins, held: r.held, heldShort: r.held_short,
    holdMedH: r.hold_med_h, activeDays: r.active_days, spanDays: r.span_days, firstAt: r.first_at,
  }, now));
  // Rank each part within the traders who have enough trades; the others are placed on that same scale.
  const ranked = rows.map((r, i) => (r.trades >= MIN_TRADES ? i : -1)).filter((i) => i >= 0);
  const ref = ranked.length >= 2 ? ranked : rows.map((_, i) => i);
  const age = rankWithin(ps.map((p) => p.ageDays), ref);
  const tr = rankWithin(ps.map((p) => p.trades), ref);
  const as = rankWithin(ps.map((p) => p.assets), ref);
  const blend = ps.map((p, i) => ({ seniority: 0.5 * age[i] + 0.5 * p.regularity, trades: tr[i], assets: as[i], holding: p.holding }));
  const raw = rankWithin(blend.map((b) => 0.25 * b.seniority + 0.35 * b.trades + 0.2 * b.assets + 0.2 * b.holding), ref);
  const total = raw.map((v, i) => {
    const t = rows[i].trades;
    const scaled = v * Math.min(1, t / CONFIDENT_TRADES);
    return t >= MIN_TRADES ? scaled : Math.min(scaled, 0.49);
  });
  const upd = db.prepare("UPDATE trader_stats SET p_seniority=?, p_trades=?, p_assets=?, p_holding=?, score=? WHERE address=?");
  db.exec("BEGIN");
  try {
    rows.forEach((r, i) => upd.run(blend[i].seniority, blend[i].trades, blend[i].assets, blend[i].holding, total[i], r.address));
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

type Info = <T>(body: object) => Promise<T>;

/** Fetch one trader's last 30 days of fills and account start, and score them. Returns the fill count. */
export async function scoreTrader(db: DatabaseSync, info: Info, address: string, gap: () => Promise<void>, now = Date.now()) {
  // One call: the newest 2000 fills (aggregated per order), cut to the last 30 days. Very active traders
  // reach 2000 in less than 30 days; their score then covers the days the fills reach back to.
  const from = now - SCORE_WINDOW_DAYS * DAY;
  const fills = (await info<Fill[]>({ type: "userFills", user: address, aggregateByTime: true })).filter((f) => f.time >= from);
  await gap();
  // Account start: the first point of the all-time account value history with money in it.
  const pf = await info<[string, { accountValueHistory: [number, string][] }][]>({ type: "portfolio", user: address });
  const hist = pf.find((x) => x[0] === "allTime")?.[1].accountValueHistory ?? [];
  const first = hist.find(([, v]) => Number(v) > 0)?.[0] ?? null;
  saveStats(db, address, fills.length, tradeStats(fills, first, now), now);
  return fills.length;
}

/**
 * Who to score next: tracked traders without a score first, then the best leaderboard candidates (by ROI,
 * not dollars) without one, then the stalest scores older than RESCORE_MS.
 */
export function nextToScore(db: DatabaseSync, pool: string[], n: number, now = Date.now()): string[] {
  const have = new Map((db.prepare("SELECT address, fetched_at FROM trader_stats").all() as { address: string; fetched_at: number }[])
    .map((r) => [r.address, r.fetched_at]));
  const tracked = (db.prepare("SELECT address FROM traders WHERE active=1").all() as { address: string }[]).map((r) => r.address);
  const out: string[] = [];
  const add = (a: string) => { if (out.length < n && !out.includes(a)) out.push(a); };
  tracked.filter((a) => !have.has(a)).forEach(add);
  pool.filter((a) => !have.has(a)).forEach(add);
  [...have.entries()].filter(([a, t]) => now - t > RESCORE_MS && (pool.includes(a) || tracked.includes(a)))
    .sort((a, b) => a[1] - b[1]).forEach(([a]) => add(a));
  return out;
}

export const scoreOf = (db: DatabaseSync) =>
  new Map((db.prepare("SELECT address, score FROM trader_stats WHERE score IS NOT NULL").all() as { address: string; score: number }[])
    .map((r) => [r.address, r.score]));

/**
 * After each round: new positions from traders scoring 90+ put the coin on the watch list; entries end
 * when that trader is no longer in the position, or after a day.
 */
export function updateStarWatch(db: DatabaseSync, since: number, now = Date.now(), minScore = STAR_MIN_SCORE) {
  const opens = db.prepare(`SELECT e.coin, e.address, e.new_szi, e.px, e.ts, s.score FROM position_events e
      JOIN trader_stats s ON s.address = e.address JOIN traders t ON t.address = e.address AND t.active = 1
    WHERE e.ts > ? AND e.kind IN ('open', 'flip') AND s.score >= ?`).all(since, minScore) as
    { coin: string; address: string; new_szi: number; px: number; ts: number; score: number }[];
  const exists = db.prepare("SELECT id FROM star_watch WHERE ended_at IS NULL AND coin=? AND side=? AND address=?");
  const ins = db.prepare("INSERT INTO star_watch(coin, side, address, score, px, at) VALUES(?,?,?,?,?,?)");
  for (const o of opens) {
    const side = Math.sign(o.new_szi);
    if (!side || exists.get(o.coin, side, o.address)) continue;
    ins.run(o.coin, side, o.address, o.score, o.px, o.ts);
  }
  // End the ones whose trader left (or turned) the position, and anything older than a day.
  const live = db.prepare("SELECT id, coin, side, address, at FROM star_watch WHERE ended_at IS NULL").all() as
    { id: number; coin: string; side: number; address: string; at: number }[];
  const pos = db.prepare("SELECT szi FROM positions WHERE address=? AND coin=?");
  const end = db.prepare("UPDATE star_watch SET ended_at=? WHERE id=?");
  for (const w of live) {
    const p = pos.get(w.address, w.coin) as { szi: number } | undefined;
    if (now - w.at > DAY || !p || Math.sign(p.szi) !== w.side) end.run(now, w.id);
  }
  return opens.length;
}
