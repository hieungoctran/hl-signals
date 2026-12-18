// HL Signals worker: picks top traders from the Hyperliquid leaderboard, polls their
// perp positions on the main dex (crypto) and the xyz dex (US stocks & TradFi),
// records changes as events and writes per-coin consensus snapshots.
// Run: node worker/index.ts
import { openDb } from "./db.ts";
import { scoreSetups, updateSetups } from "./setups-live.ts";
import { clearClosedOnce, closeAllNow, pickTrade, resetAllOnce, ensureFreshColumns, resetAlertsOnce, updateFreshRules } from "./fresh-rules.ts";
import { botAdminAction, startBot } from "./bot.ts";
import { sendTrustReview, startTelegram } from "./telegram.ts";
import { addTrustOnce, readTrustNotes, removeTrustOnce, setTrustListOnce, syncTrusted, takeAdminActions } from "./admin-trust.ts";
import { ensureTrustReviewTable, reviewMessage, runTrustReview, type TrustReview } from "./trust-review.ts";
import { ensureTrustTables, updateTrust } from "./trust.ts";
import { ensureExitShadow, updateExitShadow } from "./exit-shadow.ts";
import { ensureReportTable, runDailyReport } from "./daily-report.ts";
import { ensureReviewColumn, reviewTrades } from "./entry-review.ts";
import { ensureScoreTables, nextToScore, rerank, scoreOf, scoreTrader, updateStarWatch } from "./trader-score.ts";
import { HORIZONS, LIVE_PARAMS, marketOf, signedReturn, step, type Agg, type Open } from "./signals.ts";

const INFO_URL = "https://api.hyperliquid.xyz/info";
const WS_URL = "wss://api.hyperliquid.xyz/ws";
const LEADERBOARD_URL = "https://stats-data.hyperliquid.xyz/Mainnet/leaderboard";

/** Builder-deployed dex that lists US stocks, indices and commodities. Coins are named "xyz:NVDA". */
const STOCK_DEX = "xyz";
const DEXES = ["", STOCK_DEX] as const; // "" = main dex (crypto)
type Dex = (typeof DEXES)[number];

const TOP_N = Number(process.env.HL_TOP_N ?? 200);
// Extra wallets picked because they actively trade stocks (on top of TOP_N).
const STOCK_N = Number(process.env.HL_STOCK_N ?? 80);
const MIN_ACCOUNT_VALUE = Number(process.env.HL_MIN_AV ?? 50_000);
// Monthly volume / account value above this looks like a market maker or HFT bot.
const MAX_TURNOVER = Number(process.env.HL_MAX_TURNOVER ?? 200);
// The followed list changes once a day, at DAILY_PICK_UTC_H (00:00 UTC = 07:00 Vietnam), and stays fixed in between.
const DAILY_PICK_UTC_H = Number(process.env.HL_DAILY_PICK_UTC_H ?? 0);
// A followed trader keeps their seat while ranked within TOP_N × KEEP_SLACK (no churn over a few places).
const KEEP_SLACK = 1.2;
// Dropped at the daily pick: lost more than this over the last 7 days (leaderboard ROI).
const MAX_WEEK_LOSS = -0.1;
// Traders with no stock positions get their stock book re-checked this often.
const STOCK_RECHECK_MS = 30 * 60 * 1000;
// Traders with no open crypto position get their crypto book re-checked this often.
const FLAT_RECHECK_MS = 5 * 60 * 1000;
// Hyperliquid allows 1200 weight/min per IP; clearinghouseState costs 2.
// One request every 180ms ≈ 330 requests/min ≈ 670 weight/min, leaving headroom
// (150ms still hit an occasional 429).
const REQUEST_GAP_MS = Number(process.env.HL_REQUEST_GAP_MS ?? 180);
// Adaptive pacing: widen the gap when Hyperliquid answers 429, narrow it back slowly.
let requestGap = REQUEST_GAP_MS;
let limitedThisCycle = false;
const MAX_GAP_MS = 1_000;
const MIN_EVENT_NTL = 500; // ignore position changes smaller than $500
const MIN_SEEN_TRADE_NTL = 1_000; // stock trades smaller than this don't count as "active"
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const db = openDb();
ensureScoreTables(db);
resetAlertsOnce(db, (...a: unknown[]) => console.log(...a));
clearClosedOnce(db, (...a: unknown[]) => console.log(...a));
resetAllOnce(db, (...a: unknown[]) => console.log(...a));
resetAllOnce(db, (...a: unknown[]) => console.log(...a), "alerts_full_reset_2026_12_13");
// The Alerts paper account ($1,000, 1% risk a trade) counts the trades entered from the first start that has this line.
db.prepare("INSERT OR IGNORE INTO meta(key, value) VALUES('paper_start', ?)").run(String(Date.now()));
ensureTrustTables(db);
// Dec 13, 2026: the admin trust list starts over with Loco only.
setTrustListOnce(db, "admin_trust_reset_2026_12_13", [{ address: "0xf97ad6704baec104d00b88e0c157e2b7b3a1ddd1", note: "Loco" }],
  (...a: unknown[]) => console.log(...a));
// Dec 13, 2026: 0xa26b (ANT trader) joins the admin trust list.
addTrustOnce(db, "admin_trust_add_2026_12_13_a26b", [{ address: "0xa26b1dbe4890fb19d1b94e35bc7f612ecb892f4a", note: "ANT 0xa26b" }],
  (...a: unknown[]) => console.log(...a));
addTrustOnce(db, "admin_trust_add_2026_12_13_11ee", [{ address: "0x11eee2e0a613af4f636e23ff295e2dac6a191d1d", note: "NEAR 0x11ee" }],
  (...a: unknown[]) => console.log(...a));
