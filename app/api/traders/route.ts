import { connection } from "next/server";
import { getTraders } from "@/lib/queries";

export async function GET() {
  await connection();
  return Response.json(getTraders());
}
