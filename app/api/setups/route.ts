import { connection } from "next/server";
import { viewer } from "@/lib/entitlements";
import { getSetups } from "@/lib/queries";

/** Defended-dip alerts: Premium and trial only. */
export async function GET() {
  await connection();
  const { tier, full } = await viewer();
  if (!full) return Response.json({ error: "premium", tier }, { status: 403 });
  const data = getSetups();
  if (!data) return Response.json({ error: "not ready" }, { status: 503 });
  return Response.json(data);
}
