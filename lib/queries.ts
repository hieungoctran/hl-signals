import { getDb } from "./db";
import { FRESH_RULES } from "@/worker/fresh-rules";
import { buildReport, type DailyReport } from "@/worker/daily-report";
import { basketStudy, type BasketStudy } from "@/worker/basket-study";
import { buildTrustReview, previousReview, type TrustReview } from "@/worker/trust-review";
import { analyzeReviews, loadReviewed, type ReviewAnalysis, type ReviewedTrade } from "@/worker/entry-review";

export type Status = {
  ready: boolean;
  tracked: number;
  lastCycleAt: number | null;
  lastCycleMs: number | null;
  leaderboardAt: number | null;
};

export type CoinRow = {
  coin: string;
  long_count: number;
  short_count: number;
  long_ntl: number;
  short_ntl: number;
  bias: number;
  bias_1h: number | null;
  avg_lev: number;
  long_entry: number | null;
  short_entry: number | null;
  mark_px: number | null;
  prev_day_px: number | null;
  funding: number | null;
};

export type EventRow = {
  id: number;
  ts: number;
  address: string;
  coin: string;
  kind: string;
  old_szi: number;
  new_szi: number;
  px: number;
  ntl: number;
  rank: number | null;
  display_name: string | null;
  source: string | null;
};

export type PositionRow = {
  address: string;
  coin: string;
  szi: number;
  entry_px: number;
  position_value: number;
  upnl: number;
  roe: number;
  leverage: number;
  lev_type: string;
  liq_px: number | null;
  opened_at: number | null;
  opened_before: number | null;
  rank: number | null;
  display_name: string | null;
  source: string | null;
  score: number | null;
  mark_px: number | null;
};

export type TraderRow = {
  address: string;
  /** Entry-quality score 0–100 (worker/trust.ts) and how many graded trades it rests on. */
  trust?: number | null; trust_n?: number | null;
  fill_score?: number | null; st_trades?: number | null; st_wins?: number | null; st_coins?: number | null;
  st_held?: number | null; st_held_short?: number | null; st_first_at?: number | null; st_active_days?: number | null;
  display_name: string | null;
  account_value: number | null;
  lb_account_value: number;
  pnl_day: number; pnl_week: number; pnl_month: number; pnl_all: number;
  roi_day: number; roi_week: number; roi_month: number; roi_all: number;
  vlm_month: number;
  score: number;
  rank: number | null;
  last_polled: number | null;
  last_polled_xyz: number | null;
  stock_account_value: number | null;
  source: string;
  open_positions: number;
  stock_positions: number;
  long_ntl: number;
  short_ntl: number;
};

export type SnapshotRow = {
  ts: number;
  long_count: number;
  short_count: number;
  long_ntl: number;
  short_ntl: number;
  bias: number;
  mark_px: number | null;
};

const all = <T>(sql: string, ...args: (string | number)[]) =>
  getDb()!.prepare(sql).all(...args) as unknown as T[];
const one = <T>(sql: string, ...args: (string | number)[]) =>
  getDb()!.prepare(sql).get(...args) as unknown as T | undefined;

export function getStatus(): Status {
  if (!getDb()) return { ready: false, tracked: 0, lastCycleAt: null, lastCycleMs: null, leaderboardAt: null };
  const meta = Object.fromEntries(
    all<{ key: string; value: string }>("SELECT key, value FROM meta").map((r) => [r.key, Number(r.value)]),
  );
  const tracked = one<{ n: number }>("SELECT COUNT(*) n FROM traders WHERE active=1")?.n ?? 0;
  return {
    ready: Boolean(meta.last_cycle_at),
    tracked,
    lastCycleAt: meta.last_cycle_at ?? null,
    lastCycleMs: meta.last_cycle_ms ?? null,
    leaderboardAt: meta.leaderboard_at ?? null,
  };
}

const TRADER_COLS = "t.rank, t.display_name, t.source";

