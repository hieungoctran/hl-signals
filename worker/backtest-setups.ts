// Backtest of "defended dip" setups (worker/setups.ts) over the stored fills and hourly candles.
//
// For every followed trader and coin we rebuild, hour by hour: position size, average entry price
// (as Hyperliquid computes it: adds re-average, reductions keep it, flips reset it) and how much
// they added. From that, per coin and hour: where the crowd got in, how many are underwater, and
// who added or cut recently — then run the same state machine the live worker will use.
import type { DatabaseSync } from "node:sqlite";
import { marketOf, type Market } from "./signals.ts";
import { checkExit, LIVE_SETUP_PARAMS, setupId, step, type CoinState, type SetupParams, type TradePlan } from "./setups.ts";

const HOUR = 3_600_000;
const EPS = 1e-9;
const hourOf = (t: number) => Math.floor(t / HOUR) * HOUR;

type Track = { szi: Float64Array; avg: Float64Array; addSz: Float64Array; addPxSz: Float64Array };
type FillRow = { coin: string; time: number; px: number; sz: number; side: number; start: number };
type Bars = { close: Float64Array; high: Float64Array; low: Float64Array };

/** Average entry before the first fill, walked back from today's entry when the position never went flat since. */
function seedAvg(fs: FillRow[], live: { szi: number; entry_px: number } | undefined): number {
  if (!live || !(live.entry_px > 0)) return NaN;
  const last = fs[fs.length - 1];
  const finalSzi = last.start + last.side * last.sz;
  if (Math.abs(finalSzi - live.szi) > Math.max(EPS, Math.abs(live.szi) * 0.01)) return NaN;
  let avg = live.entry_px;
  for (let k = fs.length - 1; k >= 0; k--) {
    const f = fs[k];
    const after = f.start + f.side * f.sz;
    if (Math.abs(f.start) < EPS || Math.sign(after) !== Math.sign(f.start)) return NaN; // a different position before this
    if (Math.abs(after) > Math.abs(f.start)) avg = (Math.abs(after) * avg - f.sz * f.px) / Math.abs(f.start);
    if (!(avg > 0) || !Number.isFinite(avg)) return NaN;
  }
  return avg;
}

function buildTracks(db: DatabaseSync, hours: number[]) {
  const T = hours.length;
  const traders = db.prepare(`SELECT t.address, t.score, b.coverage_start FROM traders t
    JOIN bt_traders b ON b.address = t.address WHERE t.active = 1`).all() as { address: string; score: number; coverage_start: number }[];
  const score = new Map(traders.map((t) => [t.address, t.score]));
  const live = new Map((db.prepare("SELECT address, coin, szi, entry_px FROM positions").all() as
    { address: string; coin: string; szi: number; entry_px: number }[]).map((p) => [`${p.address}|${p.coin}`, p]));
  const byCoin = new Map<string, Map<string, Track>>();
  const fillsStmt = db.prepare("SELECT coin, time, px, sz, side, start FROM bt_fills WHERE address=? ORDER BY coin, time, tid");

  for (const t of traders) {
    const firstIdx = hours.findIndex((h) => h >= hourOf(t.coverage_start));
    if (firstIdx === -1) continue;
    const grouped = new Map<string, FillRow[]>();
    for (const f of fillsStmt.all(t.address) as FillRow[]) (grouped.get(f.coin) ?? grouped.set(f.coin, []).get(f.coin)!).push(f);
    const coins = new Set(grouped.keys());
    for (const k of live.keys()) if (k.startsWith(`${t.address}|`)) coins.add(k.slice(t.address.length + 1));

    for (const coin of coins) {
      if (!marketOf(coin)) continue;
      const fs = grouped.get(coin) ?? [];
      const lp = live.get(`${t.address}|${coin}`);
      const tr: Track = {
        szi: new Float64Array(T).fill(NaN), avg: new Float64Array(T).fill(NaN),
        addSz: new Float64Array(T), addPxSz: new Float64Array(T),
      };
      if (!fs.length) {
        // No trades in the window: the position held today was held all along.
        if (!lp) continue;
        for (let i = firstIdx; i < T; i++) { tr.szi[i] = lp.szi; tr.avg[i] = lp.entry_px; }
      } else {
        let cur = fs[0].start;
        let avg = Math.abs(cur) < EPS ? NaN : seedAvg(fs, lp);
        let j = 0;
        for (let i = 0; i < T; i++) {
          const end = hours[i] + HOUR;
          while (j < fs.length && fs[j].time < end) {
            const f = fs[j++];
            const start = f.start;
            const after = Math.abs(start + f.side * f.sz) < EPS ? 0 : start + f.side * f.sz;
            if (Math.abs(start) < EPS) { avg = f.px; tr.addSz[i] += Math.abs(after); tr.addPxSz[i] += Math.abs(after) * f.px; }
            else if (after === 0) avg = NaN;
            else if (Math.sign(after) !== Math.sign(start)) avg = f.px;
            else if (Math.abs(after) > Math.abs(start)) {
              const add = Math.abs(after) - Math.abs(start);
              avg = Number.isNaN(avg) ? NaN : (Math.abs(start) * avg + add * f.px) / Math.abs(after);
              tr.addSz[i] += add; tr.addPxSz[i] += add * f.px;
            }
            cur = after;
          }
          if (i >= firstIdx) { tr.szi[i] = cur; tr.avg[i] = cur === 0 ? NaN : avg; }
        }
      }
      (byCoin.get(coin) ?? byCoin.set(coin, new Map()).get(coin)!).set(t.address, tr);
    }
  }
  return { byCoin, score };
}

