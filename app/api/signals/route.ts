import { connection } from "next/server";
import { getSignals } from "@/lib/queries";
import { LIVE_PARAMS, runId } from "@/worker/signals";

export async function GET() {
  await connection();
  const ids = { crypto: runId("crypto", LIVE_PARAMS.crypto), stocks: runId("stocks", LIVE_PARAMS.stocks) };
  const data = getSignals(ids);
  if (!data) return Response.json({ error: "not ready" }, { status: 503 });
  return Response.json({ ...data, params: LIVE_PARAMS, liveRunIds: ids });
}
