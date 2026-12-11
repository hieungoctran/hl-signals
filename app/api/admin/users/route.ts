import { connection } from "next/server";
import { capTrials, currentUser, getUserByUsername, grantPremium, isAdmin, listUsers, sameOrigin, setTier } from "@/lib/auth";
import { tierOf } from "@/lib/entitlements";

const notFound = () => Response.json({ error: "not found" }, { status: 404 });

export async function GET() {
  await connection();
  if (!isAdmin(await currentUser())) return notFound();
  const now = Date.now();
  return Response.json({ users: listUsers().map((u) => ({ ...u, tier: tierOf(u, now), admin: isAdmin(u) })) });
}

/** { username, days }: add days of Premium; days <= 0 revokes. { action: "cap_trials" }: older trials down to the current length. */
export async function POST(req: Request) {
  await connection();
  const me = await currentUser();
  if (!sameOrigin(req) || !isAdmin(me)) return notFound();
  const body = (await req.json().catch(() => ({}))) as { username?: string; days?: number | null; action?: string; tier?: string };
  if (body.action === "cap_trials") return Response.json({ ok: true, changed: capTrials() });
  // { action: "set_tier", username, tier: premium | trial | free, days (null = Premium with no end) }
  if (body.action === "set_tier") {
    const { username, tier, days } = body;
    if (typeof username !== "string" || (tier !== "premium" && tier !== "trial" && tier !== "free")) return Response.json({ error: "username and tier required" }, { status: 400 });
    const n = days === null || days === undefined ? null : Number(days);
    if (n !== null && (!Number.isFinite(n) || n < 1 || n > 36500)) return Response.json({ error: "days must be 1–36500" }, { status: 400 });
    if (tier === "trial" && n === null) return Response.json({ error: "trial needs days" }, { status: 400 });
    const target = getUserByUsername(username);
    if (!target) return Response.json({ error: "no such user" }, { status: 404 });
    if (isAdmin(target)) return Response.json({ error: "admin accounts are always Premium (ADMIN_USERS)" }, { status: 400 });
    const u = setTier(username, tier, n === null ? null : Math.round(n), me!.username, tierOf(target));
    return u ? Response.json({ ok: true, tier: tierOf(u), premium_until: u.premium_until, trial_ends_at: u.trial_ends_at }) : Response.json({ error: "no such user" }, { status: 404 });
  }
  const { username, days } = body;
  if (typeof username !== "string" || typeof days !== "number" || !Number.isFinite(days) || days > 3660) {
    return Response.json({ error: "username and days required" }, { status: 400 });
  }
  const u = grantPremium(username, Math.round(days));
  return u ? Response.json({ ok: true, premium_until: u.premium_until }) : Response.json({ error: "no such user" }, { status: 404 });
}
