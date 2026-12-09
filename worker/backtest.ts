// Backtest the consensus signal over the last WINDOW_DAYS.
//
// 1. Backfill (incremental): every followed trader's fills -> their position per coin at the end of
//    each hour, plus hourly candles for every coin.
// 2. Replay: rebuild hourly consensus per coin and run the signal rules for a grid of thresholds.
//
// Caveat printed with the results: traders are today's top list and scored on today's numbers, so
// the backtest knows who did well — results are optimistic. Live signals are the unbiased record.
//
// Run: node worker/backtest.ts            (fetch new data, then replay)
//      node worker/backtest.ts --no-fetch (replay only)
//      node worker/backtest.ts --no-fetch --setups-only  ("defended dip" setups only)
import { openDb } from "./db.ts";
import { replaySetups } from "./backtest-setups.ts";
import { HORIZONS, LIVE_PARAMS, marketOf, runId, signedReturn, step, type Market, type Open, type Params } from "./signals.ts";

const INFO_URL = "https://api.hyperliquid.xyz/info";
const WINDOW_DAYS = Number(process.env.HL_BT_DAYS ?? 7);
const HOUR = 3_600_000;
const PAGE = 2000;                 // userFillsByTime page size
const MAX_FILLS = Number(process.env.HL_BT_MAX_FILLS ?? 8000); // per trader, newest first
const WEIGHT_PER_MIN = Number(process.env.HL_BT_WEIGHT ?? 350); // leave room for the live worker

const db = openDb();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const now = Date.now();
const windowStart = Math.floor((now - WINDOW_DAYS * 24 * HOUR) / HOUR) * HOUR;
const hourOf = (t: number) => Math.floor(t / HOUR) * HOUR;

// ---------------------------------------------------------------- rate-limited API

let spent: { t: number; w: number }[] = [];
async function info<T>(body: object, weightOf: (res: T) => number): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    // Wait until the last minute's spend leaves room for a typical call.
    for (;;) {
      const cutoff = Date.now() - 60_000;
      spent = spent.filter((s) => s.t > cutoff);
      const used = spent.reduce((a, s) => a + s.w, 0);
      if (used + 40 <= WEIGHT_PER_MIN) break;
      await sleep(1000);
    }
    const res = await fetch(INFO_URL, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    }).catch((e: Error) => e);
    if (res instanceof Error || res.status === 429 || res.status >= 500) {
      spent.push({ t: Date.now(), w: 20 });
      if (attempt > 5) throw res instanceof Error ? res : new Error(`HTTP ${res.status}`);
      await sleep(5000 * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as T;
    spent.push({ t: Date.now(), w: weightOf(json) });
    return json;
  }
}

// ---------------------------------------------------------------- fills -> hourly positions

type Fill = { coin: string; px: string; sz: string; side: "A" | "B"; time: number; startPosition: string; tid: number };

const fillWeight = (f: Fill[]) => 20 + Math.floor(f.length / 20);

/** All fills in [a, b], paging forward. Stops early (returns partial=true) past `maxFills`. */
async function fillsForward(user: string, a: number, b: number, maxFills: number) {
  const out: Fill[] = [];
  let from = a;
  for (;;) {
    const page = await info<Fill[]>({ type: "userFillsByTime", user, startTime: from, endTime: b }, fillWeight);
    out.push(...page);
    if (page.length < PAGE) return { fills: out, partial: false };
    if (out.length >= maxFills) return { fills: out, partial: true };
    from = page[page.length - 1].time + 1;
  }
}

/**
 * Newest fills going back to windowStart (or until MAX_FILLS). Works window by window, newest
 * window first, each window fetched completely, so coverage is contiguous up to now.
 */