export type Market = "crypto" | "stocks";
/** SQL condition selecting coins of one market; stock-dex coins are named "xyz:NVDA". */
function marketSql(col: string, market: Market) {
  return market === "stocks" ? `${col} LIKE 'xyz:%'` : `${col} NOT LIKE '%:%'`;
}

export function getOverview(market: Market = "crypto", eventsBefore?: number, eventLimit = 60) {
  const status = getStatus();
  if (!getDb()) return { status, coins: [] as CoinRow[], events: [] as EventRow[] };

  const coins = all<CoinRow>(`
    SELECT p.coin,
      SUM(p.szi > 0) long_count, SUM(p.szi < 0) short_count,
      SUM(CASE WHEN p.szi > 0 THEN p.position_value ELSE 0 END) long_ntl,
      SUM(CASE WHEN p.szi < 0 THEN p.position_value ELSE 0 END) short_ntl,
      (SUM(CASE WHEN p.szi > 0 THEN t.score ELSE 0 END) - SUM(CASE WHEN p.szi < 0 THEN t.score ELSE 0 END))
        / SUM(t.score) bias,
      h.bias bias_1h,
      SUM(p.leverage * p.position_value) / SUM(p.position_value) avg_lev,
      SUM(CASE WHEN p.szi > 0 THEN p.szi * p.entry_px END) / SUM(CASE WHEN p.szi > 0 THEN p.szi END) long_entry,
      SUM(CASE WHEN p.szi < 0 THEN p.szi * p.entry_px END) / SUM(CASE WHEN p.szi < 0 THEN p.szi END) short_entry,
      pr.mark_px, pr.prev_day_px, pr.funding
    FROM positions p
    JOIN traders t ON t.address = p.address AND t.active = 1
    LEFT JOIN prices pr ON pr.coin = p.coin
    LEFT JOIN coin_snapshots h ON h.coin = p.coin
      AND h.ts = (SELECT MAX(ts) FROM coin_snapshots WHERE ts <= ?)
    WHERE ${marketSql("p.coin", market)}
    GROUP BY p.coin
    ORDER BY COUNT(*) DESC, SUM(p.position_value) DESC`, Date.now() - 3_600_000);

  const events = getEvents({ market, limit: eventLimit, before: eventsBefore });
  return { status, coins, events };
}

export function getEvents(opts: { coin?: string; address?: string; market?: Market; limit: number; before?: number }): EventRow[] {
  const where: string[] = [];
  if (opts.before) where.push(`e.ts <= ${Math.floor(opts.before)}`);
  if (opts.market) where.push(marketSql("e.coin", opts.market));
  const args: (string | number)[] = [];
  if (opts.coin) { where.push("e.coin = ?"); args.push(opts.coin); }
  if (opts.address) { where.push("e.address = ?"); args.push(opts.address); }
  return all<EventRow>(`
    SELECT e.*, ${TRADER_COLS} FROM position_events e
    LEFT JOIN traders t ON t.address = e.address
    ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY e.ts DESC, e.id DESC LIMIT ?`, ...args, opts.limit);
}

/** days > 1 samples every 15 minutes so a week stays a few hundred rows. */
export function getCoin(coin: string, opts: { days?: number; eventsBefore?: number; eventLimit?: number } = {}) {
  const days = opts.days ?? 1;
  const status = getStatus();
  if (!getDb()) return null;
  const positions = all<PositionRow>(`
    SELECT p.*, ${TRADER_COLS}, t.score, pr.mark_px FROM positions p
    JOIN traders t ON t.address = p.address AND t.active = 1
    LEFT JOIN prices pr ON pr.coin = p.coin
    WHERE p.coin = ? ORDER BY p.position_value DESC`, coin);
  const price = one<{ mark_px: number; prev_day_px: number; funding: number; open_interest: number }>(
    "SELECT mark_px, prev_day_px, funding, open_interest FROM prices WHERE coin = ?", coin);
  const history = all<SnapshotRow>(
    // Multi-day: last snapshot of each 15-minute bucket (SQLite takes the bare columns from the MAX(ts) row).
    days > 1
      ? `SELECT MAX(ts) ts, long_count, short_count, long_ntl, short_ntl, bias, mark_px FROM coin_snapshots
         WHERE coin = ? AND ts >= ? GROUP BY ts / 900000 ORDER BY ts`
      : "SELECT ts, long_count, short_count, long_ntl, short_ntl, bias, mark_px FROM coin_snapshots WHERE coin = ? AND ts >= ? ORDER BY ts",
    coin, Date.now() - days * 24 * 3_600_000);
  const events = getEvents({ coin, limit: opts.eventLimit ?? 50, before: opts.eventsBefore });
  return { status, coin, price: price ?? null, positions, history, events };
}