// Dec 18, 2026: 0x8a9b (index trader) leaves the admin trust list: index copies were the slowest (50% hit, 10h+ held).
removeTrustOnce(db, "admin_trust_remove_2026_12_18_8a9b", [{ address: "0x8a9b3e56ddfb5c4a2a348a505d77208e8fcf6654", note: "0x8a9b" }],
  (...a: unknown[]) => console.log(...a));
ensureFreshColumns(db);
ensureExitShadow(db);
ensureReportTable(db);
ensureTrustReviewTable(db);
ensureReviewColumn(db);
rerank(db); // stored stats, current formula
// Traders scored from their fills per round (each costs ~3 API calls); the pool is the best candidates by ROI.
const SCORE_PER_ROUND = Number(process.env.HL_SCORE_PER_ROUND ?? 1);
const SCORE_POOL = Number(process.env.HL_SCORE_POOL ?? 600);
// Star watch (a 90+ trader opens a position) only once enough traders are scored for 90 to mean top 10%.
const STAR_MIN_SCORED = 100;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function info<T>(body: object): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(INFO_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 429) {
        if (!limitedThisCycle) {
          requestGap = Math.min(MAX_GAP_MS, Math.round(requestGap * 1.25));
          log(`rate limited, backing off; request gap now ${requestGap}ms`);
        }
        limitedThisCycle = true;
        await sleep(10_000 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as T;
    } catch (err) {
      if (attempt >= 2) throw err;
      await sleep(2_000 * (attempt + 1));
    }
  }
}

function getMeta(key: string): string | null {
  return (db.prepare("SELECT value FROM meta WHERE key=?").get(key) as { value: string } | undefined)?.value ?? null;
}

