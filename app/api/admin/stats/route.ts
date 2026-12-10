import { connection } from "next/server";
import { allUsersForTiers, currentUser, dailyStats, isAdmin, statsSince } from "@/lib/auth";
import { tierOf } from "@/lib/entitlements";

export async function GET() {
  await connection();
  if (!isAdmin(await currentUser())) return Response.json({ error: "not found" }, { status: 404 });
  const now = Date.now();
  const tiers = { trial: 0, free: 0, premium: 0 };
  const users = allUsersForTiers();
  for (const u of users) tiers[tierOf(u, now) as keyof typeof tiers]++;
  return Response.json({ days: dailyStats(30), tiers, total: users.length, since: statsSince() });
}