/** Fill-based score parts (worker/trader-score.ts), when the trader has been scored. */
const STATS_COLS = `st.score fill_score, st.trades st_trades, st.wins st_wins, st.coins st_coins, st.held st_held,
  st.held_short st_held_short, st.first_at st_first_at, st.active_days st_active_days`;
const hasStats = () => !!one<{ n: number }>("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'trader_stats'")?.n;

/** One add or remove from the daily pick (worker selectTraders). */
export type TraderChange = { day: string; at: number; address: string; action: "add" | "remove"; reason: string | null;
  score: number | null; source: string | null; display_name: string | null };

function getTraderChanges(): TraderChange[] {
  if (!one<{ n: number }>("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'trader_changes'")?.n) return [];
  return all<TraderChange>(`SELECT c.day, c.at, c.address, c.action, c.reason, c.score, c.source, t.display_name
    FROM trader_changes c LEFT JOIN traders t ON t.address = c.address
    WHERE c.day >= (SELECT MAX(day) FROM trader_changes) ORDER BY c.action, c.score DESC`);
}

export function getTraders() {
  const status = getStatus();
  if (!getDb()) return { status, traders: [] as TraderRow[], changes: [] as TraderChange[] };
  const stats = hasStats();
  const traders = all<TraderRow>(`
    SELECT t.*, ${stats ? STATS_COLS : "NULL fill_score"}, COUNT(p.coin) open_positions, COALESCE(SUM(p.coin LIKE 'xyz:%'), 0) stock_positions,
      COALESCE(SUM(CASE WHEN p.szi > 0 THEN p.position_value END), 0) long_ntl,
      COALESCE(SUM(CASE WHEN p.szi < 0 THEN p.position_value END), 0) short_ntl
    FROM traders t LEFT JOIN positions p ON p.address = t.address ${stats ? "LEFT JOIN trader_stats st ON st.address = t.address" : ""}
    WHERE t.active = 1 GROUP BY t.address ORDER BY t.rank IS NULL, t.rank, t.score DESC`);
  return { status, traders, changes: getTraderChanges() };
}

export function getTrader(address: string) {
  const status = getStatus();
  if (!getDb()) return null;
  const trader = one<TraderRow>(`
    SELECT t.*, COUNT(p.coin) open_positions, COALESCE(SUM(p.coin LIKE 'xyz:%'), 0) stock_positions,
      COALESCE(SUM(CASE WHEN p.szi > 0 THEN p.position_value END), 0) long_ntl,
      COALESCE(SUM(CASE WHEN p.szi < 0 THEN p.position_value END), 0) short_ntl
    FROM traders t LEFT JOIN positions p ON p.address = t.address
    WHERE t.address = ? GROUP BY t.address`, address);
  if (!trader) return null;
  const positions = all<PositionRow>(`
    SELECT p.*, ${TRADER_COLS}, t.score, pr.mark_px FROM positions p
    JOIN traders t ON t.address = p.address
    LEFT JOIN prices pr ON pr.coin = p.coin
    WHERE p.address = ? ORDER BY p.position_value DESC`, address);
  const events = getEvents({ address, limit: 50 });
  return { status, trader, positions, events };
}

