// Review of each Alerts entry (fresh:* rules) once its trade is closed: was the entry effective, and if not, why.
// The worker scores every closed trade once (setups.review, JSON); analyzeReviews() then compares trades with and
// without each reason to find what to avoid. Nothing here changes a rule: suggestions only apply on approval.
import type { DatabaseSync } from "node:sqlite";
import { FRESH_RULES, type EntryContext } from "./fresh-rules.ts";

const HOUR = 3_600_000;
/** Reasons that need the hours after the entry (the crowd's reaction) wait this long before the review. */
const REACTION_H = 4;
/** A reason is only judged with at least this many trades having it. */
const MIN_WITH = 10;

export type ReasonCode = "chase" | "near_extreme" | "against_btc" | "thin" | "high_vol" | "crowd_exit" | "early_pullback";
export const REASONS: Record<ReasonCode, string> = {
  chase: "Đuổi giá",
  near_extreme: "Vào sát đỉnh/đáy 24h",
  against_btc: "Ngược BTC",
  thin: "Đồng thuận mỏng",
  high_vol: "Biến động cao",
  crowd_exit: "Đám đông bỏ chạy",
  early_pullback: "Bị kéo ngược ngay",
};
export type Verdict = "good" | "fair" | "poor";
export const VERDICTS: Record<Verdict, string> = { good: "Hiệu quả", fair: "Tạm được", poor: "Kém" };

export type EntryReview = {
  v: 1; verdict: Verdict; r: number; mfeR: number; maeR: number;
  mae1hR: number | null;      // worst point in the first hour, in R
  toHalfRH: number | null;    // hours until +0.5R (null = never)
  rangePos: number | null;    // where the entry sat in the 24h range before it: 0 = low, 1 = high
  hourBucket: string;         // Vietnam time
  reasons: ReasonCode[];      // why the entry was not right
  unknown: ReasonCode[];      // reasons that could not be checked (missing data)
  detail: Partial<Record<ReasonCode, string>>;
};

export function ensureReviewColumn(db: DatabaseSync) {
  const cols = (db.prepare("PRAGMA table_info(setups)").all() as { name: string }[]).map((c) => c.name);
  if (cols.length && !cols.includes("review")) db.exec("ALTER TABLE setups ADD COLUMN review TEXT");
}

const pctS = (x: number) => `${(Math.abs(x) * 100).toFixed(1)}%`;
const hourBucket = (h: number) => (h < 6 ? "00–06h" : h < 12 ? "06–12h" : h < 18 ? "12–18h" : "18–24h");

