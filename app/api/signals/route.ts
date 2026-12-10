import { connection } from "next/server";
import { FREE_LIMITS, viewer, type Gate } from "@/lib/entitlements";
import { isStock } from "@/lib/markets";
import { getSignals } from "@/lib/queries";
import { LIVE_PARAMS, runId } from "@/worker/signals";

export async function GET() {
  await connection();
  const ids = { crypto: runId("crypto", LIVE_PARAMS.crypto), stocks: runId("stocks", LIVE_PARAMS.stocks) };
  const data = getSignals(ids);
  if (!data) return Response.json({ error: "not ready" }, { status: 503 });
  const { tier, full } = await viewer();
  const gate: Gate = { tier, full, locked: {} };
  let open = data.open;
  if (!full) {
    // Free: the strongest 30% (rounded up), and only once they're an hour old. The track record stays public.
    // Counted per market, since the page shows crypto and stocks on separate tabs.
    const cutoff = Date.now() - FREE_LIMITS.signalDelayMs;
    open = [];
    for (const market of ["crypto", "stocks"] as const) {
      const all = data.open.filter((s) => isStock(s.coin) === (market === "stocks"));
      const shown = all.filter((s) => s.opened_at <= cutoff)
        .sort((a, b) => Math.abs(b.open_bias) - Math.abs(a.open_bias)).slice(0, Math.ceil(all.length * FREE_LIMITS.signalShare));
      open.push(...shown);
      gate.locked[market] = all.length - shown.length;
    }
  }
  return Response.json({ ...data, open, gate, params: LIVE_PARAMS, liveRunIds: ids });
}