// ---------------------------------------------------------------- signals

export type SignalRow = {
  id: number;
  source: string;
  coin: string;
  side: 1 | -1;
  opened_at: number;
  open_px: number;
  open_bias: number;
  open_traders: number;
  open_agree: number;
  peak_bias: number;
  closed_at: number | null;
  close_px: number | null;
  close_reason: string | null;
  ret_1h: number | null;
  ret_4h: number | null;
  ret_24h: number | null;
  mark_px: number | null;
};

export type TrackRecord = {
  market: string;
  n: number;
  n_1h: number; win_1h: number | null; avg_1h: number | null;
  n_4h: number; win_4h: number | null; avg_4h: number | null;
  n_24h: number; win_24h: number | null; avg_24h: number | null;
};

export type BacktestRun = {
  id: string; batch: number; market: string;
  enter: number; exit: number; min_traders: number;
  window_start: number; window_end: number;
  n: number;
  win_1h: number | null; win_4h: number | null; win_24h: number | null;
  avg_1h: number | null; avg_4h: number | null; avg_24h: number | null;
  n_24h: number | null; base_up_24h: number | null;
  mode: "absolute" | "relative";
};

const MARKET_CASE = "CASE WHEN s.coin LIKE 'xyz:%' THEN 'stocks' ELSE 'crypto' END";

function trackRecord(sourceSql: string, ...args: string[]): TrackRecord[] {
  return all<TrackRecord>(`
    SELECT ${MARKET_CASE} market, COUNT(*) n,
      COUNT(ret_1h) n_1h, AVG(ret_1h > 0) FILTER (WHERE ret_1h IS NOT NULL) win_1h, AVG(ret_1h) avg_1h,
      COUNT(ret_4h) n_4h, AVG(ret_4h > 0) FILTER (WHERE ret_4h IS NOT NULL) win_4h, AVG(ret_4h) avg_4h,
      COUNT(ret_24h) n_24h, AVG(ret_24h > 0) FILTER (WHERE ret_24h IS NOT NULL) win_24h, AVG(ret_24h) avg_24h
    FROM signals s WHERE ${sourceSql} GROUP BY market ORDER BY market`, ...args);
}

export function getSignals(liveIds: { crypto: string; stocks: string }) {
  const status = getStatus();
  if (!getDb()) return null;
  const cols = "s.*, pr.mark_px";
  const open = all<SignalRow>(`SELECT ${cols} FROM signals s LEFT JOIN prices pr ON pr.coin = s.coin
    WHERE s.source = 'live' AND s.closed_at IS NULL ORDER BY s.opened_at DESC`);
  const closed = all<SignalRow>(`SELECT ${cols} FROM signals s LEFT JOIN prices pr ON pr.coin = s.coin
    WHERE s.source = 'live' AND s.closed_at IS NOT NULL ORDER BY s.closed_at DESC LIMIT 100`);
  const live = trackRecord("s.source = 'live'");
  const runs = all<BacktestRun>("SELECT * FROM bt_runs ORDER BY market, mode, enter, min_traders");
  const btSignals = all<SignalRow>(`SELECT ${cols} FROM signals s LEFT JOIN prices pr ON pr.coin = s.coin
    WHERE s.source IN (?, ?) ORDER BY s.opened_at DESC LIMIT 60`, liveIds.crypto, liveIds.stocks);
  return { status, open, closed, live, runs, btSignals };
}

// ---------------------------------------------------------------- defended-dip setups (admin only)

