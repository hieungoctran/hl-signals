// Daily trust review (admins only, shown on /app/report and optionally sent to an admin Telegram chat):
//  1. Suggestions: the wallets the daily pick added in the last day, scored 90+ (★), best 3, not already Admin trust.
//  2. Health of every Admin trust wallet: the Alerts trades copied from it (ctx.trust), last 7 days against the 7
//     before, its copies still open, its own entries (trust.ts grades) and how deep its own account is under water.
//     Each wallet gets ok / watch / remove with the reasons. Nothing is removed automatically: an admin decides.
import type { DatabaseSync } from "node:sqlite";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const TRUST_REVIEW = {
  SUGGEST_MIN_SCORE: 0.9, // trader score 0–1 (★)
  SUGGEST_MAX: 3,
  MIN_CLOSED_7D: 5,       // closed copies in 7 days before a hit rate can say "remove"
  REMOVE_HIT: 0.6,        // hit rate under this (with enough trades) → remove
  WATCH_HIT_DROP: 0.2,    // hit rate 20 points lower than the 7 days before → watch
  WATCH_OPEN_R: -1.5,     // a copy still open at or under this R → watch
  REMOVE_OPEN_R: -3,      // … at or under this → remove
  WATCH_STRESS: 0.3,      // wallet's unrealized loss ≥ 30% of its account → watch
  REMOVE_STRESS: 0.5,     // ≥ 50% → remove
};

export type Suggestion = {
  address: string; name: string | null; score: number; trades: number | null; winRate: number | null; coins: number | null;
  holdMedH: number | null; roiWeek: number | null; roiMonth: number | null; source: string | null; holding: string[];
};
export type Period = { n: number; hits: number; hitRate: number | null; avgR: number | null; even: number; manual: number; avgH: number | null };
export type OpenCopy = { id: number; coin: string; side: number; r: number | null; ret: number; hours: number };
export type WalletHealth = {
  address: string; note: string | null; last7: Period; prev7: Period; all: Period; open: OpenCopy[]; worstOpenR: number | null;
  accountValue: number | null; upnl: number | null; stress: number | null;
  own: { n: number; good: number; bad: number; trust: number | null };
  status: "ok" | "watch" | "remove"; reasons: string[];
};
export type TrustReview = { day: string; at: number; suggestions: Suggestion[]; wallets: WalletHealth[] };

export function ensureTrustReviewTable(db: DatabaseSync) {
  db.exec("CREATE TABLE IF NOT EXISTS trust_reviews (day TEXT PRIMARY KEY, at INTEGER NOT NULL, json TEXT NOT NULL)");
}

const coinName = (c: string) => (c.startsWith("xyz:") ? c.slice(4) : c);
const pct = (x: number) => `${Math.round(x * 100)}%`;

function suggestions(db: DatabaseSync, trusted: Set<string>, now: number): Suggestion[] {
  const rows = db.prepare(`SELECT c.address, t.display_name, s.score, s.trades, s.wins, s.coins, s.hold_med_h, t.roi_week, t.roi_month, t.source
      FROM trader_changes c JOIN trader_stats s ON s.address = c.address LEFT JOIN traders t ON t.address = c.address
      WHERE c.action = 'add' AND c.at >= ? AND s.score >= ? GROUP BY c.address`)
    .all(now - DAY, TRUST_REVIEW.SUGGEST_MIN_SCORE) as {
      address: string; display_name: string | null; score: number; trades: number | null; wins: number | null; coins: number | null;
      hold_med_h: number | null; roi_week: number | null; roi_month: number | null; source: string | null }[];
  const held = db.prepare("SELECT coin FROM positions WHERE address = ? AND szi != 0 ORDER BY ABS(COALESCE(position_value, 0)) DESC LIMIT 5");
  return rows.filter((r) => !trusted.has(r.address.toLowerCase()))
    .map((r) => ({ ...r, winRate: r.trades ? (r.wins ?? 0) / r.trades : null }))
    .sort((a, b) => b.score - a.score || (b.winRate ?? 0) - (a.winRate ?? 0) || (b.trades ?? 0) - (a.trades ?? 0))
    .slice(0, TRUST_REVIEW.SUGGEST_MAX)
    .map((r) => ({
      address: r.address, name: r.display_name, score: r.score, trades: r.trades, winRate: r.winRate, coins: r.coins, holdMedH: r.hold_med_h,
      roiWeek: r.roi_week, roiMonth: r.roi_month, source: r.source,
      holding: (held.all(r.address) as { coin: string }[]).map((p) => coinName(p.coin)),
    }));
}

type Copy = { id: number; coin: string; side: number; entry: number; stop0: number | null; entry_at: number; closed_at: number | null;
  outcome: string | null; ret: number | null; mark_px: number | null };

