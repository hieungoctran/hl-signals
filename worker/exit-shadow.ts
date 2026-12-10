// Hidden comparison of exits for the Alerts trades (fresh:* rules). The trade users see keeps its own exit
// (target +0.5R, stop −1R, 72h). Here every new Alerts trade is also followed with:
//   ladder      — no target; at +1R the stop locks +0.5R, at +1.5R it locks +1R, … (0.5R steps); 72h max
//   half_ladder — half closed at +0.5R (rest's stop to breakeven), the rest runs the same ladder; 72h max
//   no_basket   — the live exit without the basket take-profit (crypto: ladder, no time limit; stocks: +0.5R / −1R, 72h),
//                 to see what the basket take-profit gave up or saved. Trades opened from basket_shadow_from on.
// R = the trade's stop distance. Results in R per trade, in table setup_exits; `npm run fresh:report` compares them.
// Backtest (Dec 10, 10 days): the ladder doubled crypto R in a strong trend and lost in the flat half; stocks worse.
import type { DatabaseSync } from "node:sqlite";

const HOUR = 3_600_000;
export const SHADOW_EXITS = [
  { id: "ladder", half: false },
  { id: "half_ladder", half: true },
  { id: "no_basket", half: false },
] as const;
const LIVE_TARGET_R = 0.5; // stocks' live exit
const LADDER = { start: 1, step: 0.5, gap: 0.5 }, HALF_AT = 0.5, MAX_H = 72;

export function ensureExitShadow(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS setup_exits (
    setup_id INTEGER NOT NULL, exit_id TEXT NOT NULL, peak_r REAL NOT NULL DEFAULT 0, stop_r REAL NOT NULL DEFAULT -1,
    booked_r REAL NOT NULL DEFAULT 0, size REAL NOT NULL DEFAULT 1, closed_at INTEGER, ret_r REAL, outcome TEXT,
    PRIMARY KEY (setup_id, exit_id))`);
  // Only trades opened from now on: following one mid-way would miss its path so far.
  db.prepare("INSERT OR IGNORE INTO meta(key, value) VALUES('exit_shadow_from', ?)").run(String(Date.now()));
  db.prepare("INSERT OR IGNORE INTO meta(key, value) VALUES('basket_shadow_from', ?)").run(String(Date.now()));
}

export function updateExitShadow(db: DatabaseSync, tx: (fn: () => void) => void, now = Date.now()) {
  const meta = (k: string) => Number((db.prepare("SELECT value FROM meta WHERE key=?").get(k) as { value: string }).value);
  const from = meta("exit_shadow_from"), basketFrom = meta("basket_shadow_from");
  const prices = new Map((db.prepare("SELECT coin, mark_px FROM prices WHERE mark_px > 0").all() as
    { coin: string; mark_px: number }[]).map((r) => [r.coin, r.mark_px]));
  let closed = 0;
  tx(() => {
    const add = db.prepare("INSERT OR IGNORE INTO setup_exits(setup_id, exit_id) VALUES(?, ?)");
    for (const s of db.prepare("SELECT id, entry_at FROM setups WHERE params_id LIKE 'fresh:%' AND entry_at >= ?").all(from) as { id: number; entry_at: number }[])
      for (const e of SHADOW_EXITS) if (e.id !== "no_basket" || s.entry_at >= basketFrom) add.run(s.id, e.id);
    const open = db.prepare(`SELECT x.setup_id, x.exit_id, x.peak_r, x.stop_r, x.booked_r, x.size, s.coin, s.side, s.entry, COALESCE(s.stop0, s.stop) stop, s.entry_at, s.params_id
      FROM setup_exits x JOIN setups s ON s.id = x.setup_id WHERE x.closed_at IS NULL`).all() as {
        setup_id: number; exit_id: string; peak_r: number; stop_r: number; booked_r: number; size: number;
        coin: string; side: number; entry: number; stop: number; entry_at: number; params_id: string }[];
    const upd = db.prepare("UPDATE setup_exits SET peak_r=?, stop_r=?, booked_r=?, size=?, closed_at=?, ret_r=?, outcome=? WHERE setup_id=? AND exit_id=?");
    for (const x of open) {
      const px = prices.get(x.coin), R = Math.abs(x.entry - x.stop);
      if (!px || !R) continue;
      const half = SHADOW_EXITS.find((e) => e.id === x.exit_id)?.half ?? false;
      const r = (x.side * (px - x.entry)) / R;
      let { peak_r: peak, stop_r: stop, booked_r: booked, size } = x;
      let ret: number | null = null, outcome: string | null = null;
      const stocks = x.params_id.includes(":stocks:");
      if (x.exit_id === "no_basket" && stocks) {
        // Stocks' live exit: all out at +0.5R, stop −1R, 72h.
        const o = r <= -1 ? { ret: -1, outcome: "hit_stop" } : r >= LIVE_TARGET_R ? { ret: LIVE_TARGET_R, outcome: "hit_target" }
          : now - x.entry_at >= MAX_H * HOUR ? { ret: r, outcome: "expired" } : null;
        upd.run(Math.max(peak, r), stop, booked, size, o ? now : null, o?.ret ?? null, o?.outcome ?? null, x.setup_id, x.exit_id);
        if (o) closed++;
        continue;
      }
      if (r <= stop) { ret = booked + size * stop; outcome = stop > 0 ? "locked_profit" : stop === 0 ? "breakeven" : "hit_stop"; }
      else {
        if (half && size === 1 && r >= HALF_AT) { booked = 0.5 * HALF_AT; size = 0.5; stop = Math.max(stop, 0); }
        peak = Math.max(peak, r);
        if (peak >= LADDER.start) {
          const lvl = LADDER.start + Math.floor((peak - LADDER.start) / LADDER.step + 1e-9) * LADDER.step;
          stop = Math.max(stop, lvl - LADDER.gap);
        }
        if (x.exit_id !== "no_basket" && now - x.entry_at >= MAX_H * HOUR) { ret = booked + size * r; outcome = "expired"; }
      }
      upd.run(peak, stop, booked, size, ret === null ? null : now, ret, outcome, x.setup_id, x.exit_id);
      if (ret !== null) closed++;
    }
  });
  return closed;
}