async function fillsBackward(user: string): Promise<{ fills: Fill[]; coverageStart: number }> {
  const latest = await info<Fill[]>({ type: "userFills", user }, fillWeight); // newest ≤2000, newest first
  latest.sort((x, y) => x.time - y.time);
  if (latest.length < PAGE || latest[0].time <= windowStart) {
    return { fills: latest.filter((f) => f.time >= windowStart), coverageStart: windowStart };
  }
  let fills = latest;
  let coverageStart = latest[0].time;
  // Estimate how long ~2000 fills take for this trader and step back by that much.
  let span = Math.max(HOUR, now - coverageStart);
  while (coverageStart > windowStart && fills.length < MAX_FILLS) {
    const a = Math.max(windowStart, coverageStart - span);
    // Never fetch more than the remaining budget: a window that overflows it is retried narrower.
    const r = await fillsForward(user, a, coverageStart - 1, MAX_FILLS - fills.length);
    if (r.partial) {
      if (span <= HOUR) break;
      span = Math.max(HOUR, Math.floor(span / 3));
      continue;
    }
    fills = r.fills.concat(fills);
    coverageStart = a;
    if (r.fills.length < PAGE / 2) span = Math.floor(span * 1.5);
  }
  return { fills, coverageStart };
}

/** Turn fills into "position at end of hour" rows; also seeds the position held before the first fill. */
function writePositions(address: string, fills: Fill[], seedHour: number | null) {
  const upsert = db.prepare("INSERT OR REPLACE INTO bt_pos(address, coin, hour, szi) VALUES(?,?,?,?)");
  const keep = db.prepare("INSERT OR IGNORE INTO bt_fills(address, tid, coin, time, px, sz, side, start) VALUES(?,?,?,?,?,?,?,?)");
  const seeded = new Set<string>();
  const seen = new Set<number>();
  for (const f of fills) {
    if (seen.has(f.tid) || !marketOf(f.coin)) continue;
    seen.add(f.tid);
    keep.run(address, f.tid, f.coin, f.time, Number(f.px), Number(f.sz), f.side === "B" ? 1 : -1, Number(f.startPosition));
    if (seedHour !== null && !seeded.has(f.coin)) {
      // INSERT OR IGNORE: an earlier fill in the seed hour wins over this seed.
      db.prepare("INSERT OR IGNORE INTO bt_pos(address, coin, hour, szi) VALUES(?,?,?,?)")
        .run(address, f.coin, seedHour, Number(f.startPosition));
      seeded.add(f.coin);
    }
    const after = Number(f.startPosition) + (f.side === "B" ? 1 : -1) * Number(f.sz);
    upsert.run(address, f.coin, hourOf(f.time), Math.abs(after) < 1e-9 ? 0 : after);
  }
}

async function backfillTraders() {
  // Fills weren't kept before: download everyone again once so setups can be replayed from them.
  const kept = (db.prepare("SELECT COUNT(*) n FROM bt_fills").get() as { n: number }).n;
  if (!kept) db.exec("DELETE FROM bt_traders; DELETE FROM bt_pos;");
  const traders = db.prepare("SELECT address FROM traders WHERE active=1 ORDER BY rank IS NULL, rank").all() as { address: string }[];
  const known = new Map((db.prepare("SELECT * FROM bt_traders").all() as {
    address: string; coverage_start: number; fills_through: number; n_fills: number;
  }[]).map((r) => [r.address, r]));
  let i = 0;
  for (const { address } of traders) {
    i++;
    try {
      const k = known.get(address);
      if (k && k.coverage_start <= windowStart + HOUR) {
        // Already covered: only fetch what's new.
        const r = await fillsForward(address, k.fills_through + 1, now, 50_000);
        db.exec("BEGIN");
        writePositions(address, r.fills, null);
        db.prepare("UPDATE bt_traders SET fills_through=?, n_fills=n_fills+? WHERE address=?").run(now, r.fills.length, address);
        db.exec("COMMIT");
      } else {
        const { fills, coverageStart } = await fillsBackward(address);
        db.exec("BEGIN");
        db.prepare("DELETE FROM bt_pos WHERE address=?").run(address);
        db.prepare("DELETE FROM bt_fills WHERE address=?").run(address);
        writePositions(address, fills, hourOf(coverageStart) - HOUR);
        db.prepare("INSERT OR REPLACE INTO bt_traders(address, coverage_start, fills_through, n_fills) VALUES(?,?,?,?)")
          .run(address, coverageStart, now, fills.length);
        db.exec("COMMIT");
        const days = ((now - coverageStart) / 86_400_000).toFixed(1);
        log(`[${i}/${traders.length}] ${address.slice(0, 10)} ${fills.length} fills, ${days}d covered`);
      }
    } catch (e) {
      try { db.exec("ROLLBACK"); } catch { /* not in a transaction */ }
      log(`[${i}/${traders.length}] ${address.slice(0, 10)} failed: ${(e as Error).message}`);
    }
  }
}

