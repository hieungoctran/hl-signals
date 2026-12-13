import { connection } from "next/server";
import { currentUser, isAdmin, requestBotAction, sameOrigin } from "@/lib/auth";
import { getBot } from "@/lib/queries";

/** Admin: the Hyperliquid bot's status and trades. */
export async function GET() {
  await connection();
  if (!isAdmin(await currentUser())) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(getBot());
}

/** Admin: pause, resume or close everything. The worker acts within a few seconds. */
export async function POST(req: Request) {
  await connection();
  const me = await currentUser();
  if (!sameOrigin(req) || !isAdmin(me)) return Response.json({ error: "not found" }, { status: 404 });
  const action = (await req.json().catch(() => ({}))).action;
  if (action !== "bot_pause" && action !== "bot_resume" && action !== "bot_close_all") return Response.json({ error: "bad action" }, { status: 400 });
  return Response.json({ ok: true, id: requestBotAction(me!.username, action) });
}
