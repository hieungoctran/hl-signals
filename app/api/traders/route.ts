import { connection } from "next/server";
import { currentUser, isAdmin } from "@/lib/auth";
import { getTraders } from "@/lib/queries";

export async function GET() {
  await connection();
  if (!isAdmin(await currentUser())) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(getTraders());
}
