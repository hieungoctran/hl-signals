// Who sees what. One place decides the tier; every API trims its data with it, so a locked feature
// stays locked even when someone calls the API directly.
import { cookies } from "next/headers";
import { currentUser, isAdmin, type User } from "@/lib/auth";

/** anon: signed out · trial: first days after signup · free: trial over, not paying · premium: paying (or admin). */
export type Tier = "anon" | "trial" | "free" | "premium";

export function tierOf(u: User | null, now = Date.now()): Tier {
  if (!u) return "anon";
  if (isAdmin(u) || (u.premium_until ?? 0) > now) return "premium";
  if (u.trial_ends_at > now) return "trial";
  return "free";
}

/** Trial gets everything Premium gets, Alerts included, so people see what they'd pay for. */
export const hasFullAccess = (t: Tier) => t === "trial" || t === "premium";

/** What a Free (or signed-out) viewer gets. */
export const FREE_LIMITS = {
  signalShare: 0.3,             // share of each market's open signals shown, strongest first
  signalDelayMs: 60 * 60_000,   // ...and only once they're an hour old
  tickers: 10,                  // rows in All tickers
  events: 10,                   // rows in Live position changes
  eventDelayMs: 5 * 60_000,     // ...5 minutes behind
  setups: 2,                    // Alerts: newest open entries shown in full; the rest are Premium
  watchShare: 0.2,              // Alerts: share of Watching Pro Trade rows shown (newest, at least 1); the rest are Premium
  watchlist: 3,
  stockTickers: 12,             // stocks table: the busiest per group (US Tech, Indices…)                 // Alerts watchlist tickers
};

/** firstMonth: the monthly plan's first charge, as a welcome discount. */
export const PRICES = { monthly: 19.99, yearly: 200, firstMonth: 9 };

// ---------------------------------------------------------------- admin "View as"

/** Admins can see the site as another tier to test it. Kept in a cookie; ignored for everyone else. */
export const VIEW_AS_COOKIE = "view_as";
export const VIEW_AS_TIERS = ["premium", "trial", "free"] as const;
export type ViewAs = (typeof VIEW_AS_TIERS)[number];

export async function viewAsOf(u: User | null): Promise<ViewAs | null> {
  if (!isAdmin(u)) return null;
  const v = (await cookies()).get(VIEW_AS_COOKIE)?.value;
  return (VIEW_AS_TIERS as readonly string[]).includes(v ?? "") ? (v as ViewAs) : null;
}

/** The tier the site treats this visitor as: their real one, or the one an admin chose to view as. */
export async function effectiveTier(u: User | null): Promise<Tier> {
  return (await viewAsOf(u)) ?? tierOf(u);
}

export async function viewer() {
  const user = await currentUser();
  const tier = await effectiveTier(user);
  return { user, tier, full: hasFullAccess(tier) };
}

/** Sent with gated API responses so the page can say what's hidden. */
export type Gate = { tier: Tier; full: boolean; locked: Record<string, number>; admin?: boolean };
