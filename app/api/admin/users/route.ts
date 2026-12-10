import { connection } from "next/server";
import { capTrials, currentUser, grantPremium, isAdmin, listUsers, sameOrigin } from "@/lib/auth";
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
  if (!sameOrigin(req) || !isAdmin(await currentUser())) return notFound();
  const body = (await req.json().catch(() => ({}))) as { username?: string; days?: number; action?: string };
  if (body.action === "cap_trials") return Response.json({ ok: true, changed: capTrials() });
  const { username, days } = body;
  if (typeof username !== "string" || typeof days !== "number" || !Number.isFinite(days) || days > 3660) {
    return Response.json({ error: "username and days required" }, { status: 400 });
  }
  const u = grantPremium(username, Math.round(days));
  return u ? Response.json({ ok: true, premium_until: u.premium_until }) : Response.json({ error: "no such user" }, { status: 404 });
}
