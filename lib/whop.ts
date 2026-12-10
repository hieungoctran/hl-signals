import { createHmac, timingSafeEqual } from "node:crypto";
import type { BillingPeriod } from "@/lib/auth";

/**
 * Whop: card, wallet and crypto checkout for Premium. Set in the environment (Railway):
 *   WHOP_API_KEY          API key with checkout_configuration:create
 *   WHOP_WEBHOOK_SECRET   ws_… secret of the webhook pointing at /api/billing/whop
 *   WHOP_PLAN_INTRO       plan_… $9 first month, then $19.99 every 30 days (hidden plan)
 *   WHOP_PLAN_MONTHLY     plan_… $19.99 every 30 days
 *   WHOP_PLAN_YEARLY      plan_… $200 every 365 days
 *   WHOP_ACCOUNT_ID       biz_… optional: only accept webhooks from this business
 *   WHOP_MANAGE_URL       optional: where a buyer manages or cancels their subscription
 */
const API = "https://api.whop.com/api/v1";
const env = (k: string) => process.env[k]?.trim() || "";

export const whopReady = () => !!(env("WHOP_API_KEY") && env("WHOP_WEBHOOK_SECRET") && env("WHOP_PLAN_MONTHLY") && env("WHOP_PLAN_YEARLY"));
export const manageUrl = () => env("WHOP_MANAGE_URL") || "https://whop.com/@me/settings/memberships/";

/** Which plan to sell: the $9 first month only to accounts that have never paid. */
export function planFor(period: BillingPeriod, firstTime: boolean): string {
  if (period === "year") return env("WHOP_PLAN_YEARLY");
  return (firstTime && env("WHOP_PLAN_INTRO")) || env("WHOP_PLAN_MONTHLY");
}

/** A plan of ours → how long it pays for; null for anything else sold on the same Whop account. */
export function periodOfPlan(planId: string | null | undefined): BillingPeriod | null {
  if (!planId) return null;
  if (planId === env("WHOP_PLAN_YEARLY")) return "year";
  if (planId === env("WHOP_PLAN_MONTHLY") || planId === env("WHOP_PLAN_INTRO")) return "month";
  return null;
}

/** A one-off checkout link for this account; the user id rides along in metadata to the payment webhook. */
export async function createCheckout(o: { planId: string; userId: number; username: string; redirectUrl: string }): Promise<string> {
  const body: Record<string, unknown> = {
    variant_id: o.planId,
    metadata: { user_id: String(o.userId), username: o.username },
    redirect_url: o.redirectUrl,
  };
  if (env("WHOP_ACCOUNT_ID")) body.account_id = env("WHOP_ACCOUNT_ID");
  const r = await fetch(`${API}/checkout_configurations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env("WHOP_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const j = (await r.json().catch(() => ({}))) as { purchase_url?: string | null; message?: string };
  if (!r.ok || !j.purchase_url) throw new Error(`whop checkout ${r.status}: ${j.message ?? "no purchase_url"}`);
  return j.purchase_url;
}

/**
 * Standard Webhooks signature: base64 HMAC-SHA256 of "id.timestamp.body", sent as "v1,<sig>" (several may be
 * space-separated). Whop says to use the ws_ secret as it is; the base64 part after the prefix is tried too,
 * which is how the Standard Webhooks libraries read whsec_ secrets. Both need the secret.
 */
export function verifyWebhook(raw: string, h: Headers, now = Date.now()): boolean {
  const secret = env("WHOP_WEBHOOK_SECRET");
  const id = h.get("webhook-id"), ts = h.get("webhook-timestamp"), sigs = h.get("webhook-signature");
  if (!secret || !id || !ts || !sigs) return false;
  if (!/^\d+$/.test(ts) || Math.abs(now / 1000 - Number(ts)) > 300) return false;
  const keys = [Buffer.from(secret, "utf8")];
  const tail = secret.slice(secret.indexOf("_") + 1);
  if (secret.includes("_") && /^[A-Za-z0-9+/]+=*$/.test(tail)) keys.push(Buffer.from(tail, "base64"));
  const expected = keys.map((k) => createHmac("sha256", k).update(`${id}.${ts}.${raw}`).digest());
  return sigs.split(" ").some((part) => {
    const [v, sig] = part.split(",");
    if (v !== "v1" || !sig) return false;
    const got = Buffer.from(sig, "base64");
    return expected.some((e) => e.length === got.length && timingSafeEqual(e, got));
  });
}
