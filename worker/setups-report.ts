// How the background "defended dip" setups are doing on real data.
// Run: npm run setups:report            (data/hl.db)
//      node worker/setups-report.ts path/to/hl.db
import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync(process.argv[2] ?? "data/hl.db", { readOnly: true });
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(1)}%`);

const since = (db.prepare("SELECT MIN(watch_at) t FROM setups").get() as { t: number | null }).t;
if (!since) {
  console.log("No setups recorded yet.");
  process.exit(0);
}
console.log(`Defended-dip setups since ${new Date(since).toISOString().slice(0, 16).replace("T", " ")} UTC\n`);

const runs = db.prepare(`SELECT params_id,
    COUNT(*) watched,
    SUM(entry_at IS NOT NULL) entries,
    SUM(outcome IN ('hit_target','hit_stop','expired','closed_early')) closed,
    SUM(outcome = 'hit_target') target, SUM(outcome = 'hit_stop') stop, SUM(outcome = 'expired') expired,
    SUM(ret > 0) wins, AVG(ret) avg_ret, AVG(rr) avg_rr,
    SUM(ret_24h IS NOT NULL) n24, SUM(ret_24h > 0) w24, AVG(ret_24h) avg24,
    SUM(state = 'entry') open_now, SUM(state = 'watching') watching_now
  FROM setups GROUP BY params_id ORDER BY params_id`).all() as Record<string, number | string | null>[];

console.table(runs.map((r) => {
  const closed = Number(r.closed) || 0;
  const n24 = Number(r.n24) || 0;
  return {
    setting: String(r.params_id).replace("setup:", ""),
    watched: r.watched, entries: r.entries, open: r.open_now, watching: r.watching_now,
    closed, "target": closed ? pct(Number(r.target) / closed) : "—", "stop": closed ? pct(Number(r.stop) / closed) : "—",
    "win": closed ? pct(Number(r.wins) / closed) : "—", "avg/trade": pct(r.avg_ret as number | null),
    "R:R": r.avg_rr === null ? "—" : Number(r.avg_rr).toFixed(1),
    "24h win": n24 ? pct(Number(r.w24) / n24) : "—", "24h avg": pct(r.avg24 as number | null), n24,
  };
}));

// Baseline: the consensus signals the site already shows, over the same period.
const base = db.prepare(`SELECT COUNT(*) n, SUM(ret_24h > 0) w, AVG(ret_24h) a FROM signals
  WHERE source='live' AND ret_24h IS NOT NULL AND opened_at >= ?`).get(since) as { n: number; w: number | null; a: number | null };
console.log(`Baseline — live consensus signals, same period: ${base.n} with a 24h result, ` +
  `24h win ${base.n ? pct((base.w ?? 0) / base.n) : "—"}, avg ${pct(base.a)}\n`);

const recent = db.prepare(`SELECT params_id, coin, side, state, entry_at, entry, stop, target, rr, crowd, underwater, adders, cutters, outcome, ret, ret_24h
  FROM setups WHERE entry_at IS NOT NULL ORDER BY entry_at DESC LIMIT 20`).all() as Record<string, number | string | null>[];
if (recent.length) {
  console.log("Latest entries:");
  console.table(recent.map((r) => ({
    setting: String(r.params_id).replace("setup:", ""), coin: r.coin, side: Number(r.side) > 0 ? "LONG" : "SHORT",
    at: new Date(Number(r.entry_at)).toISOString().slice(5, 16).replace("T", " "),
    entry: r.entry, stop: Number(r.stop).toPrecision(5), target: Number(r.target).toPrecision(5), "R:R": Number(r.rr).toFixed(1),
    crowd: r.crowd, under: pct(r.underwater as number), "+/-": `${r.adders}/${r.cutters}`,
    result: r.outcome ?? r.state, ret: pct(r.ret as number | null), "24h": pct(r.ret_24h as number | null),
  })));
}