export type SetupRow = {
  id: number; params_id: string; coin: string; side: 1 | -1; state: "watching" | "entry" | "closed";
  watch_at: number; entry_at: number | null; entry: number | null; entry_lo: number | null; entry_hi: number | null;
  stop: number | null; target: number | null; rr: number | null; crowd_entry: number | null; crowd: number | null;
  underwater: number | null; adders: number | null; cutters: number | null; closed_at: number | null;
  exit_px: number | null; outcome: string | null; ret: number | null; ret_1h: number | null; ret_4h: number | null;
  ctx?: string | null;
  ret_24h: number | null; hi: number | null; lo: number | null; mark_px: number | null; prev_day_px: number | null;
  /** First stop of a ladder trade (its stop moves up as profit is locked); R is measured from it. */
  stop0?: number | null;
};
export type SetupStats = {
  params_id: string; watched: number; entries: number; closed: number; target: number; stop: number;
  wins: number; avg_ret: number | null; n24: number; w24: number; avg24: number | null;
};

/** The rules users see on Alerts ("fresh agreement"); the defended-dip settings keep running in the background only. */
const LIVE_SETUP_IDS = FRESH_RULES.map((r) => r.id);

/** A coin a 90+ trader just opened: on the Alerts watch list for up to a day. One row per coin and side. */
export type StarRow = { coin: string; side: number; traders: number; score: number; at: number; px: number | null; trust: number | null; trust_n: number | null;
  /** The star traders' own average entry price (size-weighted), from their live positions. */
  entry_px: number | null; mark_px: number | null; prev_day_px: number | null;
  /** The star traders' wallets, best score first, comma-separated. Admin only: the API drops it for everyone else. */
  addresses?: string | null };

function getStars(): StarRow[] {
  const has = one<{ n: number }>("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'star_watch'");
  if (!has?.n) return [];
  return all<StarRow>(`SELECT w.coin, w.side, COUNT(DISTINCT w.address) traders, MAX(w.score) score, MIN(w.at) at, MAX(t.trust) trust, MAX(t.trust_n) trust_n,
      MIN(w.px) px, SUM(p.entry_px * ABS(p.szi)) / NULLIF(SUM(ABS(p.szi)), 0) entry_px, pr.mark_px, pr.prev_day_px,
      (SELECT GROUP_CONCAT(address) FROM (SELECT w2.address FROM star_watch w2 WHERE w2.coin = w.coin AND w2.side = w.side
        AND w2.ended_at IS NULL GROUP BY w2.address ORDER BY MAX(w2.score) DESC)) addresses
    FROM star_watch w LEFT JOIN prices pr ON pr.coin = w.coin LEFT JOIN traders t ON t.address = w.address
    LEFT JOIN positions p ON p.address = w.address AND p.coin = w.coin AND p.szi * w.side > 0 AND p.entry_px > 0
    WHERE w.ended_at IS NULL GROUP BY w.coin, w.side ORDER BY MAX(w.at) DESC`);
}

export function getSetups() {
  if (!getDb()) return null;
  const has = one<{ n: number }>("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'setups'");
  if (!has?.n) return { status: getStatus(), open: [], watching: [], history: [], stats: [], stars: getStars() };
  const cols = "s.*, pr.mark_px, pr.prev_day_px";
  const live = `s.params_id IN (${LIVE_SETUP_IDS.map(() => "?").join(",")})`;
  const open = all<SetupRow>(`SELECT ${cols} FROM setups s LEFT JOIN prices pr ON pr.coin = s.coin
    WHERE s.state = 'entry' AND ${live} ORDER BY s.entry_at DESC`, ...LIVE_SETUP_IDS);
  const watching = all<SetupRow>(`SELECT ${cols} FROM setups s LEFT JOIN prices pr ON pr.coin = s.coin
    WHERE s.state = 'watching' AND ${live} ORDER BY s.watch_at DESC`, ...LIVE_SETUP_IDS);
  // Every signal that reached an entry, open or closed: the record history.
  const history = all<SetupRow>(`SELECT ${cols} FROM setups s LEFT JOIN prices pr ON pr.coin = s.coin
    WHERE s.entry_at IS NOT NULL AND ${live} ORDER BY s.entry_at DESC LIMIT 600`, ...LIVE_SETUP_IDS);
  const stats = all<SetupStats>(`SELECT params_id, COUNT(*) watched, SUM(entry_at IS NOT NULL) entries,
      SUM(outcome IN ('hit_target','hit_stop','expired','closed_early','locked_profit','basket_tp','breakeven')) closed, SUM(outcome IN ('hit_target','locked_profit')) target,
      SUM(outcome = 'hit_stop') stop, SUM(ret > 0) wins, AVG(ret) avg_ret,
      SUM(ret_24h IS NOT NULL) n24, SUM(ret_24h > 0) w24, AVG(ret_24h) avg24
    FROM setups GROUP BY params_id ORDER BY params_id`);
  return { status: getStatus(), open, watching, history, stats, stars: getStars(), paper: getPaper() };
}

