import { connection } from "next/server";
import { getOverview } from "@/lib/queries";

export async function GET(req: Request) {
  await connection();
  const market = new URL(req.url).searchParams.get("market") === "stocks" ? "stocks" : "crypto";
  return Response.json(getOverview(market));
}
