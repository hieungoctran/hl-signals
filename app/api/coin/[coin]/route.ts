import { connection } from "next/server";
import { getCoin } from "@/lib/queries";

export async function GET(_req: Request, ctx: RouteContext<"/api/coin/[coin]">) {
  await connection();
  const { coin } = await ctx.params;
  const data = getCoin(decodeURIComponent(coin));
  return data ? Response.json(data) : Response.json({ error: "not ready" }, { status: 503 });
}