/** The Alerts paper account: what following every Alerts trade would have done to a $1,000 account. */
export type Paper = {
  start: number; startBalance: number;
  /** Closed trades only; balance adds what the open trades make or lose at the last price. */
  realized: number; unrealized: number; balance: number;
  closed: number; wins: number; losses: number; even: number; avgR: number | null; open: number; // even: breakeven exits (0R), neither won nor lost
  /** Dollars at risk on the next trade (1% of the realized balance). */
  nextRisk: number;
};
const PAPER_START_BALANCE = 1000;
const PAPER_RISK = 0.01;

function getPaper(): Paper | null {
  const start = Number(one<{ value: string }>("SELECT value FROM meta WHERE key = 'paper_start'")?.value);
  if (!start) return null;
  const rows = all<SetupRow>(`SELECT s.*, pr.mark_px FROM setups s LEFT JOIN prices pr ON pr.coin = s.coin
    WHERE s.entry_at >= ? AND s.params_id IN (${LIVE_SETUP_IDS.map(() => "?").join(",")}) ORDER BY s.entry_at`, start, ...LIVE_SETUP_IDS);
  // R of a trade: its move over the distance from the entry to the first stop (stocks keep it as the 1R reference).
  const rOf = (r: SetupRow, move: number) => {
    const risk = r.entry && (r.stop0 ?? r.stop) ? Math.abs(r.entry - (r.stop0 ?? r.stop)!) / r.entry : 0;
    return risk ? move / risk : null;
  };
  // Walk entries and closes in time order. Each trade risks 1% of the realized balance at its entry (compounding).
  const seen = new Set<string>();
  const events: { t: number; kind: 0 | 1; r: SetupRow }[] = [];
  for (const r of rows) {
    const key = `${r.coin}|${r.side}|${Math.floor((r.entry_at ?? 0) / 60_000)}`; // one alert can be logged twice
    if (seen.has(key) || !r.entry) continue;
    seen.add(key);
    events.push({ t: r.entry_at!, kind: 0, r });
    if (r.state === "closed" && r.closed_at) events.push({ t: r.closed_at, kind: 1, r });
  }
  events.sort((a, b) => a.t - b.t || b.kind - a.kind); // a close before an entry at the same moment
  let realized = PAPER_START_BALANCE, unrealized = 0, wins = 0, losses = 0, even = 0, open = 0, sumR = 0, nR = 0;
  const risk = new Map<number, number>();
  for (const e of events) {
    if (e.kind === 0) { risk.set(e.r.id, realized * PAPER_RISK); continue; }
    const R = rOf(e.r, e.r.ret ?? 0);
    if (R === null) continue;
    const pnl = risk.get(e.r.id)! * R;
    realized += pnl; sumR += R; nR++;
    if (pnl > 0) wins++; else if (pnl < 0 || e.r.outcome !== "breakeven") losses++; else even++;
  }
  for (const e of events) {
    if (e.kind !== 0 || e.r.state !== "entry") continue;
    open++;
    const R = e.r.mark_px ? rOf(e.r, e.r.side * (e.r.mark_px / e.r.entry! - 1)) : null;
    if (R !== null) unrealized += risk.get(e.r.id)! * R;
  }
  return { start, startBalance: PAPER_START_BALANCE, realized, unrealized, balance: realized + unrealized,
    closed: wins + losses + even, wins, losses, even, avgR: nR ? sumR / nR : null, open, nextRisk: realized * PAPER_RISK };
}

