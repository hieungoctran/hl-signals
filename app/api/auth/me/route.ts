import { connection } from "next/server";
import { billingOf, currentUser, hasPaid, isAdmin } from "@/lib/auth";
import { manageUrl } from "@/lib/whop";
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
    trialEndsAt: viewAs === "trial" && u.trial_ends_at <= now ? now + 7 * 86_400_000 : u.trial_ends_at,
    premiumUntil: viewAs ? null : u.premium_until,
    isAdmin: isAdmin(u), tier: viewAs ?? tierOf(u), viewAs,
    // Billing: the $9 first month is for accounts that never paid; a Whop subscription can be managed there.
    paidBefore: hasPaid(u.id), billing: billingOf(u.id).membershipId ? { ...billingOf(u.id), manageUrl: manageUrl() } : null,
  } });
}
