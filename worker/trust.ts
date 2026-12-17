// Trust: how good a trader's ENTRIES are, graded quietly in the background (not used by Alerts yet).
//
// Every open or flip the worker sees happen (positions.opened_at set, so not a position already open on first
// sight) becomes a row in trader_trades. Each round the mark price updates how far it went their way (mfe) and
// against them (mae), in units of the coin's daily volatility at entry:
//   good (+1): mfe reached GOOD_MFE before mae reached GOOD_MAE (reward:risk ≥ 2) and the trade was green after 1h
//   bad  (−1): mae reached BAD_MAE before mfe reached BAD_MFE
//   else  (0): when the trader closes or flips, or after WINDOW_H.
// Trust per trader = time-decayed (good − bad), shrunk toward the average with SHRINK pseudo-trades, scaled to 0–100.
// Backtest (Dec 10, 10 days): first-half trust did NOT predict second-half entries, so this only collects live data.
import type { DatabaseSync } from "node:sqlite";
import { dailyVol } from "./fresh-rules.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const TRUST = { GOOD_MFE: 1, GOOD_MAE: 0.5, BAD_MAE: 1, BAD_MFE: 0.5, WINDOW_H: 72, LOOKBACK_D: 30, HALF_LIFE_D: 15, SHRINK: 5 };

export function ensureTrustTables(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS trader_trades (
      id INTEGER PRIMARY KEY, address TEXT NOT NULL, coin TEXT NOT NULL, side INTEGER NOT NULL,
      opened_at INTEGER NOT NULL, entry_px REAL NOT NULL, vol REAL NOT NULL,
      mfe REAL NOT NULL DEFAULT 0, mae REAL NOT NULL DEFAULT 0, px_1h REAL,
      grade INTEGER, graded_at INTEGER, reason TEXT,
      UNIQUE(address, coin, opened_at));
    CREATE INDEX IF NOT EXISTS idx_tt_open ON trader_trades(grade, coin);
    CREATE INDEX IF NOT EXISTS idx_tt_addr ON trader_trades(address, graded_at);`);
  for (const [c, t] of [["trust", "REAL"], ["trust_n", "INTEGER"]]) {
    const has = (db.prepare("PRAGMA table_info(traders)").all() as { name: string }[]).some((r) => r.name === c);
    if (!has) db.exec(`ALTER TABLE traders ADD COLUMN ${c} ${t}`);
  }
}

/** One round: record new opens, update and grade open trades, refresh every trader's trust. */
export function updateTrust(db: DatabaseSync, tx: (fn: () => void) => void, now = Date.now()) {
  const T = TRUST;
  const prices = new Map((db.prepare("SELECT coin, mark_px FROM prices WHERE mark_px > 0").all() as
    { coin: string; mark_px: number }[]).map((r) => [r.coin, r.mark_px]));
  const hist = db.prepare("SELECT ts, px FROM price_hist WHERE coin = ? AND ts >= ? ORDER BY ts");
  const volCache = new Map<string, number | null>();
  const volOf = (coin: string) => {
    if (!volCache.has(coin)) volCache.set(coin, dailyVol(hist.all(coin, now - DAY) as { ts: number; px: number }[], now));
    return volCache.get(coin)!;
  };
  // Live positions of followed traders and Admin trust wallets (active 2, graded for the daily trust review), keyed address|coin.
  const live = new Map((db.prepare(`SELECT p.address, p.coin, p.szi, p.opened_at, p.entry_px FROM positions p
      JOIN traders t ON t.address = p.address AND t.active IN (1, 2) WHERE p.szi != 0`).all() as
    { address: string; coin: string; szi: number; opened_at: number | null; entry_px: number | null }[])
    .map((p) => [`${p.address}|${p.coin}`, p]));

  const ins = db.prepare(`INSERT OR IGNORE INTO trader_trades(address, coin, side, opened_at, entry_px, vol) VALUES(?,?,?,?,?,?)`);
  const upd = db.prepare("UPDATE trader_trades SET mfe=?, mae=?, px_1h=?, grade=?, graded_at=?, reason=? WHERE id=?");
  let opened = 0, graded = 0;

  tx(() => {
    // New opens: seen within the last 10 minutes (a round is about a minute), so a restart doesn't backfill old ones.
    for (const p of live.values()) {
      if (!p.opened_at || now - p.opened_at > 10 * 60_000) continue;
      const mark = prices.get(p.coin);
      const px = p.entry_px && p.entry_px > 0 ? p.entry_px : mark;
      const vol = volOf(p.coin);
      if (!px || !mark || !vol) continue;
      // A real fresh open fills near the current price; an entry far away means an old position (not a new trade).
      if (Math.abs(px / mark - 1) > 0.5 * vol) continue;
      opened += Number(ins.run(p.address, p.coin, Math.sign(p.szi), p.opened_at, px, vol).changes);
    }

    const open = db.prepare("SELECT * FROM trader_trades WHERE grade IS NULL").all() as {
      id: number; address: string; coin: string; side: number; opened_at: number; entry_px: number; vol: number;
      mfe: number; mae: number; px_1h: number | null }[];
    for (const t of open) {
      const px = prices.get(t.coin);
      if (!px) continue;
      const fav = (t.side * (px / t.entry_px - 1)) / t.vol;
      const mae = Math.max(t.mae, -fav); // adverse first: a bad mark this round counts before a good one
      const mfe = Math.max(t.mfe, fav);
      const px1h = t.px_1h ?? (now - t.opened_at >= HOUR ? px : null);
      const p = live.get(`${t.address}|${t.coin}`);
      const stillIn = !!p && Math.sign(p.szi) === t.side && p.opened_at === t.opened_at;
      let grade: number | null = null, reason: string | null = null;
      if (mae >= T.BAD_MAE && t.mfe < T.BAD_MFE) { grade = -1; reason = "bad_entry"; }
      else if (mfe >= T.GOOD_MFE && mae < T.GOOD_MAE && px1h !== null) {
        grade = t.side * (px1h / t.entry_px - 1) > 0 ? 1 : 0; reason = grade ? "good_entry" : "red_after_1h";
      }
      if (grade === null && !stillIn) { grade = 0; reason = "closed"; }
      if (grade === null && now - t.opened_at >= T.WINDOW_H * HOUR) { grade = 0; reason = "window_end"; }
      upd.run(mfe, mae, px1h, grade, grade === null ? null : now, reason, t.id);
      if (grade !== null) graded++;
    }

    // Trust from graded trades of the last LOOKBACK_D days, newer ones weigh more.
    const rows = db.prepare("SELECT address, grade, opened_at FROM trader_trades WHERE grade IS NOT NULL AND opened_at >= ?")
      .all(now - T.LOOKBACK_D * DAY) as { address: string; grade: number; opened_at: number }[];
    const per = new Map<string, { s: number; w: number; n: number }>();
    let gs = 0, gw = 0;
    for (const r of rows) {
      const w = 0.5 ** ((now - r.opened_at) / (T.HALF_LIFE_D * DAY));
      const a = per.get(r.address) ?? { s: 0, w: 0, n: 0 };
      a.s += w * r.grade; a.w += w; a.n++; per.set(r.address, a);
      gs += w * r.grade; gw += w;
    }
    const prior = gw ? gs / gw : 0;
    db.exec("UPDATE traders SET trust = NULL, trust_n = NULL");
    const set = db.prepare("UPDATE traders SET trust = ?, trust_n = ? WHERE address = ?");
    for (const [addr, a] of per) set.run(50 + 50 * ((a.s + T.SHRINK * prior) / (a.w + T.SHRINK)), a.n, addr);
  });
  return { opened, graded };
}
