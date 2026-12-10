// How the "fresh agreement" rules (worker/fresh-rules.ts), shown on the Alerts page, are doing.
import { DatabaseSync } from "node:sqlite";
import { FRESH_RULES, STAR_RULE } from "./fresh-rules.ts";

const db = new DatabaseSync(new URL("../data/hl.db", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const ids = [...FRESH_RULES.map((r) => r.id), STAR_RULE.id]; // star:crypto:v1 runs hidden
const rows = db.prepare(`SELECT params_id rule, COUNT(*) n, SUM(state = 'closed') closed,
    SUM(state = 'closed' AND ret > 0) wins, AVG(CASE WHEN state = 'closed' THEN ret END) avg,
    SUM(outcome='hit_target') tp, SUM(outcome='hit_stop') sl, SUM(outcome='expired') expired,
    SUM(side > 0) longs, MIN(entry_at) since
  FROM setups WHERE params_id IN (${ids.map(() => "?").join(",")}) GROUP BY params_id`).all(...ids) as Record<string, number | string>[];
if (!rows.length) console.log("no fresh-rule trades yet");
for (const r of rows) {
  const closed = Number(r.closed), pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  console.log(`${r.rule}: ${r.n} trades since ${new Date(Number(r.since)).toISOString().slice(0, 16)} (${r.longs} long), ${closed} closed` +
    (closed ? ` — win ${pct(Number(r.wins) / closed)}, avg ${pct(Number(r.avg))}, target ${r.tp} / stop ${r.sl} / expired ${r.expired}` : ""));
}