type Candle = { t: number; c: string; h: string; l: string };
async function backfillCandles(coins: string[]) {
  db.exec("DELETE FROM bt_candles WHERE high IS NULL"); // older rows had closes only
  let i = 0;
  for (const coin of coins) {
    i++;
    const last = (db.prepare("SELECT MAX(hour) h FROM bt_candles WHERE coin=?").get(coin) as { h: number | null }).h;
    const from = Math.max(windowStart, (last ?? 0) + HOUR);
    if (from > now - HOUR) continue;
    try {
      const cs = await info<Candle[]>({ type: "candleSnapshot", req: { coin, interval: "1h", startTime: from, endTime: now } },
        (r) => 20 + Math.floor((Array.isArray(r) ? r.length : 0) / 60));
      const ins = db.prepare("INSERT OR REPLACE INTO bt_candles(coin, hour, close, high, low) VALUES(?,?,?,?,?)");
      db.exec("BEGIN");
      // Only completed hours: the current one is still moving.
      for (const c of cs) if (c.t + HOUR <= now) ins.run(coin, c.t, Number(c.c), Number(c.h), Number(c.l));
      db.exec("COMMIT");
    } catch (e) {
      log(`candles ${coin} failed: ${(e as Error).message}`);
    }
    if (i % 50 === 0) log(`candles ${i}/${coins.length}`);
  }
}

// ---------------------------------------------------------------- replay

type Series = Map<string, Float64Array>; // address -> szi per hour index (NaN = unknown)

function buildSeries(hours: number[]) {
  const idx = new Map(hours.map((h, i) => [h, i]));
  const traders = db.prepare(`SELECT t.address, t.score, b.coverage_start FROM traders t
    JOIN bt_traders b ON b.address = t.address WHERE t.active = 1`).all() as
    { address: string; score: number; coverage_start: number }[];
  const score = new Map(traders.map((t) => [t.address, t.score]));
  const byCoin = new Map<string, Series>();
  const get = (coin: string, address: string) => {
    let s = byCoin.get(coin);
    if (!s) byCoin.set(coin, (s = new Map()));
    let arr = s.get(address);
    if (!arr) s.set(address, (arr = new Float64Array(hours.length).fill(NaN)));
    return arr;
  };

  for (const t of traders) {
    const firstIdx = hours.findIndex((h) => h >= hourOf(t.coverage_start));
    if (firstIdx === -1) continue;
    const rows = db.prepare("SELECT coin, hour, szi FROM bt_pos WHERE address=? ORDER BY coin, hour").all(t.address) as
      { coin: string; hour: number; szi: number }[];
    const coins = new Map<string, { hour: number; szi: number }[]>();
    for (const r of rows) (coins.get(r.coin) ?? coins.set(r.coin, []).get(r.coin)!).push(r);
    // Coins with no fills in the window: the position held now was held all along.
    const live = db.prepare("SELECT coin, szi FROM positions WHERE address=?").all(t.address) as { coin: string; szi: number }[];
    for (const p of live) if (!coins.has(p.coin)) coins.set(p.coin, [{ hour: hours[0] - HOUR, szi: p.szi }]);

    for (const [coin, pts] of coins) {
      if (!marketOf(coin)) continue;
      const arr = get(coin, t.address);
      let j = 0;
      let cur = 0;
      for (let i = 0; i < hours.length; i++) {
        while (j < pts.length && pts[j].hour <= hours[i]) cur = pts[j++].szi;
        if (i >= firstIdx) arr[i] = cur;
      }
    }
  }
  // Coverage per hour: which traders are known at hour i (needed to count "traders" fairly).
  return { byCoin, score, idx };
}

type Result = {
  market: Market; params: Params; n: number;
  wins: number[]; sums: number[]; counts: number[];
  baseUp: number; baseN: number;
  signals: (Open & { coin: string; closedAt: number | null; closePx: number | null; reason: string | null; rets: (number | null)[] })[];
};

