// Live, background scoring of "defended dip" setups (rules in ./setups.ts).
// Nothing here is shown to users yet: rows go to the `setups` table so the rule can be judged on
// real data before it becomes a product feature. Run `npm run setups:report` to see how it does.
import type { DatabaseSync } from "node:sqlite";
import { HORIZONS, marketOf, signedReturn } from "./signals.ts";
import { checkExit, setupId, SHADOW_SETUP_PARAMS, step, type CoinState, type SetupParams, type TradePlan } from "./setups.ts";

/** Open trades with a wider reward than this are closed at the market (targets are capped at 3R or less now). */
const MAX_OPEN_RR = 3;

const HOUR = 3_600_000;

export type Pos = { address: string; coin: string; szi: number; entry_px: number | null; upnl: number | null; score: number };
export type Ev = { address: string; coin: string; old_szi: number; new_szi: number; px: number | null };
type Row = {
  id: number; params_id: string; coin: string; side: 1 | -1; state: "watching" | "entry"; watch_at: number;
  entry_at: number | null; entry: number | null; entry_lo: number | null; entry_hi: number | null;
  stop: number | null; target: number | null; rr: number | null; hi: number | null; lo: number | null;
};

/** The crowd on one coin right now, plus how it reacted over the last `reactH` hours. */
export function coinState(pos: Pos[], events: Ev[], prices: { ts: number; px: number }[], px: number, p: SetupParams, now: number): CoinState | null {
  let wl = 0, ws = 0, wt = 0, L = 0, S = 0;
  for (const q of pos) {
    wt += q.score;
    if (q.szi > 0) { L++; wl += q.score; } else { S++; ws += q.score; }
  }
  if (!wt) return null;
  const bias = (wl - ws) / wt;
  const side: 1 | -1 = bias >= 0 ? 1 : -1;
  const crowd = pos.filter((q) => Math.sign(q.szi) === side);

  let known = 0, under = 0, wSz = 0, wPx = 0;
  for (const q of crowd) {
    if (!(q.entry_px && q.entry_px > 0)) continue;
    known++; wSz += Math.abs(q.szi); wPx += Math.abs(q.szi) * q.entry_px;
    if ((q.upnl ?? side * (px - q.entry_px)) < 0) under++;
  }

  // Reaction: per trader, size on the crowd's side at the window start vs now.
  const nowSz = new Map(crowd.map((q) => [q.address, Math.abs(q.szi)]));
  const firstOld = new Map<string, number>();
  let addSz = 0, addPxSz = 0;
  for (const e of events) {
    if (!firstOld.has(e.address)) firstOld.set(e.address, e.old_szi ?? 0);
    const o = e.old_szi ?? 0, n = e.new_szi ?? 0;
    const added = Math.sign(n) === side ? Math.abs(n) - (Math.sign(o) === side ? Math.abs(o) : 0) : 0;
    if (added > 0 && e.px) { addSz += added; addPxSz += added * e.px; }
  }
  let adders = 0, cutters = 0, sizeThen = 0, sizeNow = 0;
  for (const [addr, sz] of nowSz) if (!firstOld.has(addr)) { sizeThen += sz; sizeNow += sz; }
  for (const [addr, o] of firstOld) {
    const then = Math.sign(o) === side ? Math.abs(o) : 0;
    const cur = nowSz.get(addr) ?? 0;
    if (!then && !cur) continue;
    sizeThen += then; sizeNow += cur;
    if (cur > then * 1.02 && cur > 0) adders++;
    else if (cur < then * 0.9) cutters++;
  }

  // Recent extreme against the crowd and daily volatility, from the 15-minute price history.
  const pts = [...prices, { ts: now, px }];
  let ext = side > 0 ? Infinity : -Infinity, extTs = now;
  for (const q of pts) {
    if (q.ts < now - p.lowH * HOUR) continue;
    if (side > 0 ? q.px < ext : q.px > ext) { ext = q.px; extTs = q.ts; }
  }
  const day = pts.filter((q) => q.ts >= now - 24 * HOUR);
  if (day.length < 24 || !Number.isFinite(ext)) return null; // need ~6h of 15-minute history
  const rets: number[] = [];
  for (let k = 1; k < day.length; k++) rets.push(Math.log(day[k].px / day[k - 1].px));
  const mean = rets.reduce((a, r) => a + r, 0) / rets.length;
  const perBar = Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length);
  const volDaily = perBar * Math.sqrt(rets.length * (24 * HOUR) / (now - day[0].ts));

  return {
    side, traders: side > 0 ? L : S, bias,
    crowdEntry: wSz ? wPx / wSz : null, entryKnown: crowd.length ? known / crowd.length : 0,
    underwater: known ? under / known : 0,
    adders, cutters, sizeChange: sizeThen ? sizeNow / sizeThen - 1 : 0,
    addPx: addSz ? addPxSz / addSz : null,
    px, extreme: ext, extremeAgeH: (now - extTs) / HOUR, volDaily: Math.max(volDaily, 0.002),
  };
}

