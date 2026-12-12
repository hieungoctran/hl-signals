import { connection } from "next/server";
import { currentUser, isAdmin, requestTradeClose, sameOrigin } from "@/lib/auth";

/** Admin: close one open Alerts trade at market now, profit or loss. The worker does it within a few seconds. */
export async function POST(req: Request) {
  await connection();
  const me = await currentUser();
  if (!sameOrigin(req) || !isAdmin(me)) return Response.json({ error: "not found" }, { status: 404 });
  const id = Number((await req.json().catch(() => ({}))).id);
  if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "bad id" }, { status: 400 });
  return Response.json({ ok: true, req: requestTradeClose(me!.username, id) });
}
