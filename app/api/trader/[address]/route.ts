import { connection } from "next/server";
import { currentUser, isAdmin } from "@/lib/auth";
import { getTrader } from "@/lib/queries";

export async function GET(_req: Request, ctx: RouteContext<"/api/trader/[address]">) {
  await connection();
  if (!isAdmin(await currentUser())) return Response.json({ error: "not found" }, { status: 404 });
  const { address } = await ctx.params;
  const data = getTrader(address.toLowerCase());
  return data ? Response.json(data) : Response.json({ error: "not found" }, { status: 404 });
}
