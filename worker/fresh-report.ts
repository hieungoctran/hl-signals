// How the "fresh agreement" rules (worker/fresh-rules.ts), shown on the Alerts page, are doing.
import { DatabaseSync } from "node:sqlite";
import { FRESH_RULES, STAR_RULE } from "./fresh-rules.ts";

const db = new DatabaseSync(new URL("../data/hl.db", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const ids = [...FRESH_RULES.map((r) => r.id), STAR_RULE.id]; // star:crypto:v1 runs hidden
const rows = db.prepare(`SELECT params_id rule, COUNT(*) n, SUM(state = 'closed') closed,
    SUM(state = 'closed' AND ret > 0) wins, AVG(CASE WHEN state = 'closed' THEN ret END) avg,
    SUM(outcome IN ('hit_target','locked_profit')) tp, SUM(outcome='hit_stop') sl, SUM(outcome='expired') expired,
    SUM(side > 0) longs, MIN(entry_at) since
  FROM setups WHERE params_id IN (${ids.map(() => "?").join(",")}) GROUP BY params_id`).all(...ids) as Record<string, number | string>[];
if (!rows.length) console.log("no fresh-rule trades yet");
for (const r of rows) {
  const closed = Number(r.closed), pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  console.log(`${r.rule}: ${r.n} trades since ${new Date(Number(r.since)).toISOString().slice(0, 16)} (${r.longs} long), ${closed} closed` +
    (closed ? ` — win ${pct(Number(r.wins) / closed)}, avg ${pct(Number(r.avg))}, target ${r.tp} / stop ${r.sl} / expired ${r.expired}` : ""));
}

// The same Alerts trades under the hidden exits (worker/exit-shadow.ts), in R (R = the stop distance).
const hasX = db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='setup_exits'").get() as { n: number };
if (hasX.n) {
  const cmp = db.prepare(`SELECT s.params_id rule, x.exit_id, COUNT(*) n, AVG(x.ret_r) shadow_r, SUM(x.ret_r > 0) wins,
      AVG(s.ret / (ABS(s.entry - COALESCE(s.stop0, s.stop)) / s.entry)) live_r, SUM(s.ret > 0) live_wins
    FROM setup_exits x JOIN setups s ON s.id = x.setup_id
    WHERE x.closed_at IS NOT NULL AND s.state = 'closed' GROUP BY s.params_id, x.exit_id`).all() as
    { rule: string; exit_id: string; n: number; shadow_r: number; wins: number; live_r: number; live_wins: number }[];
  if (cmp.length) console.log("\nexit comparison on the same closed trades (avg R per trade):");
  for (const c of cmp) console.log(`  ${c.rule} ${c.exit_id}: ${c.n} trades — shadow ${c.shadow_r.toFixed(2)}R (win ${Math.round(100 * c.wins / c.n)}%)` +
    ` vs live exit ${c.live_r.toFixed(2)}R (win ${Math.round(100 * c.live_wins / c.n)}%)`);
}
