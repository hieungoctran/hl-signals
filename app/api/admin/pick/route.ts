import { connection } from "next/server";
import { currentUser, isAdmin, requestPick, sameOrigin } from "@/lib/auth";

/** Admin: open an Alerts trade on a Watching Pro Trade row, on the top trader's side, at market. The worker does it within seconds. */
export async function POST(req: Request) {
  await connection();
  const me = await currentUser();
  if (!sameOrigin(req) || !isAdmin(me)) return Response.json({ error: "not found" }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  const coin = String(body.coin ?? ""), side = Number(body.side);
  if (!/^(xyz:)?[A-Za-z0-9]{1,20}$/.test(coin) || (side !== 1 && side !== -1)) return Response.json({ error: "bad request" }, { status: 400 });
  return Response.json({ ok: true, req: requestPick(me!.username, coin, side) });
}
