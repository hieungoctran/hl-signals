import { connection } from "next/server";
import { currentUser, isAdmin, TRIAL_DAYS } from "@/lib/auth";
import { tierOf, viewAsOf } from "@/lib/entitlements";

export async function GET() {
  await connection();
  const u = await currentUser();
  if (!u) return Response.json({ user: null });
  const viewAs = await viewAsOf(u);
  const now = Date.now();
  return Response.json({ user: {
    username: u.username, email: u.email,
    // Viewing as trial: show a fresh trial, whatever the admin account's own dates are.
    trialEndsAt: viewAs === "trial" && u.trial_ends_at <= now ? now + TRIAL_DAYS * 86_400_000 : u.trial_ends_at,
    premiumUntil: viewAs ? null : u.premium_until,
    isAdmin: isAdmin(u), tier: viewAs ?? tierOf(u), viewAs,
  } });
}