/** Score every closed trade not reviewed yet (and old enough to see the crowd's reaction). Returns how many. */
export function reviewTrades(db: DatabaseSync, now = Date.now()): number {
  const ids = FRESH_RULES.map((r) => r.id);
  const marketOf = new Map(FRESH_RULES.map((r) => [r.id, r.market]));
  const todo = db.prepare(`SELECT id, params_id, coin, side, entry_at, closed_at, entry, COALESCE(stop0, stop) stop0, ret, hi, lo, ctx
    FROM setups WHERE state = 'closed' AND review IS NULL AND entry_at IS NOT NULL AND ret IS NOT NULL AND closed_at IS NOT NULL
      AND entry_at <= ? AND params_id IN (${ids.map(() => "?").join(",")})`).all(now - REACTION_H * HOUR, ...ids) as {
    id: number; params_id: string; coin: string; side: number; entry_at: number; closed_at: number; entry: number; stop0: number;
    ret: number; hi: number | null; lo: number | null; ctx: string | null }[];
  if (!todo.length) return 0;

  // "High volatility" is relative: the top quarter of the volatility seen on this market's entries.
  const volCut = new Map<string, number>();
  for (const m of ["crypto", "stocks"]) {
    const vs: number[] = [];
    for (const r of db.prepare(`SELECT ctx FROM setups WHERE ctx IS NOT NULL AND entry_at IS NOT NULL AND params_id IN (${ids.map(() => "?").join(",")})`)
      .all(...ids.filter((i) => marketOf.get(i) === m)) as { ctx: string }[]) {
      try { const v = (JSON.parse(r.ctx) as EntryContext).vol; if (v) vs.push(v); } catch { /* skip */ }
    }
    if (vs.length >= 10) { vs.sort((a, b) => a - b); volCut.set(m, vs[Math.floor(vs.length * 0.75)]); }
  }
  const pts = db.prepare("SELECT ts, px FROM price_hist WHERE coin = ? AND ts >= ? AND ts <= ? ORDER BY ts");
  const evMin = (db.prepare("SELECT MIN(ts) t FROM position_events").get() as { t: number | null }).t;
  const events = db.prepare("SELECT address, kind, old_szi, new_szi, ntl FROM position_events WHERE coin = ? AND ts > ? AND ts <= ?");
  const save = db.prepare("UPDATE setups SET review = ? WHERE id = ?");

  for (const t of todo) {
    const R = Math.abs(t.entry - t.stop0) / t.entry;
    let ctx: EntryContext | null = null;
    try { ctx = t.ctx ? JSON.parse(t.ctx) : null; } catch { ctx = null; }
    const s = t.side, move = (px: number) => (s * (px / t.entry - 1)) / R;
    const r = R ? t.ret / R : 0;
    const hi = t.hi ?? t.entry, lo = t.lo ?? t.entry;
    const mfeR = R ? Math.max(0, s > 0 ? move(hi) : move(lo)) : 0;
    const maeR = R ? Math.max(0, -(s > 0 ? move(lo) : move(hi))) : 0;

    const after = pts.all(t.coin, t.entry_at, t.closed_at) as { ts: number; px: number }[];
    const firstHour = after.filter((p) => p.ts <= t.entry_at + HOUR);
    const mae1hR = R && firstHour.length ? Math.max(0, ...firstHour.map((p) => -move(p.px))) : null;
    const half = R ? after.find((p) => move(p.px) >= 0.5) : undefined;
    const toHalfRH = half ? (half.ts - t.entry_at) / HOUR : null;
    const before = pts.all(t.coin, t.entry_at - 24 * HOUR, t.entry_at) as { ts: number; px: number }[];
    let rangePos: number | null = null;
    if (before.length >= 8) {
      const h = Math.max(t.entry, ...before.map((p) => p.px)), l = Math.min(t.entry, ...before.map((p) => p.px));
      rangePos = h > l ? (t.entry - l) / (h - l) : null;
    }

    const reasons: ReasonCode[] = [], unknown: ReasonCode[] = [];
    const detail: EntryReview["detail"] = {};
    const check = (code: ReasonCode, v: boolean | null, why?: string) => {
      if (v === null) unknown.push(code);
      else if (v) { reasons.push(code); if (why) detail[code] = why; }
    };
    // Chasing: the coin had already run in our direction more than 0.75 × its daily volatility in the 4h before.
    check("chase", ctx && ctx.coin4 !== null && ctx.vol ? s * ctx.coin4 > 0.75 * ctx.vol : null,
      ctx?.coin4 != null ? `đã ${ctx.coin4 > 0 ? "tăng" : "giảm"} ${pctS(ctx.coin4)} trong 4h trước khi vào (${(Math.abs(ctx.coin4) / ctx.vol).toFixed(1)} vol)` : undefined);
    check("near_extreme", rangePos === null ? null : s > 0 ? rangePos >= 0.85 : rangePos <= 0.15,
      rangePos !== null ? `vào ở ${Math.round(rangePos * 100)}% biên độ 24h (${s > 0 ? "sát đỉnh" : "sát đáy"})` : undefined);
    check("against_btc", t.coin === "BTC" || t.coin.startsWith("xyz:") ? false
      : ctx && ctx.btc24 !== null ? Math.sign(ctx.btc24) === -s && Math.abs(ctx.btc24) > 0.005 : null,
      ctx?.btc24 != null ? `BTC 24h ${ctx.btc24 > 0 ? "+" : "−"}${pctS(ctx.btc24)}, ngược chiều lệnh` : undefined);
    check("thin", ctx ? ctx.fresh <= 2 || Math.abs(ctx.bias) < 0.6 : null,
      ctx ? `${ctx.fresh} trader vừa mở, đồng thuận ${Math.round(Math.abs(ctx.bias) * 100)}%` : undefined);
    const cut = volCut.get(marketOf.get(t.params_id) ?? "");
    check("high_vol", ctx && cut ? ctx.vol > cut : null,
      ctx ? `biến động ngày ${pctS(ctx.vol)}, cao hơn 75% các lệnh khác` : undefined);
    // The crowd running: followed traders on our side cutting much more than they add in the hours after the entry.
    if (evMin === null || evMin > t.entry_at) check("crowd_exit", null);
    else {
      let cutN = 0, addN = 0; const cutters = new Set<string>();
      for (const e of events.all(t.coin, t.entry_at, t.entry_at + REACTION_H * HOUR) as { address: string; kind: string; old_szi: number; new_szi: number; ntl: number }[]) {
        if ((e.kind === "decrease" || e.kind === "close" || e.kind === "flip") && Math.sign(e.old_szi) === s) { cutN += Math.abs(e.ntl); cutters.add(e.address); }
        else if ((e.kind === "increase" || e.kind === "open" || e.kind === "flip") && Math.sign(e.new_szi) === s) addN += Math.abs(e.ntl);
      }
      check("crowd_exit", cutters.size >= 2 && cutN > 2 * addN,
        `${cutters.size} trader cắt lệnh trong ${REACTION_H}h sau khi vào ($${Math.round(cutN / 1000)}k cắt, $${Math.round(addN / 1000)}k thêm)`);
    }
    check("early_pullback", mae1hR === null ? null : mae1hR >= 0.7, mae1hR !== null ? `lỗ ${mae1hR.toFixed(2)}R ngay giờ đầu` : undefined);

    const verdict: Verdict = r <= 0 ? "poor" : maeR >= 0.7 || (mfeR >= 1 && r < 0.4 * mfeR) ? "fair" : "good";
    const review: EntryReview = {
      v: 1, verdict, r, mfeR, maeR, mae1hR, toHalfRH, rangePos,
      hourBucket: hourBucket(ctx?.hourVN ?? (new Date(t.entry_at).getUTCHours() + 7) % 24), reasons, unknown, detail,
    };
    save.run(JSON.stringify(review), t.id);
  }
  return todo.length;
}