function loadBars(db: DatabaseSync, coin: string, hours: number[]): Bars {
  const T = hours.length;
  const b: Bars = { close: new Float64Array(T).fill(NaN), high: new Float64Array(T).fill(NaN), low: new Float64Array(T).fill(NaN) };
  const rows = db.prepare("SELECT hour, close, high, low FROM bt_candles WHERE coin=? AND hour >= ?").all(coin, hours[0]) as
    { hour: number; close: number; high: number | null; low: number | null }[];
  for (const r of rows) {
    const i = Math.round((r.hour - hours[0]) / HOUR);
    if (i < 0 || i >= T) continue;
    b.close[i] = r.close; b.high[i] = r.high ?? r.close; b.low[i] = r.low ?? r.close;
  }
  return b;
}

/** Bias and crowd side at hour i (independent of the setting). */
function crowdAt(tracks: Map<string, Track>, score: Map<string, number>, i: number) {
  let L = 0, S = 0, wl = 0, ws = 0, wt = 0;
  for (const [addr, tr] of tracks) {
    const v = tr.szi[i];
    if (!(v === v) || v === 0) continue;
    const w = score.get(addr) ?? 0;
    wt += w;
    if (v > 0) { L++; wl += w; } else { S++; ws += w; }
  }
  const bias = wt ? (wl - ws) / wt : 0;
  return { bias, side: (bias >= 0 ? 1 : -1) as 1 | -1, traders: bias >= 0 ? L : S };
}

function stateAt(tracks: Map<string, Track>, crowd: ReturnType<typeof crowdAt>, bars: Bars, i: number, p: SetupParams): CoinState | null {
  const px = bars.close[i];
  if (!(px > 0) || i < 24) return null;
  const S = crowd.side;
  let known = 0, under = 0, wSz = 0, wPx = 0, crowdN = 0;
  const i0 = Math.max(0, i - p.reactH);
  let adders = 0, cutters = 0, sizeThen = 0, sizeNow = 0, addSz = 0, addPxSz = 0;
  for (const tr of tracks.values()) {
    const v = tr.szi[i], v0 = tr.szi[i0];
    const onNow = v === v && Math.sign(v) === S;
    const onThen = v0 === v0 && Math.sign(v0) === S;
    if (onNow) {
      crowdN++;
      const a = tr.avg[i];
      if (a === a) {
        known++; wSz += Math.abs(v); wPx += Math.abs(v) * a;
        if (S * (px - a) < 0) under++;
      }
    }
    if (!onNow && !onThen) continue;
    const then = onThen ? Math.abs(v0) : 0, nowSz = onNow ? Math.abs(v) : 0;
    sizeThen += then; sizeNow += nowSz;
    if (nowSz > then * 1.02 && onNow) {
      adders++;
      for (let k = i0 + 1; k <= i; k++) { addSz += tr.addSz[k]; addPxSz += tr.addPxSz[k]; }
    } else if (nowSz < then * 0.9) cutters++;
  }
  // Recent extreme against the crowd, and daily volatility.
  let ext = S > 0 ? Infinity : -Infinity, extIdx = i;
  for (let k = Math.max(0, i - p.lowH + 1); k <= i; k++) {
    const x = S > 0 ? bars.low[k] : bars.high[k];
    if (!(x === x)) continue;
    if (S > 0 ? x < ext : x > ext) { ext = x; extIdx = k; }
  }
  const rets: number[] = [];
  for (let k = i - 23; k <= i; k++) if (bars.close[k] > 0 && bars.close[k - 1] > 0) rets.push(Math.log(bars.close[k] / bars.close[k - 1]));
  if (rets.length < 12 || !Number.isFinite(ext)) return null;
  const mean = rets.reduce((a, r) => a + r, 0) / rets.length;
  const volDaily = Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length) * Math.sqrt(24);
  return {
    side: S, traders: crowd.traders, bias: crowd.bias,
    crowdEntry: wSz ? wPx / wSz : null, entryKnown: crowdN ? known / crowdN : 0, underwater: known ? under / known : 0,
    adders, cutters, sizeChange: sizeThen ? sizeNow / sizeThen - 1 : 0,
    addPx: addSz ? addPxSz / addSz : null,
    px, extreme: ext, extremeAgeH: i - extIdx, volDaily: Math.max(volDaily, 0.002),
  };
}