function period(ts: Copy[]): Period {
  const closed = ts.filter((t) => t.closed_at != null && t.ret != null);
  const rs = closed.map((t) => (t.stop0 && t.stop0 !== t.entry ? t.ret! / (Math.abs(t.entry - t.stop0) / t.entry) : null)).filter((x): x is number => x != null);
  const hits = closed.filter((t) => t.outcome === "hit_target").length;
  return {
    n: closed.length, hits, hitRate: closed.length ? hits / closed.length : null, avgR: rs.length ? rs.reduce((s, x) => s + x, 0) / rs.length : null,
    even: closed.filter((t) => t.outcome === "breakeven").length, manual: closed.filter((t) => t.outcome === "manual_close").length,
    avgH: closed.length ? closed.reduce((s, t) => s + (t.closed_at! - t.entry_at), 0) / closed.length / HOUR : null,
  };
}

function health(db: DatabaseSync, address: string, note: string | null, prev: WalletHealth | undefined, now: number): WalletHealth {
  const T = TRUST_REVIEW;
  const copies = db.prepare(`SELECT s.id, s.coin, s.side, s.entry, s.stop0, s.entry_at, s.closed_at, s.outcome, s.ret, pr.mark_px
      FROM setups s LEFT JOIN prices pr ON pr.coin = s.coin
      WHERE s.entry_at IS NOT NULL AND s.params_id LIKE 'fresh:%' AND json_extract(s.ctx, '$.trust') = ?`).all(address) as Copy[];
  const closedIn = (from: number, to: number) => copies.filter((t) => t.closed_at != null && t.closed_at >= from && t.closed_at < to);
  const last7 = period(closedIn(now - 7 * DAY, now + 1)), prev7 = period(closedIn(now - 14 * DAY, now - 7 * DAY)), all = period(copies);
  const open: OpenCopy[] = copies.filter((t) => t.closed_at == null && t.mark_px).map((t) => {
    const ret = t.side * (t.mark_px! / t.entry - 1);
    const d = t.stop0 && t.stop0 !== t.entry ? Math.abs(t.entry - t.stop0) / t.entry : null;
    return { id: t.id, coin: coinName(t.coin), side: t.side, r: d ? ret / d : null, ret, hours: (now - t.entry_at) / HOUR };
  }).sort((a, b) => (a.r ?? a.ret) - (b.r ?? b.ret));
  const rsOpen = open.map((o) => o.r).filter((x): x is number => x != null);
  const worstOpenR = rsOpen.length ? Math.min(...rsOpen) : null;

  const acct = db.prepare("SELECT COALESCE(account_value, 0) + COALESCE(stock_account_value, 0) av, trust FROM traders WHERE address = ?").get(address) as
    { av: number; trust: number | null } | undefined;
  const upnl = (db.prepare("SELECT SUM(upnl) u FROM positions WHERE address = ? AND szi != 0").get(address) as { u: number | null }).u;
  const accountValue = acct?.av || null;
  const stress = accountValue && upnl != null && upnl < 0 ? -upnl / accountValue : upnl != null ? 0 : null;
  const g = db.prepare(`SELECT COUNT(*) n, SUM(grade = 1) good, SUM(grade = -1) bad FROM trader_trades
      WHERE address = ? AND grade IS NOT NULL AND opened_at >= ?`).get(address, now - 30 * DAY) as { n: number; good: number | null; bad: number | null };
  const own = { n: g.n, good: g.good ?? 0, bad: g.bad ?? 0, trust: acct?.trust ?? null };

  const remove: string[] = [], watch: string[] = [];
  if (last7.n >= T.MIN_CLOSED_7D && last7.hitRate != null && last7.hitRate < T.REMOVE_HIT)
    remove.push(`7 ngày: chỉ ${last7.hits}/${last7.n} lệnh copy chạm target (${pct(last7.hitRate)}, dưới ${pct(T.REMOVE_HIT)})`);
  if (last7.n >= T.MIN_CLOSED_7D && last7.avgR != null && last7.avgR < 0) remove.push(`7 ngày: R trung bình âm (${last7.avgR.toFixed(2)}R)`);
  const worst = open[0];
  if (worstOpenR != null && worstOpenR <= T.REMOVE_OPEN_R) remove.push(`${worst.coin} đang ${worstOpenR.toFixed(1)}R (giữ ${Math.round(worst.hours)}h)`);
  else if (worstOpenR != null && worstOpenR <= T.WATCH_OPEN_R) watch.push(`${worst.coin} đang ${worstOpenR.toFixed(1)}R (giữ ${Math.round(worst.hours)}h)`);
  if (stress != null && stress >= T.REMOVE_STRESS) remove.push(`tài khoản ví đang lỗ chưa chốt ${pct(stress)} giá trị tài khoản`);
  else if (stress != null && stress >= T.WATCH_STRESS) watch.push(`tài khoản ví đang lỗ chưa chốt ${pct(stress)} giá trị tài khoản`);
  if (last7.hitRate != null && prev7.hitRate != null && prev7.hitRate - last7.hitRate >= T.WATCH_HIT_DROP)
    watch.push(`tỉ lệ chạm target giảm từ ${pct(prev7.hitRate)} xuống ${pct(last7.hitRate)} so với 7 ngày trước`);

  let status: WalletHealth["status"] = remove.length ? "remove" : watch.length ? "watch" : "ok";
  // A second day on watch that got worse (deeper open copy, deeper account loss or a lower hit rate) becomes remove.
  if (status === "watch" && prev && prev.status !== "ok") {
    const worse = (worstOpenR != null && prev.worstOpenR != null && worstOpenR < prev.worstOpenR)
      || (stress != null && prev.stress != null && stress > prev.stress)
      || (last7.hitRate != null && prev.last7.hitRate != null && last7.hitRate < prev.last7.hitRate);
    if (worse) { status = "remove"; remove.push("2 ngày liền ở mức Theo dõi và đang xấu đi"); }
  }
  return { address, note, last7, prev7, all, open, worstOpenR, accountValue, upnl, stress, own, status, reasons: [...remove, ...watch] };
}

