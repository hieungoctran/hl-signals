import { connection } from "next/server";
import { getTrader } from "@/lib/queries";

export async function GET(_req: Request, ctx: RouteContext<"/api/trader/[address]">) {
  await connection();
  const { address } = await ctx.params;
  const data = getTrader(address.toLowerCase());
  return data ? Response.json(data) : Response.json({ error: "not found" }, { status: 404 });
}
