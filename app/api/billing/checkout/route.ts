import { billingOf, currentUser, hasPaid, sameOrigin, type BillingPeriod } from "@/lib/auth";
import { createCheckout, planFor, whopReady } from "@/lib/whop";

/** POST { period: "month" | "year" } → { url } of a Whop checkout for the signed-in account. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "bad origin" }, { status: 403 });
  const u = await currentUser();
  if (!u) return Response.json({ error: "sign in first" }, { status: 401 });
  if (!whopReady()) return Response.json({ error: "Card payments aren't open yet" }, { status: 503 });
  const { period } = (await req.json().catch(() => ({}))) as { period?: string };
  if (period !== "month" && period !== "year") return Response.json({ error: "bad period" }, { status: 400 });
  // Don't sell a second subscription on top of a running one; it renews on its own.
  const b = billingOf(u.id);
  if (b.status === "active" && (u.premium_until ?? 0) > Date.now()) {
    return Response.json({ error: "You already have an active subscription" }, { status: 409 });
  }
  const origin = req.headers.get("origin") ?? `${req.headers.get("x-forwarded-proto") ?? "https"}://${req.headers.get("host")}`;
  try {
    const url = await createCheckout({
      planId: planFor(period as BillingPeriod, !hasPaid(u.id)), userId: u.id, username: u.username,
      redirectUrl: `${origin}/app/signals?upgraded=1`,
    });
    return Response.json({ url });
  } catch (e) {
    console.error("[billing]", (e as Error).message);
    return Response.json({ error: "Couldn't open the checkout. Try again in a minute." }, { status: 502 });
  }
}
