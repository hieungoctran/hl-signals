import type { SetupRow } from "@/lib/queries";

/** The same trade is often found by several settings at once: show it once, with every setting that found it. */
export function group(rows: SetupRow[], key: (r: SetupRow) => string) {
  const out = new Map<string, { row: SetupRow; settings: string[] }>();
  for (const r of rows) {
    const k = key(r);
    const g = out.get(k);
    if (g) g.settings.push(r.params_id);
    else out.set(k, { row: r, settings: [r.params_id] });
  }
  return [...out.values()];
}
export const minute = (t: number | null) => Math.floor((t ?? 0) / 60_000);
export const setting = (id: string) => id.endsWith(":pick") ? `Admin pick · ${id.split(":")[1]}` : id.endsWith(":trust") ? `Admin trust · ${id.split(":")[1]}` : id.endsWith(":trustdip") ? `Trust wallet dip · ${id.split(":")[1]}` : id === "fresh:stocks:top5" ? "Top trader down 10% · stocks" : id === "fresh:crypto:top5" ? "Top trader down 10% · crypto" : id === "fresh:stocks:dip" ? "Traders underwater · stocks" : id === "fresh:crypto:v2" ? "Recent entrants · crypto" : id.startsWith("fresh:") ? `Fresh agreement · ${id.split(":")[1]}` : id.replace(/^setup:/, "").replace(/:d[\d.]+/, "").replace(/:r(\d+)/, " · $1h");
export const sideOf = (r: SetupRow) => (r.side > 0 ? "long" : "short") as "long" | "short";
export const OUTCOME: Record<string, { label: string; cls: string }> = {
  hit_target: { label: "Target hit", cls: "bg-long/10 text-long" },
  locked_profit: { label: "Profit locked", cls: "bg-long/10 text-long" },
  basket_tp: { label: "Basket take-profit", cls: "bg-long/10 text-long" },
  hit_stop: { label: "Stopped out", cls: "bg-short/10 text-short" },
  expired: { label: "Expired", cls: "bg-surface-2 text-muted" },
  closed_early: { label: "Closed", cls: "bg-surface-2 text-muted" },
  trader_exit: { label: "Trader exit", cls: "bg-surface-2 text-muted" },
  manual_close: { label: "Closed", cls: "bg-surface-2 text-muted" },
  breakeven: { label: "Breakeven exit", cls: "bg-surface-2 text-muted" },
};