const fmt = (x: number) => (x >= 100 ? x.toFixed(2) : x >= 1 ? x.toFixed(4) : x.toPrecision(4));

/** One background evaluation of every shadow setting on every coin. Call once per worker round. */
export function updateSetups(db: DatabaseSync, tx: (fn: () => void) => void, log: (...a: unknown[]) => void) {
  const now = Date.now();
  const prices = new Map((db.prepare("SELECT coin, mark_px FROM prices WHERE mark_px > 0").all() as
    { coin: string; mark_px: number }[]).map((r) => [r.coin, r.mark_px]));
  const byCoin = new Map<string, Pos[]>();
  for (const q of db.prepare(`SELECT p.address, p.coin, p.szi, p.entry_px, p.upnl, t.score FROM positions p
      JOIN traders t ON t.address = p.address AND t.active = 1 WHERE p.szi != 0`).all() as Pos[]) {
    (byCoin.get(q.coin) ?? byCoin.set(q.coin, []).get(q.coin)!).push(q);
  }
  const open = new Map<string, Row>();
  for (const r of db.prepare("SELECT * FROM setups WHERE state != 'closed'").all() as Row[]) open.set(`${r.params_id}|${r.coin}`, r);

  const maxReact = Math.max(...SHADOW_SETUP_PARAMS.map((s) => s.p.reactH));
  const evStmt = db.prepare(`SELECT e.address, e.coin, e.old_szi, e.new_szi, e.px, e.ts FROM position_events e
    JOIN traders t ON t.address = e.address AND t.active = 1 WHERE e.coin = ? AND e.ts >= ? ORDER BY e.ts`);
  const histStmt = db.prepare("SELECT ts, px FROM price_hist WHERE coin = ? AND ts >= ? ORDER BY ts");

  const insert = db.prepare(`INSERT INTO setups(params_id, coin, side, state, watch_at, crowd_entry, crowd, underwater, adders, cutters)
    VALUES(?,?,?,'watching',?,?,?,?,?,?)`);
  const toEntry = db.prepare(`UPDATE setups SET state='entry', entry_at=?, entry=?, entry_lo=?, entry_hi=?, stop=?, target=?, rr=?,
    crowd_entry=?, crowd=?, underwater=?, adders=?, cutters=?, hi=?, lo=? WHERE id=?`);
  const range = db.prepare("UPDATE setups SET hi=?, lo=? WHERE id=?");
  const close = db.prepare("UPDATE setups SET state='closed', closed_at=?, exit_px=?, outcome=?, ret=? WHERE id=?");

  tx(() => {
    const coins = new Set([...byCoin.keys(), ...[...open.values()].map((r) => r.coin)]);
    for (const coin of coins) {
      const market = marketOf(coin);
      const px = prices.get(coin);
      if (!market || !px) continue;
      const pos = byCoin.get(coin) ?? [];
      const allEvents = evStmt.all(coin, now - maxReact * HOUR) as (Ev & { ts: number })[];
      const hist = histStmt.all(coin, now - 24 * HOUR) as { ts: number; px: number }[];

      for (const { market: m, p } of SHADOW_SETUP_PARAMS) {
        if (m !== market) continue;
        const id = setupId(m, p);
        const row = open.get(`${id}|${coin}`) ?? null;
        const tag = `setup [${id.slice("setup:".length)}] ${coin}`;

        if (row?.state === "entry") {
          // Manage the open trade on the current price.
          const plan: TradePlan = { entry: row.entry!, entryLo: row.entry_lo!, entryHi: row.entry_hi!, stop: row.stop!, target: row.target!, rr: row.rr! };
          const hi = Math.max(row.hi ?? px, px), lo = Math.min(row.lo ?? px, px);
          const o = checkExit(row.side, plan, px, px);
          if (o) {
            const exit = o === "hit_target" ? plan.target : plan.stop;
            close.run(now, exit, o, signedReturn(row.side, plan.entry, exit), row.id);
            log(`${tag} ${o.replace("_", " ")} (${(signedReturn(row.side, plan.entry, exit) * 100).toFixed(1)}%)`);
          } else if (plan.rr > MAX_OPEN_RR) {
            // Opened before targets were capped: too far-fetched to keep, so close it at the market.
            close.run(now, px, "closed_early", signedReturn(row.side, plan.entry, px), row.id);
            log(`${tag} closed early, R:R ${plan.rr.toFixed(1)} (${(signedReturn(row.side, plan.entry, px) * 100).toFixed(1)}%)`);
          } else if (p.expiryH > 0 && now - row.entry_at! > p.expiryH * HOUR) {
            close.run(now, px, "expired", signedReturn(row.side, plan.entry, px), row.id);
            log(`${tag} expired (${(signedReturn(row.side, plan.entry, px) * 100).toFixed(1)}%)`);
          } else range.run(hi, lo, row.id);
          continue;
        }

        const events = allEvents.filter((e) => e.ts >= now - p.reactH * HOUR);
        const s = pos.length ? coinState(pos, events, hist, px, p, now) : null;
        // A watch is tied to the side it started on; if the crowd flipped, the setup is gone.
        if (row && s && s.side !== row.side) {
          close.run(now, px, "dropped: crowd flipped", null, row.id);
          continue;
        }
        const r = step(row ? { since: row.watch_at } : null, s, p, now);
        if (r.action === "watch" && s) {
          insert.run(id, coin, s.side, now, s.crowdEntry, s.traders, s.underwater, s.adders, s.cutters);
          log(`${tag} watching: ${s.traders} top traders ${s.side > 0 ? "long" : "short"}, ${(s.underwater * 100).toFixed(0)}% underwater`);
        } else if (r.action === "drop" && row) {
          close.run(now, px, `dropped: ${r.reason}`, null, row.id);
        } else if (r.action === "enter" && row && s) {
          const pl = r.plan;
          toEntry.run(now, pl.entry, pl.entryLo, pl.entryHi, pl.stop, pl.target, pl.rr,
            s.crowdEntry, s.traders, s.underwater, s.adders, s.cutters, px, px, row.id);
          log(`${tag} ENTRY ${s.side > 0 ? "LONG" : "SHORT"} @ ${fmt(pl.entry)} stop ${fmt(pl.stop)} target ${fmt(pl.target)} ` +
            `R:R ${pl.rr.toFixed(1)} (${s.adders} added, ${s.cutters} cut)`);
        }
      }
    }
  });
}

/** Fill in 1h / 4h / 24h results for setups that triggered an entry. */
export function scoreSetups(db: DatabaseSync) {
  const now = Date.now();
  const pxAt = db.prepare("SELECT px FROM price_hist WHERE coin=? AND ts >= ? AND ts <= ? ORDER BY ts LIMIT 1");
  for (const h of HORIZONS) {
    const col = `ret_${h}h`;
    const due = db.prepare(`SELECT id, coin, side, entry_at, entry FROM setups
      WHERE entry_at IS NOT NULL AND ${col} IS NULL AND entry_at <= ? AND entry_at > ?`).all(now - h * HOUR, now - (h + 6) * HOUR) as
      { id: number; coin: string; side: number; entry_at: number; entry: number }[];
    for (const s of due) {
      const t = s.entry_at + h * HOUR;
      const row = pxAt.get(s.coin, t, t + 30 * 60_000) as { px: number } | undefined;
      if (row) db.prepare(`UPDATE setups SET ${col}=? WHERE id=?`).run(signedReturn(s.side, s.entry, row.px), s.id);
    }
  }
}