type Trade = {
  coin: string; side: 1 | -1; watchAt: number; entryAt: number; plan: TradePlan; s: CoinState;
  exitAt: number | null; exitPx: number | null; outcome: string | null; ret: number | null; ret24: number | null;
};

export function replaySetups(db: DatabaseSync, hours: number[], now: number, log: (...a: unknown[]) => void) {
  const fills = (db.prepare("SELECT COUNT(*) n FROM bt_fills").get() as { n: number }).n;
  if (!fills) { log("setups: no stored fills yet — run the backtest with fetching first"); return; }
  const T = hours.length;
  const { byCoin, score } = buildTracks(db, hours);
  const bars = new Map<string, Bars>();
  for (const coin of byCoin.keys()) bars.set(coin, loadBars(db, coin, hours));
  const crowds = new Map<string, ReturnType<typeof crowdAt>[]>();
  for (const [coin, tracks] of byCoin) crowds.set(coin, hours.map((_, i) => crowdAt(tracks, score, i)));

  const grid: { market: Market; p: SetupParams }[] = [];
  for (const market of ["crypto", "stocks"] as const) {
    const base = LIVE_SETUP_PARAMS[market];
    for (const minTraders of market === "crypto" ? [5, 8] : [3, 5])
      for (const dipK of [0.25, 0.5, 1])
        for (const minUnder of [0.5, 0.7])
          for (const reactH of [3, 6]) grid.push({ market, p: { ...base, minTraders, dipK, minUnder, reactH } });
    // Where to put the target, on the live settings: the crowd's break-even, 85% of the way, capped in R.
    for (const targetFrac of [1, 0.85])
      for (const maxRR of [0, 2, 2.5, 3, 4]) {
        if (targetFrac === base.targetFrac && maxRR === base.maxRR) continue;
        grid.push({ market, p: { ...base, targetFrac, maxRR } });
      }
  }

  const batch = Date.now();
  const insRun = db.prepare(`INSERT INTO bt_setup_runs(id, batch, market, params, window_start, window_end, n, n_closed,
    target_rate, stop_rate, win_rate, avg_ret, avg_rr, win_24h, avg_24h, n_24h, crowd_win_24h, crowd_avg_24h, crowd_n, base_up_24h)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insTrade = db.prepare(`INSERT INTO bt_setup_trades(run_id, coin, side, watch_at, entry_at, entry, stop, target, rr,
    crowd, underwater, adders, cutters, exit_at, exit_px, outcome, ret, ret_24h) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  db.exec("BEGIN");
  db.exec("DELETE FROM bt_setup_runs; DELETE FROM bt_setup_trades;");

  const rows: { id: string; line: string; avg: number }[] = [];
  for (const { market, p } of grid) {
    const trades: Trade[] = [];
    let crowdN = 0, crowdWins = 0, crowdSum = 0, upN = 0, up = 0;
    for (const [coin, tracks] of byCoin) {
      if (marketOf(coin) !== market) continue;
      const b = bars.get(coin)!;
      const cr = crowds.get(coin)!;
      let watch: { since: number; at: number } | null = null;
      let busyUntil = -1;
      for (let i = 0; i < T; i++) {
        const c = b.close[i];
        // Baselines: any hour where the crowd condition holds, and plain market drift.
        if (c > 0 && i + 24 < T && b.close[i + 24] > 0) {
          upN++; if (b.close[i + 24] > c) up++;
          if (cr[i].traders >= p.minTraders && cr[i].side * cr[i].bias >= p.minBias) {
            const r = cr[i].side * (b.close[i + 24] / c - 1);
            crowdN++; crowdSum += r; if (r > 0) crowdWins++;
          }
        }
        if (i <= busyUntil) continue;
        const s = stateAt(tracks, cr[i], b, i, p);
        const t = hours[i] + HOUR; // decisions are made when the hour closes
        const r = step(watch ? { since: watch.since } : null, s, p, t);
        if (r.action === "watch") watch = { since: t, at: t };
        else if (r.action === "drop") watch = null;
        else if (r.action === "enter" && s) {
          const tr: Trade = { coin, side: s.side, watchAt: watch!.at, entryAt: t, plan: r.plan, s,
            exitAt: null, exitPx: null, outcome: null, ret: null, ret24: null };
          const last = p.expiryH > 0 ? Math.min(T - 1, i + p.expiryH) : T - 1;
          let j = i + 1;
          for (; j <= last; j++) {
            if (!(b.close[j] > 0)) continue;
            const o = checkExit(s.side, r.plan, b.high[j], b.low[j]);
            if (o) { tr.outcome = o; tr.exitPx = o === "hit_target" ? r.plan.target : r.plan.stop; tr.exitAt = hours[j] + HOUR; break; }
          }
          if (!tr.outcome && p.expiryH > 0 && i + p.expiryH < T) { tr.outcome = "expired"; tr.exitPx = b.close[last]; tr.exitAt = hours[last] + HOUR; j = last; }
          if (tr.exitPx) tr.ret = s.side * (tr.exitPx / r.plan.entry - 1);
          if (i + 24 < T && b.close[i + 24] > 0) tr.ret24 = s.side * (b.close[i + 24] / r.plan.entry - 1);
          trades.push(tr);
          watch = null;
          busyUntil = tr.outcome ? j : T; // one trade at a time per coin
        }
      }
    }

    const closed = trades.filter((x) => x.ret !== null);
    const with24 = trades.filter((x) => x.ret24 !== null);
    const rate = (n: number, d: number) => (d ? n / d : null);
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : null);
    const id = `${setupId(market, p)}:t${p.targetFrac}:c${p.maxRR}`;
    const stats = {
      target: rate(closed.filter((x) => x.outcome === "hit_target").length, closed.length),
      stop: rate(closed.filter((x) => x.outcome === "hit_stop").length, closed.length),
      win: rate(closed.filter((x) => x.ret! > 0).length, closed.length),
      avgRet: avg(closed.map((x) => x.ret!)),
      avgRR: avg(trades.map((x) => x.plan.rr)),
      win24: rate(with24.filter((x) => x.ret24! > 0).length, with24.length),
      avg24: avg(with24.map((x) => x.ret24!)),
    };
    insRun.run(id, batch, market, JSON.stringify(p), hours[0], hours[T - 1] + HOUR, trades.length, closed.length,
      stats.target, stats.stop, stats.win, stats.avgRet, stats.avgRR, stats.win24, stats.avg24, with24.length,
      rate(crowdWins, crowdN), crowdN ? crowdSum / crowdN : null, crowdN, rate(up, upN));
    for (const x of trades) {
      insTrade.run(id, x.coin, x.side, x.watchAt, x.entryAt, x.plan.entry, x.plan.stop, x.plan.target, x.plan.rr,
        x.s.traders, x.s.underwater, x.s.adders, x.s.cutters, x.exitAt, x.exitPx, x.outcome, x.ret, x.ret24);
    }
    const pct = (v: number | null) => (v === null ? "   —  " : `${(v * 100).toFixed(1).padStart(5)}%`);
    rows.push({
      id, avg: stats.avgRet ?? -1,
      line: `${market.padEnd(6)} min${String(p.minTraders).padStart(2)} dip${String(p.dipK).padEnd(4)} under${p.minUnder} react${p.reactH}h t${p.targetFrac} cap${p.maxRR}: ` +
        `${String(trades.length).padStart(3)} trades (${closed.length} closed) target ${pct(stats.target)} stop ${pct(stats.stop)} ` +
        `win ${pct(stats.win)} avg/trade ${pct(stats.avgRet)} RR ${(stats.avgRR ?? 0).toFixed(1)} | 24h win ${pct(stats.win24)} avg ${pct(stats.avg24)} ` +
        `| crowd-anytime 24h win ${pct(rate(crowdWins, crowdN))} avg ${pct(crowdN ? crowdSum / crowdN : null)} | market up ${pct(rate(up, upN))}`,
    });
  }
  db.exec("COMMIT");
  log(`setups: ${grid.length} settings over ${T} hours (in-sample, optimistic)`);
  for (const r of rows.sort((a, b) => b.avg - a.avg)) log(r.line);
  void now;
}