function replay(hours: number[], grid: { market: Market; params: Params }[]) {
  const { byCoin, score } = buildSeries(hours);
  const T = hours.length;

  // Consensus per coin per hour (independent of the settings being tested).
  type Series2 = { market: Market; n: Int32Array; L: Int32Array; S: Int32Array; bias: Float64Array; px: Float64Array };
  const coins = new Map<string, Series2>();
  for (const [coin, series] of byCoin) {
    const market = marketOf(coin);
    if (!market) continue;
    const px = new Float64Array(T).fill(NaN);
    const rows = db.prepare("SELECT hour, close FROM bt_candles WHERE coin=? AND hour >= ?").all(coin, hours[0]) as { hour: number; close: number }[];
    const at = new Map(rows.map((r) => [r.hour, r.close]));
    hours.forEach((h, i) => { const c = at.get(h); if (c !== undefined) px[i] = c; });
    const c: Series2 = { market, n: new Int32Array(T), L: new Int32Array(T), S: new Int32Array(T), bias: new Float64Array(T), px };
    for (let i = 0; i < T; i++) {
      let L = 0, S = 0, wl = 0, ws = 0, wt = 0;
      for (const [addr, arr] of series) {
        const v = arr[i];
        if (!(v === v) || v === 0) continue; // NaN (unknown) or flat
        const w = score.get(addr) ?? 0;
        wt += w;
        if (v > 0) { L++; wl += w; } else { S++; ws += w; }
      }
      c.n[i] = L + S; c.L[i] = L; c.S[i] = S; c.bias[i] = wt ? (wl - ws) / wt : 0;
    }
    coins.set(coin, c);
  }

  // Market-wide mean consensus per hour, over coins with enough traders (for "relative" settings).
  const meanCache = new Map<string, Float64Array>();
  const meanBias = (market: Market, minT: number) => {
    const key = `${market}:${minT}`;
    let m = meanCache.get(key);
    if (m) return m;
    m = new Float64Array(T);
    for (let i = 0; i < T; i++) {
      let sum = 0, k = 0;
      for (const c of coins.values()) if (c.market === market && c.n[i] >= minT) { sum += c.bias[i]; k++; }
      m[i] = k ? sum / k : 0;
    }
    meanCache.set(key, m);
    return m;
  };

  return grid.map(({ market, params }) => {
    const res: Result = { market, params, n: 0, wins: [0, 0, 0], sums: [0, 0, 0], counts: [0, 0, 0], baseUp: 0, baseN: 0, signals: [] };
    const mean = params.relative ? meanBias(market, params.minTraders) : null;
    for (const [coin, c] of coins) {
      if (c.market !== market) continue;
      const px = c.px;
      let open: Open | null = null;
      let cur: Result["signals"][number] | null = null;
      for (let i = 0; i < T; i++) {
        const p = px[i];
        const n = c.n[i];
        const bias = mean ? Math.max(-1, Math.min(1, c.bias[i] - mean[i])) : c.bias[i];
        const agg = n && p === p ? { traders: n, bias, long: c.L[i], short: c.S[i], px: p } : null;
        if (agg && n >= params.minTraders && i + 24 < T && px[i + 24] === px[i + 24]) {
          res.baseN++;
          if (px[i + 24] > p) res.baseUp++;
        }
        const r = step(open, agg, params, hours[i] + HOUR); // known once the hour has closed
        if (r.closed && cur) {
          cur.closedAt = hours[i] + HOUR;
          cur.closePx = agg?.px ?? null;
          cur.reason = r.closed.reason;
        }
        if (r.opened) {
          cur = { ...r.opened, coin, closedAt: null, closePx: null, reason: null, rets: [] };
          HORIZONS.forEach((h, k) => {
            const later = px[i + h];
            cur!.rets[k] = i + h < T && later === later ? signedReturn(r.opened!.side, r.opened!.openPx, later) : null;
          });
          res.signals.push(cur);
        }
        open = r.open;
      }
    }
    res.n = res.signals.length;
    for (const sg of res.signals) {
      sg.rets.forEach((v, k) => {
        if (v === null) return;
        res.counts[k]++;
        res.sums[k] += v;
        if (v > 0) res.wins[k]++;
      });
    }
    return res;
  });
}