function setMeta(key: string, value: string | number) {
  db.prepare("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(key, String(value));
}

function tx(fn: () => void) {
  db.exec("BEGIN");
  try {
    fn();
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

// ---------------------------------------------------------------- leaderboard

type Window = { pnl: string; roi: string; vlm: string };
type LbRow = {
  ethAddress: string;
  accountValue: string;
  displayName: string | null;
  windowPerformances: [string, Window][];
};
type Candidate = {
  address: string; displayName: string | null; av: number;
  pnlDay: number; pnlWeek: number; pnlMonth: number; pnlAll: number;
  roiDay: number; roiWeek: number; roiMonth: number; roiAll: number;
  vlmMonth: number; score: number;
  prelim: number;   // ROI-only rank, used until the trader has a score from their fills
};

/** Every leaderboard wallet that passes the quality filter, best score first. */
let candidates: Candidate[] = [];
/** Why a followed wallet failed the filter (only for wallets on the leaderboard); used in the daily change log. */
let failReason = new Map<string, string>();

/** Percentile rank of each value in [0,1]. */
function percentiles(values: number[]): number[] {
  const order = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(values.length);
  order.forEach(([, i], rank) => (out[i] = values.length > 1 ? rank / (values.length - 1) : 1));
  return out;
}

async function loadCandidates() {
  log("fetching leaderboard…");
  const res = await fetch(LEADERBOARD_URL, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`leaderboard HTTP ${res.status}`);
  const rows = ((await res.json()) as { leaderboardRows: LbRow[] }).leaderboardRows;

  const all = rows
    .map((r) => {
      const w = Object.fromEntries(r.windowPerformances) as Record<string, Window>;
      const n = (k: string, f: keyof Window) => Number(w[k]?.[f] ?? 0);
      return {
        address: r.ethAddress.toLowerCase(),
        displayName: r.displayName,
        av: Number(r.accountValue),
        pnlDay: n("day", "pnl"), pnlWeek: n("week", "pnl"), pnlMonth: n("month", "pnl"), pnlAll: n("allTime", "pnl"),
        roiDay: n("day", "roi"), roiWeek: n("week", "roi"), roiMonth: n("month", "roi"), roiAll: n("allTime", "roi"),
        vlmMonth: n("month", "vlm"),
      };
    });
  const why = (t: (typeof all)[number]) =>
    t.av < MIN_ACCOUNT_VALUE ? "account under $50K"
    : t.pnlMonth <= 0 || t.roiMonth <= 0 ? "lost money over 30 days"
    : t.pnlAll <= 0 || t.roiAll <= 0 ? "lost money all-time"
    : t.roiWeek < MAX_WEEK_LOSS ? `lost ${Math.round(-t.roiWeek * 100)}% over 7 days`
    : t.vlmMonth <= 0 ? "no trading this month"
    : t.vlmMonth / t.av > MAX_TURNOVER ? "trades like a market maker" : null;
  failReason = new Map();
  const passing = all.filter((t) => { const w = why(t); if (w) failReason.set(t.address, w); return !w; });

  // Stopgap until a trader is scored from their own trades (trader-score.ts): the old leaderboard blend, so the
  // followed list doesn't churn while scores fill in. It only orders who gets scored first and the unscored.
  const pRoiM = percentiles(passing.map((t) => t.roiMonth));
  const pPnlM = percentiles(passing.map((t) => t.pnlMonth));
  const pPnlA = percentiles(passing.map((t) => t.pnlAll));
  const pRoiW = percentiles(passing.map((t) => t.roiWeek));
  candidates = passing
    .map((t, i) => ({ ...t, prelim: 0.35 * pRoiM[i] + 0.25 * pPnlM[i] + 0.25 * pPnlA[i] + 0.15 * pRoiW[i], score: 0 }))
    .sort((a, b) => b.prelim - a.prelim);
  rescoreCandidates();

  setMeta("leaderboard_at", Date.now());
  setMeta("leaderboard_candidates", candidates.length);
  log(`leaderboard: ${rows.length} rows, ${candidates.length} pass filters`);
}

/** Score = the trader's score from their fills (0–1); unscored traders get half their stopgap rank meanwhile. */
function rescoreCandidates() {
  const scores = scoreOf(db);
  for (const t of candidates) t.score = scores.get(t.address) ?? 0.5 * t.prelim;
  candidates.sort((a, b) => b.score - a.score);
}

/**
 * Tracked set = top TOP_N candidates overall, plus the best-scoring candidates that were
 * seen trading stocks recently (the overall leaderboard is mostly crypto traders).
 */
function selectTraders(daily = false): number {
  const now = Date.now();
  const wasActive = new Map((db.prepare("SELECT address, source FROM traders WHERE active=1").all() as { address: string; source: string | null }[])
    .map((r) => [r.address, r.source]));
  rescoreCandidates();
  // Wallets we polled and found empty (no perp or stock margin) make room for the next candidate.
  const empty = new Set(
    (db.prepare(`SELECT address FROM traders WHERE last_polled IS NOT NULL
        AND COALESCE(account_value, 0) < 1000 AND COALESCE(stock_account_value, 0) < 1000`).all() as { address: string }[])
      .map((r) => r.address),
  );
  const usable = candidates.filter((t) => !empty.has(t.address));
  // Followed traders ranked within TOP_N × KEEP_SLACK keep their seat; the best newcomers fill the rest.
  const keepLimit = Math.round(TOP_N * KEEP_SLACK);
  const stay = new Set(usable.slice(0, keepLimit).filter((t) => wasActive.has(t.address)).map((t) => t.address));
  const top: Candidate[] = [];
  let room = TOP_N - Math.min(TOP_N, stay.size);
  for (const t of usable) {
    if (top.length >= TOP_N + stay.size) break;
    if (stay.has(t.address)) top.push(t);
    else if (room > 0) { top.push(t); room--; }
  }
  const inTop = new Set(top.map((t) => t.address));
  const seen = new Set(
    (db.prepare("SELECT address FROM stock_seen WHERE last_seen >= ?").all(now - 7 * 86_400_000) as { address: string }[])
      .map((r) => r.address),
  );
  const stockPicks = usable.filter((t) => !inTop.has(t.address) && seen.has(t.address)).slice(0, STOCK_N);

  const upsert = db.prepare(`
    INSERT INTO traders(address, display_name, lb_account_value, pnl_day, pnl_week, pnl_month, pnl_all,
      roi_day, roi_week, roi_month, roi_all, vlm_month, score, rank, source, active, updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)
    ON CONFLICT(address) DO UPDATE SET display_name=excluded.display_name,
      lb_account_value=excluded.lb_account_value, pnl_day=excluded.pnl_day, pnl_week=excluded.pnl_week,
      pnl_month=excluded.pnl_month, pnl_all=excluded.pnl_all, roi_day=excluded.roi_day,
      roi_week=excluded.roi_week, roi_month=excluded.roi_month, roi_all=excluded.roi_all,
      vlm_month=excluded.vlm_month, score=excluded.score, rank=excluded.rank, source=excluded.source,
      active=1, updated_at=excluded.updated_at`);

  const keep = new Set<string>();
  tx(() => {
    const write = (t: Candidate, rank: number | null, source: string) => {
      keep.add(t.address);
      upsert.run(t.address, t.displayName, t.av, t.pnlDay, t.pnlWeek, t.pnlMonth, t.pnlAll,
        t.roiDay, t.roiWeek, t.roiMonth, t.roiAll, t.vlmMonth, t.score, rank, source, now);
    };
    top.forEach((t, i) => write(t, i + 1, "leaderboard"));
    stockPicks.forEach((t) => write(t, null, "stocks"));
    // Traders that dropped out stop counting toward consensus.
    const active = db.prepare("SELECT address FROM traders WHERE active=1").all() as { address: string }[];
    const logChange = db.prepare("INSERT INTO trader_changes(day, at, address, action, reason, score, source) VALUES(?,?,?,?,?,?,?)");
    const day = new Date(now).toISOString().slice(0, 10);
    const scoreNow = scoreOf(db);
    const rankOf = new Map(usable.map((t, i) => [t.address, i + 1]));
    if (daily) {
      const stockSet = new Set(stockPicks);
      for (const t of [...top, ...stockPicks]) if (!wasActive.has(t.address))
        logChange.run(day, now, t.address, "add", stockSet.has(t) ? "active stock trader, high score" : `rank ${rankOf.get(t.address)} by score`,
          scoreNow.get(t.address) ?? null, stockSet.has(t) ? "stocks" : "leaderboard");
    }
    for (const { address } of active) {
      if (!keep.has(address)) {
        if (daily) {
          const reason = failReason.get(address) ?? (empty.has(address) ? "account emptied"
            : wasActive.get(address) === "stocks" && rankOf.has(address) ? `no longer among the top ${STOCK_N} stock traders`
            : rankOf.has(address) ? `fell to rank ${rankOf.get(address)} (keeps a seat down to ${keepLimit})` : "left the leaderboard");
          logChange.run(day, now, address, "remove", reason, scoreNow.get(address) ?? null, null);
        }
        // Forget when they were last read: if they come back, their book is learned afresh (no fake "open" events).
        db.prepare("UPDATE traders SET active=0, rank=NULL, last_polled=NULL, last_polled_xyz=NULL WHERE address=?").run(address);
        db.prepare("DELETE FROM positions WHERE address=?").run(address);
      }
    }
  });
  if (daily) setMeta("daily_pick_day", new Date(now).toISOString().slice(0, 10));
  log(`${daily ? "daily pick: " : ""}tracking ${top.length} top traders + ${stockPicks.length} stock traders (${seen.size} stock wallets seen, ${empty.size} empty skipped)`);
  return stockPicks.length;
}

// ---------------------------------------------------------------- stock trade stream

/**
 * Listens to live trades on every stock-dex coin and remembers which wallets trade there,
 * so selectTraders() can add the good ones. Reconnects on its own.
 */
// ---------------------------------------------------------------- live trade stream

/** Active traders, refreshed every cycle; the trade stream only reacts to these. */
let tracked = new Map<string, string>(); // address -> source
const refreshTracked = () => {
  // Trust-only wallets (active = 2) are polled and streamed too; they never count in Signals (those read active = 1).
  tracked = new Map((db.prepare("SELECT address, source FROM traders WHERE active IN (1, 2)").all() as { address: string; source: string }[])
    .map((r) => [r.address, r.source]));
};

// A followed trader just traded: their book is re-read as soon as the fills settle.
const HOT_SETTLE_MS = 2_000;      // wait for the rest of a multi-fill order
const hot = new Map<string, number>(); // "address|dex" -> due time
const recentlyPolled = new Map<string, number>(); // "address|dex" -> last poll

const ROUND_MS = 60_000;          // snapshots + signals refresh at least this often
const HOT_COOLDOWN_MS = 15_000;   // busy traders: at most one extra read per 15s
const FAST_MS = 10_000;           // Alerts trades are managed this often, on prices from the trade stream

/** Last traded price per coin from the trade stream, since the last fast round. */
const streamPx = new Map<string, number>();

/** Requests an admin made on the web (close the basket now), run before the rules manage the trades. */
function runAdminActions() {
  for (const a of takeAdminActions(db)) {
    if (botAdminAction(db, a.action)) { log(`admin ${a.by_user}: ${a.action}`); continue; }
    if (a.action === "close_basket") log(`admin ${a.by_user}: basket closed by hand, ${closeAllNow(db, tx)} trades`);
    const one = /^close_trade:(\d+)$/.exec(a.action);
    if (one) log(`admin ${a.by_user}: trade #${one[1]} closed by hand (${closeAllNow(db, tx, Date.now(), Number(one[1]))} closed)`);
    const pick = /^pick:(-?1):(.+)$/.exec(a.action);
    if (pick) log(`admin ${a.by_user}: pick ${pickTrade(db, tx, pick[2], Number(pick[1]), a.by_user)}`);
  }
}

/** Between full rounds: move prices to the latest trade and manage the Alerts trades (no API requests). */
function fastRound() {
  if (!streamPx.size) return;
  const now = Date.now();
  const stmt = db.prepare("UPDATE prices SET mark_px = ?, updated_at = ? WHERE coin = ?");
  tx(() => { for (const [coin, px] of streamPx) stmt.run(px, now, coin); });
  streamPx.clear();
  try {
    runAdminActions();
    const fr = updateFreshRules(db, tx);
    if (fr.basket) log(fr.basket);
    if (fr.opened || fr.closed) log(`fresh rules (fast): ${fr.opened} opened, ${fr.closed} closed`);
  } catch (e) { log("fast round failed:", (e as Error).message); }
}

function takeHot(): Job | null {
  const now = Date.now();
  for (const [key, due] of hot) {
    if (due > now) continue;
    const last = recentlyPolled.get(key) ?? 0;
    if (now - last < HOT_COOLDOWN_MS) { hot.set(key, last + HOT_COOLDOWN_MS); continue; }
    hot.delete(key);
    const [address, dex] = key.split("|") as [string, Dex];
    // A trader not read yet since (re)joining the list: this read only learns their book.
    const t = db.prepare("SELECT last_polled, last_polled_xyz FROM traders WHERE address=?").get(address) as
      { last_polled: number | null; last_polled_xyz: number | null } | undefined;
    return { address, dex, firstTime: !t || (dex === "" ? t.last_polled : t.last_polled_xyz) === null };
  }
  return null;
}

/**
 * One stream of every trade on every coin (crypto and xyz stocks). Each trade names both sides, so
 * a followed trader's order shows up here within a second; we then re-read just that trader.
 * Also records who is active in stocks, for picking stock traders.
 */
function watchTrades(coins: () => string[]) {
  const pending = new Map<string, { ntl: number; trades: number }>();
  const flush = () => {
    if (!pending.size) return;
    const now = Date.now();
    const stmt = db.prepare(`INSERT INTO stock_seen(address, ntl, trades, last_seen) VALUES(?,?,?,?)
      ON CONFLICT(address) DO UPDATE SET ntl=ntl+excluded.ntl, trades=trades+excluded.trades, last_seen=excluded.last_seen`);
    tx(() => { for (const [a, v] of pending) stmt.run(a, v.ntl, v.trades, now); });
    pending.clear();
  };
  setInterval(flush, 30_000);

  const connect = () => {
    const ws = new WebSocket(WS_URL);
    let ping: ReturnType<typeof setInterval> | undefined;
    ws.onopen = () => {
      const list = coins();
      for (const coin of list) ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "trades", coin } }));
      ping = setInterval(() => ws.send(JSON.stringify({ method: "ping" })), 50_000);
      log(`trade stream: subscribed to ${list.length} coins`);
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as { channel: string; data: { coin: string; px: string; sz: string; users: string[] }[] };
      if (msg.channel !== "trades") return;
      for (const t of msg.data) {
        const ntl = Number(t.px) * Number(t.sz);
        if (Number(t.px) > 0) streamPx.set(t.coin, Number(t.px));
        const stock = t.coin.startsWith(`${STOCK_DEX}:`);
        for (const u of t.users) {
          const a = u.toLowerCase();
          // Stock-picked traders are only followed on the stock dex.
          const source = tracked.get(a);
          if (source && (stock || source !== "stocks") && ntl >= MIN_EVENT_NTL / 5) {
            const key = `${a}|${stock ? STOCK_DEX : ""}`;
            hot.set(key, Date.now() + HOT_SETTLE_MS);
          }
          if (stock && ntl >= MIN_SEEN_TRADE_NTL) {
            const v = pending.get(a) ?? { ntl: 0, trades: 0 };
            v.ntl += ntl;
            v.trades++;
            pending.set(a, v);
          }
        }
      }
    };
    ws.onclose = () => {
      clearInterval(ping);
      log("trade stream closed, reconnecting in 10s");
      setTimeout(connect, 10_000);
    };
    ws.onerror = () => ws.close();
  };
  connect();
}

