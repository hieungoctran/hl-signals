// How the shadow "fresh agreement" rules (worker/fresh-rules.ts) are doing on live data.
import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync(new URL("../data/hl.db", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const rows = db.prepare(`SELECT rule, COUNT(*) n, SUM(closed_at IS NOT NULL) closed,
    SUM(ret > 0) wins, AVG(ret) avg, SUM(outcome='hit_tp') tp, SUM(outcome='hit_sl') sl, SUM(outcome='timeout') timeout,
    SUM(side > 0) longs, MIN(opened_at) since
  FROM fresh_trades GROUP BY rule`).all() as Record<string, number | string>[];
if (!rows.length) console.log("no fresh-rule trades yet");
for (const r of rows) {
  const closed = Number(r.closed), pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  console.log(`${r.rule}: ${r.n} trades since ${new Date(Number(r.since)).toISOString().slice(0, 16)} (${r.longs} long), ${closed} closed` +
    (closed ? ` — win ${pct(Number(r.wins) / closed)}, avg ${pct(Number(r.avg))}, tp ${r.tp} / sl ${r.sl} / timeout ${r.timeout}` : ""));
}
