import { applyWhopPayment, revokeWhopPayment } from "@/lib/auth";
import { periodOfPlan, verifyWebhook } from "@/lib/whop";

type Money = { amount?: string } | string | number | null | undefined;
type Payment = {
  id?: string; status?: string; account_id?: string; company_id?: string; currency?: string;
  membership_id?: string | null; variant_id?: string | null; plan_id?: string | null; plan?: { id?: string } | null;
  line_items?: { variant_id?: string }[]; metadata?: Record<string, unknown> | null; amount_charged?: Money; total?: Money;
};
const money = (m: Money) => (m === null || m === undefined ? null : typeof m === "object" ? m.amount ?? null : String(m));

/**
 * Whop webhooks. payment.succeeded grants or renews Premium; refunds and disputes end it. A cancelled subscription
 * needs nothing here: no renewal comes, so Premium runs out at the end of the period already paid for.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyWebhook(raw, req.headers)) return Response.json({ error: "bad signature" }, { status: 401 });
  const ev = JSON.parse(raw) as { type?: string; account_id?: string; company_id?: string; data?: Record<string, unknown> };
  const account = process.env.WHOP_ACCOUNT_ID?.trim();
  if (account && (ev.account_id ?? ev.company_id) && (ev.account_id ?? ev.company_id) !== account) {
    return Response.json({ ok: true, ignored: "other account" });
  }
  const data = (ev.data ?? {}) as Payment & { payment_id?: string; payment?: { id?: string } };

  if (ev.type === "payment.succeeded") {
    if (data.status && data.status !== "paid") return Response.json({ ok: true, ignored: `status ${data.status}` });
    const plan = data.variant_id ?? data.plan_id ?? data.plan?.id ?? data.line_items?.[0]?.variant_id;
    const period = periodOfPlan(plan);
    if (!data.id || !period) return Response.json({ ok: true, ignored: "not a Premium plan" });
    const userId = Number(data.metadata?.user_id) || null;
    const res = applyWhopPayment({
      paymentId: data.id, userId, membershipId: data.membership_id ?? null, period,
      amount: money(data.amount_charged ?? data.total), currency: data.currency ?? null,
    });
    console.log(`[billing] ${data.id} ${period} user=${userId ?? "?"} → ${res}`);
    // Unknown user: answer 500 so Whop retries, and the log shows it.
    return Response.json({ ok: res !== "unknown_user", result: res }, { status: res === "unknown_user" ? 500 : 200 });
  }

  if (ev.type === "refund.created" || ev.type === "dispute.created") {
    const paymentId = data.payment_id ?? data.payment?.id;
    const user = paymentId ? revokeWhopPayment(paymentId, ev.type === "refund.created" ? "refunded" : "disputed") : null;
    console.log(`[billing] ${ev.type} ${paymentId ?? "?"} → ${user ? `Premium ended for user ${user}` : "no match"}`);
    return Response.json({ ok: true });
  }

  return Response.json({ ok: true, ignored: ev.type });
}
