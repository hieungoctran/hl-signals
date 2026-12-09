import { connection } from "next/server";
import { currentUser, isAdmin } from "@/lib/auth";
import { getSetups } from "@/lib/queries";

/** Defended-dip setups scored in the background. Admins only: not a product feature yet. */
export async function GET() {
  await connection();
  if (!isAdmin(await currentUser())) return Response.json({ error: "not found" }, { status: 404 });
  const data = getSetups();
  if (!data) return Response.json({ error: "not ready" }, { status: 503 });
  return Response.json(data);
}
