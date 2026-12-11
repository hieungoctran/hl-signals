import { connection } from "next/server";
import { currentUser, isAdmin, requestBasketClose, sameOrigin } from "@/lib/auth";

/** Admin: close every open Alerts trade at market now, profit or loss. The worker does it within a few seconds. */
export async function POST(req: Request) {
  await connection();
  const me = await currentUser();
  if (!sameOrigin(req) || !isAdmin(me)) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json({ ok: true, id: requestBasketClose(me!.username) });
}
