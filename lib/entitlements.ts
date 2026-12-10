// Who sees what. One place decides the tier; every API trims its data with it, so a locked feature
// stays locked even when someone calls the API directly.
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
  signals: 9,                   // strongest open signals shown (also written on the Signals page)
  signalDelayMs: 60 * 60_000,   // ...and only once they're an hour old
  tickers: 10,                  // rows in All tickers
  events: 10,                   // rows in Live position changes
  eventDelayMs: 10 * 60_000,    // ...10 minutes behind
};

export const PRICES = { monthly: 19.99, yearly: 200 };

export async function viewer() {
  const user = await currentUser();
  const tier = tierOf(user);
  return { user, tier, full: hasFullAccess(tier) };
}

/** Sent with gated API responses so the page can say what's hidden. */
export type Gate = { tier: Tier; full: boolean; locked: Record<string, number> };