// ---------------------------------------------------------------- prices

type AssetCtx = { markPx: string; prevDayPx: string; funding: string; openInterest: string; dayNtlVlm: string };
let stockCoins: string[] = [];
let cryptoCoins: string[] = [];

async function refreshPrices() {
  const now = Date.now();
  const stmt = db.prepare(`INSERT INTO prices(coin, mark_px, prev_day_px, funding, open_interest, day_ntl_vlm, updated_at)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(coin) DO UPDATE SET mark_px=excluded.mark_px, prev_day_px=excluded.prev_day_px,
    funding=excluded.funding, open_interest=excluded.open_interest, day_ntl_vlm=excluded.day_ntl_vlm,
    updated_at=excluded.updated_at`);
  for (const dex of DEXES) {
    const [meta, ctxs] = await info<[{ universe: { name: string; isDelisted?: boolean }[] }, AssetCtx[]]>(
      { type: "metaAndAssetCtxs", dex });
    const listed = meta.universe.filter((u) => !u.isDelisted).map((u) => u.name);
    if (dex === STOCK_DEX) stockCoins = listed;
    else cryptoCoins = listed;
    tx(() => {
      meta.universe.forEach((u, i) => {
        const c = ctxs[i];
        if (c) stmt.run(u.name, Number(c.markPx), Number(c.prevDayPx), Number(c.funding), Number(c.openInterest), Number(c.dayNtlVlm), now);
      });
    });
  }
}

