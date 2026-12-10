import { connection } from "next/server";
import { FREE_LIMITS, viewer, type Gate } from "@/lib/entitlements";
import { getCoin } from "@/lib/queries";

export async function GET(req: Request, ctx: RouteContext<"/api/coin/[coin]">) {
  await connection();
  const { coin } = await ctx.params;
  const name = decodeURIComponent(coin);
  const { tier, full } = await viewer();
  const gate: Gate = { tier, full, locked: {} };
  if (full) {
    const days = new URL(req.url).searchParams.get("range") === "7d" ? 7 : 1;
    const data = getCoin(name, { days });
    return data ? Response.json({ ...data, gate }) : Response.json({ error: "not ready" }, { status: 503 });
  }
  // Free: the crowd's totals, but not who they are or where they got in; 24h chart; feed delayed.
  const data = getCoin(name, { eventsBefore: Date.now() - FREE_LIMITS.eventDelayMs, eventLimit: FREE_LIMITS.events });
  if (!data) return Response.json({ error: "not ready" }, { status: 503 });
  const longs = data.positions.filter((p) => p.szi > 0), shorts = data.positions.filter((p) => p.szi < 0);
  const score = (rows: typeof longs) => rows.reduce((s, p) => s + (p.score ?? 0), 0);
  const wl = score(longs), ws = score(shorts);
  const summary = {
    long_count: longs.length, short_count: shorts.length,
    long_ntl: longs.reduce((s, p) => s + p.position_value, 0), short_ntl: shorts.reduce((s, p) => s + p.position_value, 0),
    bias: wl + ws ? (wl - ws) / (wl + ws) : 0,
  };
  gate.locked.positions = data.positions.length;
  gate.locked.eventDelayMin = FREE_LIMITS.eventDelayMs / 60_000;
  return Response.json({ ...data, positions: [], summary, gate });
}
