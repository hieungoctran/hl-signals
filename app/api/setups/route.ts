import { connection } from "next/server";
import { FREE_LIMITS, viewer, type Gate } from "@/lib/entitlements";
import { getSetups } from "@/lib/queries";

/**
 * Defended-dip alerts. Premium and trial get everything; Free gets the newest open entries in full
 * and only a count of the others (cut here, so the API can't be used to see them).
 */
export async function GET() {
  await connection();
  const { tier, full } = await viewer();
  const data = getSetups();
  if (!data) return Response.json({ error: "not ready" }, { status: 503 });
  if (full) return Response.json({ ...data, gate: { tier, full, locked: {} } satisfies Gate });

  // One alert can be logged more than once; count tickers, newest first (getSetups sorts by entry time).
  const shown = new Set<string>();
  for (const r of data.open) {
    if (shown.size >= FREE_LIMITS.setups) break;
    shown.add(`${r.coin}|${r.side}`);
  }
  const visible = (r: { coin: string; side: number; state: string }) => r.state !== "entry" || shown.has(`${r.coin}|${r.side}`);
  const open = data.open.filter(visible);
  const hidden = new Set(data.open.filter((r) => !visible(r)).map((r) => `${r.coin}|${r.side}`)).size;
  return Response.json({
    // A crypto signal waiting for its dip: free users see that it waits, not the wait price.
    ...data, open, history: data.history.filter(visible), stats: [],
    watching: data.watching.map((r) => (r.params_id.startsWith("fresh:")
      ? { ...r, entry_lo: null, entry_hi: null, crowd_entry: null, entry: null, stop: null, target: null, stop0: null } : r)),
    gate: { tier, full, locked: { open: hidden } } satisfies Gate,
  });
}