// ---------------------------------------------------------------- positions

type ApiPosition = {
  coin: string; szi: string; entryPx: string; positionValue: string; unrealizedPnl: string;
  returnOnEquity: string; leverage: { type: string; value: number }; liquidationPx: string | null; marginUsed: string;
};
type ClearinghouseState = {
  marginSummary: { accountValue: string };
  assetPositions: { position: ApiPosition }[];
};
type StoredPos = { coin: string; szi: number; opened_at: number | null };

function classify(oldSzi: number, newSzi: number): string {
  if (oldSzi === 0) return "open";
  if (newSzi === 0) return "close";
  if (Math.sign(oldSzi) !== Math.sign(newSzi)) return "flip";
  return Math.abs(newSzi) > Math.abs(oldSzi) ? "increase" : "decrease";
}

/** Poll one trader's book on one dex. Positions on the other dex are left untouched. */
async function pollTrader(address: string, dex: Dex, queuedFirstTime: boolean) {
  const state = await info<ClearinghouseState>({ type: "clearinghouseState", user: address, dex });
  const now = Date.now();
  // Decide "first read" now, not when the job was queued: the trader may have left the list in between
  // (positions wiped, last_polled reset), and reading them as known would turn their whole book into fake opens.
  const t = db.prepare("SELECT active, last_polled, last_polled_xyz FROM traders WHERE address=?").get(address) as
    { active: number; last_polled: number | null; last_polled_xyz: number | null } | undefined;
  if (!t?.active) return; // dropped from the list while queued
  const firstTime = queuedFirstTime || (dex === "" ? t.last_polled : t.last_polled_xyz) === null;
  const coinFilter = dex === "" ? "coin NOT LIKE '%:%'" : "coin LIKE ?";
  const filterArgs = dex === "" ? [] : [`${dex}:%`];
  const prev = new Map(
    (db.prepare(`SELECT coin, szi, opened_at FROM positions WHERE address=? AND ${coinFilter}`)
      .all(address, ...filterArgs) as StoredPos[]).map((p) => [p.coin, p]),
  );
  const next = new Map(state.assetPositions.map(({ position }) => [position.coin, position]));

  const insertEvent = db.prepare(
    "INSERT INTO position_events(ts,address,coin,kind,old_szi,new_szi,px,ntl) VALUES(?,?,?,?,?,?,?,?)");
  const upsertPos = db.prepare(`INSERT INTO positions(address, coin, szi, entry_px, position_value, upnl, roe,
      leverage, lev_type, liq_px, margin_used, opened_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(address, coin) DO UPDATE SET szi=excluded.szi, entry_px=excluded.entry_px,
      position_value=excluded.position_value, upnl=excluded.upnl, roe=excluded.roe, leverage=excluded.leverage,
      lev_type=excluded.lev_type, liq_px=excluded.liq_px, margin_used=excluded.margin_used,
      opened_at=excluded.opened_at, updated_at=excluded.updated_at`);
  const priceOf = db.prepare("SELECT mark_px FROM prices WHERE coin=?");

  tx(() => {
    for (const coin of new Set([...prev.keys(), ...next.keys()])) {
      const p = next.get(coin);
      const oldSzi = prev.get(coin)?.szi ?? 0;
      const newSzi = p ? Number(p.szi) : 0;
      let openedAt = prev.get(coin)?.opened_at ?? null;

      if (oldSzi !== newSzi) {
        const kind = classify(oldSzi, newSzi);
        if (kind === "open" || kind === "flip") openedAt = firstTime ? null : now;
        const px = (priceOf.get(coin) as { mark_px: number } | undefined)?.mark_px
          ?? (p ? Number(p.positionValue) / Math.abs(newSzi) : 0);
        const deltaNtl = kind === "flip"
          ? (Math.abs(oldSzi) + Math.abs(newSzi)) * px
          : Math.abs(newSzi - oldSzi) * px;
        // On the very first poll of a trader we only learn their book; that is not an event.
        if (!firstTime && deltaNtl >= MIN_EVENT_NTL) {
          insertEvent.run(now, address, coin, kind, oldSzi, newSzi, px, deltaNtl);
        }
      }

      if (p) {
        upsertPos.run(address, coin, newSzi, Number(p.entryPx), Number(p.positionValue), Number(p.unrealizedPnl),
          Number(p.returnOnEquity), p.leverage.value, p.leverage.type,
          p.liquidationPx === null ? null : Number(p.liquidationPx), Number(p.marginUsed), openedAt, now);
      } else {
        db.prepare("DELETE FROM positions WHERE address=? AND coin=?").run(address, coin);
      }
    }
    const av = Number(state.marginSummary.accountValue);
    if (dex === "") db.prepare("UPDATE traders SET account_value=?, last_polled=? WHERE address=?").run(av, now, address);
    else db.prepare("UPDATE traders SET stock_account_value=?, last_polled_xyz=? WHERE address=?").run(av, now, address);
  });
}