/** The review as of now. `trust` is the Admin trust list with its notes; `prev` is yesterday's review (for the 2-day rule). */
export function buildTrustReview(db: DatabaseSync, trust: { address: string; note: string | null }[], prev: TrustReview | null, now = Date.now()): TrustReview {
  const prevBy = new Map((prev?.wallets ?? []).map((w) => [w.address, w]));
  const wallets = trust.map((w) => health(db, w.address.toLowerCase(), w.note, prevBy.get(w.address.toLowerCase()), now));
  const rank = { remove: 0, watch: 1, ok: 2 };
  wallets.sort((a, b) => rank[a.status] - rank[b.status]);
  return {
    day: new Date(now + 7 * HOUR).toISOString().slice(0, 10), at: now,
    suggestions: suggestions(db, new Set(trust.map((w) => w.address.toLowerCase())), now), wallets,
  };
}

/** The review stored for the latest day before `day`, if any. */
export function previousReview(db: DatabaseSync, day: string): TrustReview | null {
  const row = db.prepare("SELECT json FROM trust_reviews WHERE day < ? ORDER BY day DESC LIMIT 1").get(day) as { json: string } | undefined;
  return row ? (JSON.parse(row.json) as TrustReview) : null;
}

/** Once a day from 07:15 Vietnam time (after the 07:00 pick): build and store the review. Returns it when it ran. */
export function runTrustReview(db: DatabaseSync, trust: { address: string; note: string | null }[] | null, now = Date.now()): TrustReview | null {
  if (!trust) return null; // users.db unreadable: try again next round
  const vn = new Date(now + 7 * HOUR);
  if (vn.getUTCHours() * 60 + vn.getUTCMinutes() < 7 * 60 + 15) return null;
  const day = vn.toISOString().slice(0, 10);
  if (db.prepare("SELECT 1 FROM trust_reviews WHERE day = ?").get(day)) return null;
  const review = buildTrustReview(db, trust, previousReview(db, day), now);
  db.prepare("INSERT OR REPLACE INTO trust_reviews(day, at, json) VALUES(?, ?, ?)").run(day, now, JSON.stringify(review));
  return review;
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The admin Telegram summary (HTML). */
export function reviewMessage(r: TrustReview): string {
  const icon = { ok: "✅", watch: "🟡", remove: "🔴" };
  const label = { ok: "Ổn", watch: "Theo dõi", remove: "Cân nhắc gỡ" };
  const lines = [`<b>Trust review ${r.day}</b>`, "", "<b>Gợi ý pro trader mới</b>"];
  if (!r.suggestions.length) lines.push("Hôm nay không có ví mới đủ chuẩn (score ≥ 90).");
  for (const s of r.suggestions)
    lines.push(`• <code>${s.address}</code>${s.name ? ` (${esc(s.name)})` : ""}: score ${Math.round(s.score * 100)}` +
      (s.trades != null ? `, ${s.trades} lệnh, thắng ${s.winRate != null ? pct(s.winRate) : "—"}` : "") +
      (s.roiMonth != null ? `, ROI tháng ${(s.roiMonth * 100).toFixed(0)}%` : "") + (s.holding.length ? `, đang giữ ${esc(s.holding.join(", "))}` : ""));
  lines.push("", "<b>Sức khỏe trust wallet</b>");
  for (const w of r.wallets) {
    const name = w.note ? `${esc(w.note)} (${short(w.address)})` : short(w.address);
    const p = w.last7;
    lines.push(`${icon[w.status]} <b>${name}</b>: ${label[w.status]} · 7 ngày ${p.n ? `${p.hits}/${p.n} chạm target` : "chưa có lệnh chốt"}` +
      (w.open.length ? ` · ${w.open.length} lệnh đang mở` : ""));
    for (const why of w.reasons) lines.push(`   – ${esc(why)}`);
  }
  lines.push("", `<a href="https://otterspeed.com/app/report">otterspeed.com/app/report</a>`);
  return lines.join("\n");
}
