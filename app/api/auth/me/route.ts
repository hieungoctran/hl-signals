import { connection } from "next/server";
import { currentUser, isAdmin } from "@/lib/auth";

export async function GET() {
  await connection();
  const u = await currentUser();
  if (!u) return Response.json({ user: null });
  return Response.json({ user: { username: u.username, email: u.email, trialEndsAt: u.trial_ends_at, isAdmin: isAdmin(u) } });
}
