import { connection } from "next/server";
import { FREE_LIMITS, viewer, type Gate } from "@/lib/entitlements";
import { getOverview } from "@/lib/queries";

export async function GET(req: Request) {
  await connection();
  const market = new URL(req.url).searchParams.get("market") === "stocks" ? "stocks" : "crypto";
  const { tier, full } = await viewer();
  const gate: Gate = { tier, full, locked: {} };
  if (full) return Response.json({ ...getOverview(market), gate });
  // Free: the busiest tickers, and the live feed a few minutes behind.
  const data = getOverview(market, Date.now() - FREE_LIMITS.eventDelayMs, FREE_LIMITS.events);
  gate.locked.tickers = Math.max(0, data.coins.length - FREE_LIMITS.tickers);
  gate.locked.eventDelayMin = FREE_LIMITS.eventDelayMs / 60_000;
  // Market-wide totals still count every coin, so the headline numbers don't change with the tier.
  const totals = data.coins.reduce((t, c) => ({ long: t.long + c.long_ntl, short: t.short + c.short_ntl }), { long: 0, short: 0 });
  return Response.json({ ...data, coins: data.coins.slice(0, FREE_LIMITS.tickers), totals, gate });
}