// ---------------------------------------------------------------- when were positions opened?

type Fill = { coin: string; time: number; startPosition: string };

/**
 * Positions found already open when we started following a trader have no open time. Read the
 * trader's latest fills: the newest fill that started from flat (or from the other side) opened it.
 * If the fills don't reach back that far, we only know it was opened before the oldest one.
 */
async function resolveOpenTimes(maxTraders: number) {
  const todo = db.prepare(`SELECT DISTINCT address FROM positions
    WHERE opened_at IS NULL AND opened_before IS NULL LIMIT ?`).all(maxTraders) as { address: string }[];
  for (const { address } of todo) {
    try {
      const fills = await info<Fill[]>({ type: "userFills", user: address }); // newest first, up to 2000
      const oldest = fills.length ? Math.min(...fills.map((f) => f.time)) : Date.now();
      const open = db.prepare("SELECT coin, szi FROM positions WHERE address=? AND opened_at IS NULL AND opened_before IS NULL")
        .all(address) as { coin: string; szi: number }[];
      const set = db.prepare("UPDATE positions SET opened_at=?, opened_before=? WHERE address=? AND coin=?");
      tx(() => {
        for (const p of open) {
          const opener = fills
            .filter((f) => f.coin === p.coin)
            .sort((x, y) => y.time - x.time)
            .find((f) => { const s0 = Number(f.startPosition); return s0 === 0 || Math.sign(s0) !== Math.sign(p.szi); });
          if (opener) set.run(opener.time, null, address, p.coin);
          else set.run(null, oldest, address, p.coin);
        }
      });
    } catch (e) {
      log(`open times ${address.slice(0, 10)} failed:`, (e as Error).message);
    }
  }
}

// ---------------------------------------------------------------- snapshots

function writeSnapshots() {
  const ts = Math.floor(Date.now() / 60_000) * 60_000; // one row per coin per minute
  db.prepare(`
    INSERT OR REPLACE INTO coin_snapshots(ts, coin, long_count, short_count, long_ntl, short_ntl, bias, mark_px)
    SELECT ?, p.coin,
      SUM(p.szi > 0), SUM(p.szi < 0),
      SUM(CASE WHEN p.szi > 0 THEN p.position_value ELSE 0 END),
      SUM(CASE WHEN p.szi < 0 THEN p.position_value ELSE 0 END),
      (SUM(CASE WHEN p.szi > 0 THEN t.score ELSE 0 END) - SUM(CASE WHEN p.szi < 0 THEN t.score ELSE 0 END))
        / SUM(t.score),
      pr.mark_px
    FROM positions p
    JOIN traders t ON t.address = p.address AND t.active = 1
    LEFT JOIN prices pr ON pr.coin = p.coin
    GROUP BY p.coin`).run(ts);
}

// ---------------------------------------------------------------- live signals

const PRICE_BUCKET_MS = 15 * 60 * 1000;

/** Keep a 15-min price history for every coin, used to score signals later. */
function recordPrices() {
  const ts = Math.floor(Date.now() / PRICE_BUCKET_MS) * PRICE_BUCKET_MS;
  db.prepare("INSERT OR IGNORE INTO price_hist(coin, ts, px) SELECT coin, ?, mark_px FROM prices WHERE mark_px > 0").run(ts);
}

const liveOpen = new Map<string, Open & { id: number }>();
function loadOpenSignals() {
  const rows = db.prepare("SELECT * FROM signals WHERE source='live' AND closed_at IS NULL").all() as {
    id: number; coin: string; side: 1 | -1; opened_at: number; open_px: number; open_bias: number;
    open_traders: number; open_agree: number; peak_bias: number;
  }[];
  for (const r of rows) {
    liveOpen.set(r.coin, { id: r.id, side: r.side, openedAt: r.opened_at, openPx: r.open_px, openBias: r.open_bias,
      traders: r.open_traders, agree: r.open_agree, peak: r.peak_bias });
  }
}

/** Run the signal rules on the current consensus of every coin and log opens/closes. */
function updateLiveSignals() {
  const now = Date.now();
  const rows = db.prepare(`
    SELECT p.coin, COUNT(*) traders, SUM(p.szi > 0) long, SUM(p.szi < 0) short,
      (SUM(CASE WHEN p.szi > 0 THEN t.score ELSE 0 END) - SUM(CASE WHEN p.szi < 0 THEN t.score ELSE 0 END)) / SUM(t.score) bias,
      pr.mark_px px
    FROM positions p JOIN traders t ON t.address = p.address AND t.active = 1
    LEFT JOIN prices pr ON pr.coin = p.coin
    GROUP BY p.coin`).all() as unknown as (Agg & { coin: string })[];
  // "Relative" settings compare each coin with the market's mean consensus.
  for (const market of ["crypto", "stocks"] as const) {
    const p = LIVE_PARAMS[market];
    if (!p.relative) continue;
    const peers = rows.filter((r) => marketOf(r.coin) === market && r.traders >= p.minTraders);
    const mean = peers.length ? peers.reduce((a, r) => a + r.bias, 0) / peers.length : 0;
    for (const r of rows) if (marketOf(r.coin) === market) r.bias = Math.max(-1, Math.min(1, r.bias - mean));
  }
  const aggs = new Map(rows.map((r) => [r.coin, r]));
  const insert = db.prepare(`INSERT INTO signals(source, coin, side, opened_at, open_px, open_bias, open_traders, open_agree, peak_bias)
    VALUES('live',?,?,?,?,?,?,?,?)`);
  const close = db.prepare("UPDATE signals SET closed_at=?, close_px=?, close_reason=?, peak_bias=? WHERE id=?");
  const peak = db.prepare("UPDATE signals SET peak_bias=? WHERE id=?");

  tx(() => {
    for (const coin of new Set([...aggs.keys(), ...liveOpen.keys()])) {
      const market = marketOf(coin);
      if (!market) continue;
      const a = aggs.get(coin) ?? null;
      const cur = liveOpen.get(coin) ?? null;
      const r = step(cur, a, LIVE_PARAMS[market], now);
      if (r.closed && cur) {
        close.run(now, a?.px ?? cur.openPx, r.closed.reason, cur.peak, cur.id);
        liveOpen.delete(coin);
        log(`signal closed: ${coin} ${cur.side > 0 ? "LONG" : "SHORT"} (${r.closed.reason})`);
      } else if (r.opened) {
        const res = insert.run(coin, r.opened.side, r.opened.openedAt, r.opened.openPx, r.opened.openBias,
          r.opened.traders, r.opened.agree, r.opened.peak);
        liveOpen.set(coin, { ...r.opened, id: Number(res.lastInsertRowid) });
        log(`signal opened: ${coin} ${r.opened.side > 0 ? "LONG" : "SHORT"} consensus ${(r.opened.openBias * 100).toFixed(0)}`);
      } else if (cur && r.open) {
        peak.run(cur.peak, cur.id);
      }
    }
  });
}