/** The daily Alerts review (worker/daily-report.ts): a stored day, or a live preview when none is stored yet. */
export function getDailyReport(day?: string): { report: DailyReport | null; days: string[]; preview: boolean } {
  const db = getDb();
  if (!db) return { report: null, days: [], preview: false };
  const has = one<{ n: number }>("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'daily_reports'")?.n;
  const days = has ? all<{ day: string }>("SELECT day FROM daily_reports ORDER BY day DESC LIMIT 60").map((r) => r.day) : [];
  const pick = day && days.includes(day) ? day : days[0];
  if (pick) {
    const row = one<{ json: string }>("SELECT json FROM daily_reports WHERE day = ?", pick);
    if (row) return { report: JSON.parse(row.json) as DailyReport, days, preview: false };
  }
  return { report: buildReport(db), days, preview: true };
}

/** The entry reviews (worker/entry-review.ts): one page of reviewed trades (optionally only the poor ones) and the analysis. */
export function getEntryReviews(poorOnly: boolean, page: number, size = 20):
  { analysis: ReviewAnalysis; trades: ReviewedTrade[]; total: number; page: number; pages: number } | null {
  const db = getDb();
  if (!db) return null;
  const all = loadReviewed(db);
  const list = poorOnly ? all.filter((t) => t.review.verdict === "poor") : all;
  const pages = Math.max(1, Math.ceil(list.length / size));
  const p = Math.min(Math.max(1, page), pages);
  return { analysis: analyzeReviews(db, all), trades: list.slice((p - 1) * size, p * size), total: list.length, page: p, pages };
}

/** Basket take-profit levels against each trade alone, replayed on the live Alerts entries (worker/basket-study.ts). */
export function getBasketStudy(): BasketStudy | null {
  const db = getDb();
  return db ? basketStudy(db) : null;
}

export type BotTrade = {
  setup_id: number; mode: string; coin: string; side: number; rule: string | null; state: string; at: number;
  sz: number | null; entry: number | null; tp: number | null; sl: number | null; closed_at: number | null; exit: number | null; pnl: number | null; reason: string | null;
};
/** Admin: the Hyperliquid bot's status (meta.bot_status, written by worker/bot.ts) and its latest trades. */
export function getBot(): { status: Record<string, unknown> | null; trades: BotTrade[] } {
  if (!getDb()) return { status: null, trades: [] };
  const raw = one<{ value: string }>("SELECT value FROM meta WHERE key = 'bot_status'")?.value;
  const has = one<{ n: number }>("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'bot_orders'")?.n;
  return {
    status: raw ? JSON.parse(raw) : null,
    trades: has ? all<BotTrade>("SELECT * FROM bot_orders ORDER BY (state = 'open') DESC, COALESCE(closed_at, at) DESC LIMIT 40") : [],
  };
}

/** The daily trust review (worker/trust-review.ts): the stored one for a day, or a live preview when none is stored yet. */
export function getTrustReview(trust: { address: string; note: string | null }[], day?: string): { review: TrustReview; preview: boolean } | null {
  const db = getDb();
  if (!db) return null;
  const has = one<{ n: number }>("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'trust_reviews'")?.n;
  if (has) {
    const row = day ? one<{ json: string }>("SELECT json FROM trust_reviews WHERE day = ?", day)
      : one<{ json: string }>("SELECT json FROM trust_reviews ORDER BY day DESC LIMIT 1");
    if (row) return { review: JSON.parse(row.json) as TrustReview, preview: false };
  }
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  return { review: buildTrustReview(db, trust, has ? previousReview(db, today) : null), preview: true };
}