// ---- What to avoid: each reason (and entry hour), trades with it against trades without it.
export type RStats = { n: number; win: number; avgR: number };
export type Factor = {
  market: string; key: string; label: string; with: RStats; without: RStats;
  withA: RStats; withB: RStats; withoutA: RStats; withoutB: RStats;
  inPoor: number; inGood: number; avoid: boolean; text: string;
};
export type ReviewedTrade = { id: number; coin: string; side: number; market: string; entryAt: number; closedAt: number; outcome: string; review: EntryReview };
export type ReviewAnalysis = { factors: Factor[]; counts: Record<string, Record<Verdict, number>>; pending: number };

const rs = (xs: ReviewedTrade[]): RStats => ({
  n: xs.length, win: xs.length ? xs.filter((x) => x.review.r > 0).length / xs.length : 0,
  avgR: xs.length ? xs.reduce((a, x) => a + x.review.r, 0) / xs.length : 0,
});
const fR = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`;

export function loadReviewed(db: DatabaseSync): ReviewedTrade[] {
  const cols = (db.prepare("PRAGMA table_info(setups)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("review")) return [];
  const ids = FRESH_RULES.map((r) => r.id);
  const marketOf = new Map(FRESH_RULES.map((r) => [r.id, r.market]));
  const out: ReviewedTrade[] = [];
  for (const x of db.prepare(`SELECT id, params_id, coin, side, entry_at, closed_at, outcome, review FROM setups
      WHERE review IS NOT NULL AND params_id IN (${ids.map(() => "?").join(",")}) ORDER BY closed_at DESC`).all(...ids) as
      { id: number; params_id: string; coin: string; side: number; entry_at: number; closed_at: number; outcome: string | null; review: string }[]) {
    try { out.push({ id: x.id, coin: x.coin, side: x.side, market: marketOf.get(x.params_id)!, entryAt: x.entry_at, closedAt: x.closed_at, outcome: x.outcome ?? "closed", review: JSON.parse(x.review) }); }
    catch { /* skip */ }
  }
  return out;
}

export function analyzeReviews(db: DatabaseSync, trades = loadReviewed(db)): ReviewAnalysis {
  const ids = FRESH_RULES.map((r) => r.id);
  const cols = (db.prepare("PRAGMA table_info(setups)").all() as { name: string }[]).map((c) => c.name);
  const pending = cols.includes("review") ? (db.prepare(`SELECT COUNT(*) n FROM setups WHERE state = 'closed' AND review IS NULL AND entry_at IS NOT NULL
    AND params_id IN (${ids.map(() => "?").join(",")})`).get(...ids) as { n: number }).n : 0;
  const counts: ReviewAnalysis["counts"] = {};
  const factors: Factor[] = [];
  for (const market of ["crypto", "stocks"]) {
    const ts = trades.filter((t) => t.market === market).sort((a, b) => a.closedAt - b.closedAt);
    counts[market] = { good: 0, fair: 0, poor: 0 };
    for (const t of ts) counts[market][t.review.verdict]++;
    if (!ts.length) continue;
    const mid = ts[Math.floor(ts.length / 2)].closedAt;
    const keys: { key: string; label: string; has: (t: ReviewedTrade) => boolean | null }[] = [
      ...(Object.keys(REASONS) as ReasonCode[]).map((c) => ({ key: c, label: REASONS[c],
        has: (t: ReviewedTrade) => (t.review.reasons.includes(c) ? true : t.review.unknown.includes(c) ? null : false) })),
      ...["00–06h", "06–12h", "12–18h", "18–24h"].map((b) => ({ key: `hour:${b}`, label: `Vào lúc ${b} (giờ VN)`, has: (t: ReviewedTrade) => t.review.hourBucket === b })),
    ];
    const poor = ts.filter((t) => t.review.verdict === "poor"), good = ts.filter((t) => t.review.verdict === "good");
    for (const k of keys) {
      const known = ts.filter((t) => k.has(t) !== null);
      const w = known.filter((t) => k.has(t)), wo = known.filter((t) => !k.has(t));
      if (!w.length) continue;
      const A = (xs: ReviewedTrade[]) => xs.filter((t) => t.closedAt < mid), B = (xs: ReviewedTrade[]) => xs.filter((t) => t.closedAt >= mid);
      const f: Factor = {
        market, key: k.key, label: k.label, with: rs(w), without: rs(wo),
        withA: rs(A(w)), withB: rs(B(w)), withoutA: rs(A(wo)), withoutB: rs(B(wo)),
        inPoor: poor.length ? poor.filter((t) => k.has(t)).length / poor.length : 0,
        inGood: good.length ? good.filter((t) => k.has(t)).length / good.length : 0,
        avoid: false, text: "",
      };
      const worse = (a: RStats, b: RStats) => a.n >= 3 && b.n >= 3 && a.avgR < b.avgR - 0.1;
      f.avoid = f.with.n >= MIN_WITH && worse(f.with, f.without) && worse(f.withA, f.withoutA) && worse(f.withB, f.withoutB);
      const all = rs(known);
      f.text = f.avoid
        ? `Nên tránh "${k.label}": ${f.with.n} lệnh, ${fR(f.with.avgR)}/lệnh so với ${fR(f.without.avgR)} khi không có. Chặn nhóm này thì bỏ ${f.with.n}/${known.length} lệnh, trung bình từ ${fR(all.avgR)} lên ${fR(f.without.avgR)}/lệnh (kém hơn ở cả hai nửa dữ liệu).`
        : f.with.n < MIN_WITH ? `Chưa đủ dữ liệu (${f.with.n}/${MIN_WITH} lệnh).`
        : worse(f.with, f.without) ? "Kém hơn nhưng chưa nhất quán ở cả hai nửa dữ liệu." : "Không kém hơn các lệnh khác.";
      factors.push(f);
    }
  }
  factors.sort((a, b) => Number(b.avoid) - Number(a.avoid) || (a.with.avgR - a.without.avgR) - (b.with.avgR - b.without.avgR));
  return { factors, counts, pending };
}
