// Daily review of the live Alerts trades (fresh:* rules): what worked, what lost, and filters worth trying.
// Runs once a day after the trader pick (worker/index.ts) and stores one JSON report per day in daily_reports;
// the admin page /app/report shows it. Suggestions are never applied by themselves: rules change only on approval.
import type { DatabaseSync } from "node:sqlite";
import { FRESH_RULES, type EntryContext } from "./fresh-rules.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A group is only judged with at least this many closed trades. */
const MIN_GROUP = 10;
/** A filter must drop at least this many trades, and keep at least this share of them. */
const MIN_DROPPED = 5, MIN_KEPT = 0.6;
/** What the backtest led us to expect per trade (docs/signal-rules.md), to compare live against. */
const EXPECTED: Record<string, { win: number; avgR: number }> = {
  crypto: { win: 0.58, avgR: 0.64 }, // ladder, no time limit
  stocks: { win: 0.9, avgR: 0.35 },  // all out at +0.5R
};

export function ensureReportTable(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS daily_reports (day TEXT PRIMARY KEY, at INTEGER NOT NULL, json TEXT NOT NULL)`);
}

type Trade = {
  id: number; rule: string; coin: string; side: number; market: "crypto" | "stocks"; entryAt: number; closedAt: number;
  r: number; win: boolean; outcome: string; holdH: number; mfeR: number; maeR: number; ctx: EntryContext | null;
};
export type Stats = { n: number; wins: number; win: number; avgR: number; totalR: number };
export type Group = { feature: string; value: string; all: Stats; firstHalf: Stats; secondHalf: Stats; flag: boolean };
export type Suggestion = {
  text: string; feature: string; value: string; dropped: number; droppedLosers: number;
  before: Stats; after: Stats; afterFirstHalf: Stats; afterSecondHalf: Stats;
};
export type MarketReport = {
  market: "crypto" | "stocks"; expected: { win: number; avgR: number };
  all: Stats; last24h: Stats; last7d: Stats; open: number;
  outcomes: Record<string, number>; longestLosingStreak: number; maxDrawdownR: number; avgHoldH: number;
  losers: { n: number; avgMfeR: number; wentHalfRFirst: number }; winners: { n: number; avgMaeR: number; deepPullback: number };
  groups: Group[]; suggestions: Suggestion[]; withContext: number;
  /** Trades closed by the basket take-profit, and what the same trades did when left to their own exit (hidden). */
  basket: { trades: number; closes: number; r: number; aloneDone: number; aloneR: number; aloneOpen: number };
};
export type DailyReport = { day: string; at: number; since: number | null; markets: MarketReport[]; exits: ExitRow[]; notes: string[] };
type ExitRow = { market: string; exit: string; n: number; avgR: number; win: number; liveAvgR: number; liveWin: number };

const stats = (ts: Trade[]): Stats => {
  const wins = ts.filter((t) => t.win).length, totalR = ts.reduce((a, t) => a + t.r, 0);
  return { n: ts.length, wins, win: ts.length ? wins / ts.length : 0, avgR: ts.length ? totalR / ts.length : 0, totalR };
};
const pct = (x: number) => `${Math.round(x * 100)}%`;
const fR = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`;

/** The features each closed trade is grouped by. Values are short labels; null = unknown (no context recorded). */
const FEATURES: { name: string; label: (t: Trade) => string | null }[] = [
  { name: "Chiều lệnh", label: (t) => (t.side > 0 ? "Long" : "Short") },
  // Which rule entered: stocks run two; crypto moved from v1 to v2 on Dec 11, 2026.
  { name: "Luật vào", label: (t) => (t.rule.endsWith(":pick") ? "Admin pick" : t.rule.endsWith(":trust") ? "Admin trust" : t.rule.endsWith(":trustdip") ? "Ví trust lỗ (theo ngưỡng từng ví)" : t.rule === "fresh:stocks:top5" || t.rule === "fresh:crypto:top5" ? "Trader ≥ 95 lỗ ≥ 10% + đa số" : t.rule === "fresh:stocks:dip" ? "≥ 3 trader score ≥ 95 lỗ ≥ 3%" : t.rule === "fresh:crypto:v2" ? "≥ 5 trader vào trong 4h"
    : t.market === "stocks" ? "Đồng thuận + lệnh mới" : "Đồng thuận top 25% (cũ)") },
  { name: "Giờ vào (VN)", label: (t) => { const h = t.ctx?.hourVN ?? (new Date(t.entryAt).getUTCHours() + 7) % 24; return h < 6 ? "00–06h" : h < 12 ? "06–12h" : h < 18 ? "12–18h" : "18–24h"; } },
  { name: "Mã", label: (t) => t.coin.replace(/^xyz:/, "") },
  { name: "BTC 24h", label: (t) => { const x = t.ctx?.btc24; return x === null || x === undefined ? null : x < -0.03 ? "giảm > 3%" : x < 0 ? "giảm 0–3%" : x < 0.03 ? "tăng 0–3%" : "tăng > 3%"; } },
  { name: "Cùng chiều BTC 24h", label: (t) => { const x = t.ctx?.btc24; return x === null || x === undefined ? null : Math.sign(x) === t.side ? "Thuận BTC" : "Ngược BTC"; } },
  { name: "Mã đã chạy 4h theo chiều lệnh", label: (t) => {
    const c = t.ctx; if (!c || c.coin4 === null) return null;
    const m = (t.side * c.coin4) / c.vol; return m > 0.5 ? "đã chạy > 0.5 vol (đuổi giá)" : m > 0 ? "chạy 0–0.5 vol" : "đang ngược chiều"; } },
  { name: "Số trader", label: (t) => { const n = t.ctx?.traders; return n === undefined ? null : n < 12 ? "< 12" : n < 25 ? "12–24" : "≥ 25"; } },
  { name: "Lệnh mới cùng chiều", label: (t) => { const n = t.ctx?.fresh; return n === undefined ? null : n <= 2 ? "2" : n <= 4 ? "3–4" : "≥ 5"; } },
  { name: "Độ biến động ngày", label: (t) => { const v = t.ctx?.vol; return v === undefined ? null : v < 0.03 ? "< 3%" : v < 0.06 ? "3–6%" : "> 6%"; } },
  { name: "Funding", label: (t) => { const f = t.ctx?.funding; return f === null || f === undefined ? null : Math.sign(f) === t.side ? "phe mình trả funding" : "phe mình nhận funding"; } },
  { name: "Trust trung bình", label: (t) => { const x = t.ctx?.avgTrust; return x === null || x === undefined ? null : x < 45 ? "< 45" : x < 55 ? "45–55" : "> 55"; } },
];

function loadTrades(db: DatabaseSync): { closed: Trade[]; open: Map<string, number>; since: number | null } {
  const ids = FRESH_RULES.map((r) => r.id);
  const marketOf = new Map(FRESH_RULES.map((r) => [r.id, r.market as "crypto" | "stocks"]));
  const rows = db.prepare(`SELECT id, params_id, coin, side, state, entry_at, closed_at, entry, COALESCE(stop0, stop) stop0, ret, outcome, hi, lo, ctx
    FROM setups WHERE params_id IN (${ids.map(() => "?").join(",")}) AND entry_at IS NOT NULL ORDER BY closed_at`).all(...ids) as {
      id: number; params_id: string; coin: string; side: number; state: string; entry_at: number; closed_at: number | null; entry: number;
      stop0: number; ret: number | null; outcome: string | null; hi: number | null; lo: number | null; ctx: string | null }[];
  const open = new Map<string, number>();
  const closed: Trade[] = [];
  for (const x of rows) {
    const market = marketOf.get(x.params_id)!;
    if (x.state !== "closed" || x.ret === null || !x.closed_at) { open.set(market, (open.get(market) ?? 0) + 1); continue; }
    const R = Math.abs(x.entry - x.stop0) / x.entry;
    if (!R) continue;
    const hi = x.hi ?? x.entry, lo = x.lo ?? x.entry;
    const mfe = (x.side > 0 ? hi / x.entry - 1 : 1 - lo / x.entry) / R;
    const mae = (x.side > 0 ? 1 - lo / x.entry : hi / x.entry - 1) / R;
    let ctx: EntryContext | null = null;
    try { ctx = x.ctx ? JSON.parse(x.ctx) : null; } catch { ctx = null; }
    closed.push({ id: x.id, rule: x.params_id, coin: x.coin, side: x.side, market, entryAt: x.entry_at, closedAt: x.closed_at, r: x.ret / R, win: x.ret > 0,
      outcome: x.outcome ?? "closed", holdH: (x.closed_at - x.entry_at) / HOUR, mfeR: Math.max(0, mfe), maeR: Math.max(0, mae), ctx });
  }
  return { closed, open, since: rows.length ? Math.min(...rows.map((r) => r.entry_at)) : null };
}

function basketFor(db: DatabaseSync, ts: Trade[]): MarketReport["basket"] {
  const b = ts.filter((t) => t.outcome === "basket_tp");
  const out = { trades: b.length, closes: new Set(b.map((t) => t.closedAt)).size, r: b.reduce((a, t) => a + t.r, 0), aloneDone: 0, aloneR: 0, aloneOpen: 0 };
  if (!b.length || !(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='setup_exits'").get() as { n: number }).n) return out;
  const q = db.prepare("SELECT closed_at, ret_r FROM setup_exits WHERE setup_id = ? AND exit_id = 'no_basket'");
  for (const t of b) {
    const x = q.get(t.id) as { closed_at: number | null; ret_r: number | null } | undefined;
    if (!x) continue;
    if (x.closed_at !== null && x.ret_r !== null) { out.aloneDone++; out.aloneR += x.ret_r; } else out.aloneOpen++;
  }
  return out;
}

function marketReport(db: DatabaseSync, market: "crypto" | "stocks", ts: Trade[], open: number, now: number): MarketReport {
  ts = [...ts].sort((a, b) => a.closedAt - b.closedAt);
  // Streak and drawdown, in closing order.
  let streak = 0, longest = 0, eq = 0, peak = 0, dd = 0;
  for (const t of ts) {
    streak = t.win ? 0 : streak + 1; longest = Math.max(longest, streak);
    eq += t.r; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq);
  }
  const outcomes: Record<string, number> = {};
  for (const t of ts) outcomes[t.outcome] = (outcomes[t.outcome] ?? 0) + 1;
  const losers = ts.filter((t) => !t.win), winners = ts.filter((t) => t.win);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : 0);

  // Halves by entry time, so a group or filter has to hold up in both.
  const mid = ts.length ? [...ts].sort((a, b) => a.entryAt - b.entryAt)[Math.floor(ts.length / 2)].entryAt : 0;
  const A = (xs: Trade[]) => xs.filter((t) => t.entryAt < mid), B = (xs: Trade[]) => xs.filter((t) => t.entryAt >= mid);
  const all = stats(ts);

  const groups: Group[] = [];
  const suggestions: Suggestion[] = [];
  for (const f of FEATURES) {
    const byVal = new Map<string, Trade[]>();
    for (const t of ts) { const v = f.label(t); if (v !== null) (byVal.get(v) ?? byVal.set(v, []).get(v)!).push(t); }
    for (const [value, g] of byVal) {
      const gs = stats(g);
      const flag = g.length >= MIN_GROUP && (gs.win <= all.win - 0.15 || (gs.avgR < 0 && all.avgR > 0));
      groups.push({ feature: f.name, value, all: gs, firstHalf: stats(A(g)), secondHalf: stats(B(g)), flag });
      // As a filter: drop this group's trades. Worth suggesting only if it helps in both halves.
      if (g.length < MIN_DROPPED) continue;
      const kept = ts.filter((t) => f.label(t) !== value);
      if (kept.length < MIN_KEPT * ts.length) continue;
      const after = stats(kept), a = stats(A(kept)), b = stats(B(kept)), a0 = stats(A(ts)), b0 = stats(B(ts));
      if (!(after.avgR > all.avgR && a.avgR >= a0.avgR && b.avgR >= b0.avgR && after.win >= all.win)) continue;
      const droppedLosers = g.filter((t) => !t.win).length;
      suggestions.push({
        feature: f.name, value, dropped: g.length, droppedLosers, before: all, after, afterFirstHalf: a, afterSecondHalf: b,
        text: `Bỏ lệnh khi "${f.name}" = ${value}: loại ${g.length} lệnh (${droppedLosers} lệnh thua), winrate ${pct(all.win)} → ${pct(after.win)}, ` +
          `trung bình ${fR(all.avgR)} → ${fR(after.avgR)}/lệnh, tổng ${fR(all.totalR)} → ${fR(after.totalR)}.`,
      });
    }
  }
  suggestions.sort((x, y) => (y.after.avgR - y.before.avgR) - (x.after.avgR - x.before.avgR));
  groups.sort((x, y) => Number(y.flag) - Number(x.flag) || x.feature.localeCompare(y.feature) || y.all.n - x.all.n);

  return {
    market, expected: EXPECTED[market], all, open,
    last24h: stats(ts.filter((t) => t.closedAt >= now - DAY)), last7d: stats(ts.filter((t) => t.closedAt >= now - 7 * DAY)),
    outcomes, longestLosingStreak: longest, maxDrawdownR: dd, avgHoldH: avg(ts.map((t) => t.holdH)),
    losers: { n: losers.length, avgMfeR: avg(losers.map((t) => t.mfeR)), wentHalfRFirst: losers.filter((t) => t.mfeR >= 0.5).length },
    winners: { n: winners.length, avgMaeR: avg(winners.map((t) => t.maeR)), deepPullback: winners.filter((t) => t.maeR >= 0.7).length },
    groups, suggestions: suggestions.slice(0, 5), withContext: ts.filter((t) => t.ctx).length, basket: basketFor(db, ts),
  };
}

function exitRows(db: DatabaseSync): ExitRow[] {
  if (!(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='setup_exits'").get() as { n: number }).n) return [];
  const marketOf = new Map(FRESH_RULES.map((r) => [r.id, r.market]));
  return (db.prepare(`SELECT s.params_id rule, x.exit_id, COUNT(*) n, AVG(x.ret_r) avg_r, AVG(x.ret_r > 0) win,
      AVG(s.ret / (ABS(s.entry - COALESCE(s.stop0, s.stop)) / s.entry)) live_r, AVG(s.ret > 0) live_win
    FROM setup_exits x JOIN setups s ON s.id = x.setup_id
    WHERE x.closed_at IS NOT NULL AND s.state = 'closed' GROUP BY s.params_id, x.exit_id`).all() as
    { rule: string; exit_id: string; n: number; avg_r: number; win: number; live_r: number; live_win: number }[])
    .filter((r) => marketOf.has(r.rule))
    .map((r) => ({ market: marketOf.get(r.rule)!, exit: r.exit_id, n: r.n, avgR: r.avg_r, win: r.win, liveAvgR: r.live_r, liveWin: r.live_win }));
}

/** Plain-language takeaways from the numbers (Vietnamese: the report is for the owner). */
function notesFor(m: MarketReport, exits: ExitRow[]): string[] {
  const name = m.market === "crypto" ? "Crypto" : "Stocks";
  const out: string[] = [];
  if (m.all.n < MIN_GROUP) { out.push(`${name}: mới có ${m.all.n} lệnh đóng, chưa đủ để rút kết luận (cần ít nhất ${MIN_GROUP}).`); return out; }
  const gap = m.all.avgR - m.expected.avgR;
  out.push(`${name}: ${m.all.n} lệnh đóng, winrate ${pct(m.all.win)} (backtest ${pct(m.expected.win)}), trung bình ${fR(m.all.avgR)}/lệnh ` +
    `(backtest ${fR(m.expected.avgR)}), tổng ${fR(m.all.totalR)}. ${gap < -0.2 ? "Đang kém backtest rõ rệt." : gap > 0.2 ? "Đang tốt hơn backtest." : "Gần với backtest."}`);
  if (m.longestLosingStreak >= 4) out.push(`${name}: chuỗi thua dài nhất ${m.longestLosingStreak} lệnh, sụt tối đa ${fR(-m.maxDrawdownR)}. Nên giới hạn số lệnh mở cùng lúc nếu chuỗi thua kéo dài.`);
  if (m.losers.n >= 5 && m.losers.wentHalfRFirst / m.losers.n >= 0.4)
    out.push(`${name}: ${m.losers.wentHalfRFirst}/${m.losers.n} lệnh thua đã từng lời ≥ 0.5R trước khi quay đầu. Cân nhắc khóa lời sớm hơn (ví dụ dời cắt lỗ khi đạt 0.5R).`);
  if (m.winners.n >= 5 && m.winners.deepPullback / m.winners.n >= 0.3)
    out.push(`${name}: ${m.winners.deepPullback}/${m.winners.n} lệnh thắng từng bị kéo ngược ≥ 0.7R. Cắt lỗ đang sát; nới cắt lỗ có thể làm giảm số lệnh bị quét.`);
  for (const g of m.groups.filter((x) => x.flag).slice(0, 3))
    out.push(`${name}: nhóm "${g.feature}: ${g.value}" yếu (${g.all.n} lệnh, winrate ${pct(g.all.win)}, ${fR(g.all.avgR)}/lệnh).`);
  const bk = m.basket;
  if (bk.trades) {
    const done = bk.aloneDone ? ` Cùng các lệnh đó nếu để tự chạy: ${fR(bk.aloneR)} trên ${bk.aloneDone} lệnh đã kết thúc${bk.aloneOpen ? `, ${bk.aloneOpen} lệnh vẫn đang chạy` : ""}.` : "";
    out.push(`${name}: chốt lời cả giỏ ${bk.closes} lần (${bk.trades} lệnh), thu ${fR(bk.r)}.${done}`);
  }
  if (!m.suggestions.length) out.push(`${name}: chưa có bộ lọc nào giúp ích ở cả hai nửa dữ liệu.`);
  for (const e of exits.filter((x) => x.market === m.market && x.n >= MIN_GROUP))
    if (e.avgR - e.liveAvgR > 0.15) out.push(`${name}: cách thoát "${e.exit}" (chạy ẩn) đang tốt hơn cách đang dùng: ${fR(e.avgR)} so với ${fR(e.liveAvgR)}/lệnh trên ${e.n} lệnh.`);
  return out;
}

export function buildReport(db: DatabaseSync, now = Date.now()): DailyReport {
  const { closed, open, since } = loadTrades(db);
  const exits = exitRows(db);
  const markets = (["crypto", "stocks"] as const).map((m) => marketReport(db, m, closed.filter((t) => t.market === m), open.get(m) ?? 0, now));
  return { day: new Date(now + 7 * HOUR).toISOString().slice(0, 10), at: now, since, markets, exits, notes: markets.flatMap((m) => notesFor(m, exits)) };
}

/** Once a day from 07:15 Vietnam time (after the 07:00 trader pick): build and store the report. True when it ran. */
export function runDailyReport(db: DatabaseSync, now = Date.now()): boolean {
  const vn = new Date(now + 7 * HOUR);
  if (vn.getUTCHours() * 60 + vn.getUTCMinutes() < 7 * 60 + 15) return false;
  const day = vn.toISOString().slice(0, 10);
  if (db.prepare("SELECT 1 FROM daily_reports WHERE day = ?").get(day)) return false;
  const report = buildReport(db, now);
  db.prepare("INSERT OR REPLACE INTO daily_reports(day, at, json) VALUES(?, ?, ?)").run(day, now, JSON.stringify(report));
  return true;
}