/** Fill in 1h / 4h / 24h results for live signals whose horizon has passed. */
function scoreLiveSignals() {
  const now = Date.now();
  const pxAt = db.prepare("SELECT px FROM price_hist WHERE coin=? AND ts >= ? AND ts <= ? ORDER BY ts LIMIT 1");
  for (const h of HORIZONS) {
    const col = `ret_${h}h`;
    const due = db.prepare(`SELECT id, coin, side, opened_at, open_px FROM signals
      WHERE source='live' AND ${col} IS NULL AND opened_at <= ?`).all(now - h * 3_600_000) as
      { id: number; coin: string; side: number; opened_at: number; open_px: number }[];
    for (const s of due) {
      const t = s.opened_at + h * 3_600_000;
      const row = pxAt.get(s.coin, t, t + 2 * PRICE_BUCKET_MS) as { px: number } | undefined;
      if (row) db.prepare(`UPDATE signals SET ${col}=? WHERE id=?`).run(signedReturn(s.side, s.open_px, row.px), s.id);
    }
  }
}

function prune() {
  const cutoff = Date.now() - RETENTION_MS;
  db.prepare("DELETE FROM position_events WHERE ts < ?").run(cutoff);
  db.prepare("DELETE FROM coin_snapshots WHERE ts < ?").run(cutoff);
  db.prepare("DELETE FROM stock_seen WHERE last_seen < ?").run(cutoff);
  db.prepare("DELETE FROM price_hist WHERE ts < ?").run(Date.now() - 90 * 86_400_000);
}

// ---------------------------------------------------------------- main loop

type Job = { address: string; dex: Dex; firstTime: boolean };

/** Which (trader, dex) books to poll this cycle. */
function planCycle(): Job[] {
  const now = Date.now();
  const rows = db.prepare(`
    SELECT t.address, t.source, t.last_polled, t.last_polled_xyz,
      EXISTS(SELECT 1 FROM positions p WHERE p.address = t.address AND p.coin LIKE '${STOCK_DEX}:%') has_stocks,
      EXISTS(SELECT 1 FROM positions p WHERE p.address = t.address AND p.coin NOT LIKE '%:%') has_crypto
    FROM traders t WHERE t.active IN (1, 2) ORDER BY t.rank IS NULL, t.rank`).all() as {
      address: string; source: string; last_polled: number | null; last_polled_xyz: number | null;
      has_stocks: number; has_crypto: number;
    }[];
  const jobs: Job[] = [];
  for (const t of rows) {
    // Stock-picked traders are only followed on the stock dex.
    // Flat traders can only open something new; checking them every few minutes is enough.
    const cryptoDue = t.has_crypto || t.last_polled === null || now - t.last_polled > FLAT_RECHECK_MS;
    if (t.source !== "stocks" && cryptoDue) jobs.push({ address: t.address, dex: "", firstTime: t.last_polled === null });
    const stockDue = t.source === "stocks" || t.has_stocks || t.last_polled_xyz === null
      || now - t.last_polled_xyz > STOCK_RECHECK_MS;
    if (stockDue) jobs.push({ address: t.address, dex: STOCK_DEX, firstTime: t.last_polled_xyz === null });
  }
  return jobs;
}