function saveResults(results: Result[], hours: number[]) {
  const batch = Date.now();
  const insRun = db.prepare(`INSERT INTO bt_runs(id, batch, market, enter, exit, min_traders, window_start, window_end, n,
    win_1h, win_4h, win_24h, avg_1h, avg_4h, avg_24h, n_24h, base_up_24h, mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insSig = db.prepare(`INSERT INTO signals(source, coin, side, opened_at, open_px, open_bias, open_traders, open_agree,
    peak_bias, closed_at, close_px, close_reason, ret_1h, ret_4h, ret_24h) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  db.exec("BEGIN");
  // Keep only the latest batch.
  db.prepare("DELETE FROM signals WHERE source LIKE 'bt:%'").run();
  db.prepare("DELETE FROM bt_runs").run();
  for (const r of results) {
    const id = runId(r.market, r.params);
    const rate = (k: number) => (r.counts[k] ? r.wins[k] / r.counts[k] : null);
    const avg = (k: number) => (r.counts[k] ? r.sums[k] / r.counts[k] : null);
    insRun.run(id, batch, r.market, r.params.enter, r.params.exit, r.params.minTraders, hours[0], hours[hours.length - 1] + HOUR,
      r.n, rate(0), rate(1), rate(2), avg(0), avg(1), avg(2), r.counts[2], r.baseN ? r.baseUp / r.baseN : null,
      r.params.relative ? "relative" : "absolute");
    for (const s of r.signals) {
      insSig.run(id, s.coin, s.side, s.openedAt, s.openPx, s.openBias, s.traders, s.agree, s.peak,
        s.closedAt, s.closePx, s.reason, s.rets[0], s.rets[1], s.rets[2]);
    }
  }
  db.exec("COMMIT");
}

// ---------------------------------------------------------------- main

async function main() {
  const fetchData = !process.argv.includes("--no-fetch");
  log(`backtest over the last ${WINDOW_DAYS} days`);
  if (fetchData) {
    await backfillTraders();
    const coins = (db.prepare("SELECT DISTINCT coin FROM bt_pos UNION SELECT DISTINCT coin FROM positions").all() as { coin: string }[])
      .map((r) => r.coin).filter((c) => marketOf(c));
    log(`fetching hourly candles for ${coins.length} coins`);
    await backfillCandles(coins);
  }

  const hours: number[] = [];
  for (let h = windowStart; h + HOUR <= now; h += HOUR) hours.push(h);

  const grid: { market: Market; params: Params }[] = [];
  for (const relative of [false, true]) {
    for (const enter of [0.3, 0.5, 0.7]) {
      const exit = Math.round(enter * 40) / 100;
      for (const m of [5, 8, 12]) grid.push({ market: "crypto", params: { enter, exit, minTraders: m, relative } });
      for (const m of [3, 5, 8]) grid.push({ market: "stocks", params: { enter, exit, minTraders: m, relative } });
    }
  }
  // Make sure the live settings are in the grid.
  for (const market of ["crypto", "stocks"] as const) {
    const p = LIVE_PARAMS[market];
    if (!grid.some((g) => runId(g.market, g.params) === runId(market, p))) grid.push({ market, params: p });
  }

  if (process.argv.includes("--setups-only")) { replaySetups(db, hours, now, log); return; }
  log(`replaying ${hours.length} hours × ${grid.length} settings`);
  const results = replay(hours, grid);
  saveResults(results, hours);
  replaySetups(db, hours, now, log);
  for (const r of results) {
    const pct = (x: number | null) => (x === null ? "  —  " : `${(x * 100).toFixed(1)}%`);
    const k = 2;
    log(`${r.market.padEnd(6)} ${r.params.relative ? "rel" : "abs"} enter ${r.params.enter} min ${String(r.params.minTraders).padStart(2)}: ` +
      `${String(r.n).padStart(4)} signals, 24h win ${pct(r.counts[k] ? r.wins[k] / r.counts[k] : null)} ` +
      `avg ${pct(r.counts[k] ? r.sums[k] / r.counts[k] : null)} (n=${r.counts[k]}), market up 24h ${pct(r.baseN ? r.baseUp / r.baseN : null)}`);
  }
  log("done. Note: in-sample — traders were picked for doing well recently, so this is optimistic.");
}

main().catch((e) => { console.error(e); process.exit(1); });