async function main() {
  log("HL Signals worker starting");
  loadOpenSignals();
  startBot(db, log); // Hyperliquid bot: off unless HL_BOT_MODE is dry or live
  startTelegram(db, log); // Alerts trades to a Telegram channel: off unless TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set
  // Resume at the pace that worked last time.
  const saved = db.prepare("SELECT value FROM meta WHERE key='request_gap_ms'").get() as { value: string } | undefined;
  if (saved) requestGap = Math.min(MAX_GAP_MS, Math.max(REQUEST_GAP_MS, Number(saved.value)));
  let lastLb = 0;
  let cycle = 0;
  let streamStarted = false;
  let jobs: Job[] = [];
  let next = 0;
  let sweeps = 0;
  let starSince = Date.now();

  for (;;) {
    // The followed list changes once a day (DAILY_PICK_UTC_H). In between it stays fixed; the leaderboard is only
    // loaded for that pick (and once at start, for the scoring pool).
    const nowD = new Date();
    const today = nowD.toISOString().slice(0, 10);
    const pickDue = nowD.getUTCHours() >= DAILY_PICK_UTC_H && getMeta("daily_pick_day") !== today;
    if (!lastLb || pickDue) {
      try {
        await loadCandidates();
        lastLb = Date.now();
      } catch (e) {
        log("leaderboard failed:", (e as Error).message);
        if (!lastLb) { await sleep(30_000); continue; }
      }
    }
    const tracked0 = (db.prepare("SELECT COUNT(*) n FROM traders WHERE active=1").get() as { n: number }).n;
    if (lastLb && (pickDue || !tracked0)) selectTraders(true);
    try { if (runDailyReport(db)) log("daily report written"); } catch (e) { log("daily report failed:", (e as Error).message); }
    try { const n = reviewTrades(db); if (n) log(`entry review: ${n} trades`); } catch (e) { log("entry review failed:", (e as Error).message); }
    try {
      const tr = runTrustReview(db, readTrustNotes());
      if (tr) log(`trust review: ${tr.suggestions.length} suggestions, ${tr.wallets.filter((w) => w.status !== "ok").length} wallets flagged`);
    } catch (e) { log("trust review failed:", (e as Error).message); }
    await sendTrustReview(db, (json) => reviewMessage(JSON.parse(json) as TrustReview), log);

    const started = Date.now();
    try { await refreshPrices(); } catch (e) { log("prices failed:", (e as Error).message); }
    try { syncTrusted(db, tx); } catch (e) { log("admin trust sync failed:", (e as Error).message); }
    refreshTracked();
    if (!streamStarted && stockCoins.length && cryptoCoins.length) {
      watchTrades(() => [...cryptoCoins, ...stockCoins]);
      streamStarted = true;
    }

    // Requests start on a fixed cadence (not one after another) so network latency
    // doesn't stretch the cycle; the cadence alone keeps us under the rate limit.
    // The sweep is now a safety net (trades trigger reads directly), so it is spread over several
    // short rounds; snapshots and signals still refresh every round.
    if (next >= jobs.length) { jobs = planCycle(); next = 0; sweeps++; }
    const roundEnds = Date.now() + ROUND_MS;
    limitedThisCycle = false;
    let ok = 0, hotPolled = 0, skipped = 0;
    const inflight: Promise<void>[] = [];
    let hotTurn = false;
    let nextFast = Date.now() + FAST_MS;
    while (Date.now() < roundEnds) {
      if (Date.now() >= nextFast) { fastRound(); nextFast = Date.now() + FAST_MS; }
      // Every other request goes to a trader who just traded, so the sweep keeps moving.
      hotTurn = !hotTurn;
      const h = hotTurn || next >= jobs.length ? takeHot() : null;
      if (!h && next >= jobs.length) { await sleep(250); continue; } // sweep done: just wait for trades
      const j = h ?? jobs[next++];
      const key = `${j.address}|${j.dex}`;
      if (!h && Date.now() - (recentlyPolled.get(key) ?? 0) < 60_000) { skipped++; continue; }
      recentlyPolled.set(key, Date.now());
      if (h) hotPolled++;
      inflight.push(
        pollTrader(j.address, j.dex, j.firstTime)
          .then(() => { ok++; })
          .catch((e) => log(`poll ${j.address.slice(0, 10)} ${j.dex || "main"} failed:`, (e as Error).message)),
      );
      await sleep(requestGap);
    }
    await Promise.all(inflight);
    if (!limitedThisCycle) requestGap = Math.max(REQUEST_GAP_MS, Math.round(requestGap * 0.95));

    writeSnapshots();
    recordPrices();
    await resolveOpenTimes(3);
    try {
      updateLiveSignals();
      scoreLiveSignals();
    } catch (e) { log("signals failed:", (e as Error).message); }
    try {
      updateSetups(db, tx, log); // background only: not shown to users yet
      scoreSetups(db);
      runAdminActions();
      const fr = updateFreshRules(db, tx); // the Alerts page
      const xs = updateExitShadow(db, tx); // ladder exits, compared in the background
      if (xs) log(`exit shadow: ${xs} closed`);
      const tr = updateTrust(db, tx); // entry-quality grading, background only
      if (tr.opened || tr.graded) log(`trust: ${tr.opened} new trades, ${tr.graded} graded`);
      if (fr.basket) log(fr.basket);
      if (fr.opened || fr.closed) log(`fresh rules: ${fr.opened} opened, ${fr.closed} closed`);
    } catch (e) { log("setups failed:", (e as Error).message); }
    // Score a trader or two from their fills, and watch coins that a 90+ trader just opened.
    try {
      const pool = [...candidates].sort((a, b) => b.prelim - a.prelim).slice(0, SCORE_POOL).map((t) => t.address);
      for (const address of nextToScore(db, pool, SCORE_PER_ROUND)) {
        const n = await scoreTrader(db, info, address, async () => { await sleep(requestGap); });
        log(`score ${address.slice(0, 10)}: ${n} fills`);
      }
      const scored = (db.prepare("SELECT COUNT(*) n FROM trader_stats").get() as { n: number }).n;
      const checkAt = Date.now();
      if (scored >= STAR_MIN_SCORED) {
        const opened = updateStarWatch(db, starSince, checkAt);
        if (opened) log(`star watch: ${opened} new position(s) from 90+ traders`);
      }
      starSince = checkAt;
    } catch (e) { log("trader score failed:", (e as Error).message); }
    if (++cycle % 100 === 0) prune();
    const ms = Date.now() - started;
    const tracked = (db.prepare("SELECT COUNT(*) n FROM traders WHERE active=1").get() as { n: number }).n;
    setMeta("last_cycle_at", Date.now());
    setMeta("last_cycle_ms", ms);
    setMeta("tracked", tracked);
    setMeta("request_gap_ms", requestGap);
    log(`round ${cycle}: ${ok} books read (${hotPolled} right after a trade, ${skipped} skipped as fresh) in ${(ms / 1000).toFixed(1)}s; sweep ${sweeps} at ${next}/${jobs.length} (gap ${requestGap}ms)`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
