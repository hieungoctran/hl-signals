import { cookies } from "next/headers";
import { currentUser, isAdmin, sameOrigin } from "@/lib/auth";
import { VIEW_AS_COOKIE, VIEW_AS_TIERS } from "@/lib/entitlements";

/** POST { as: "premium" | "trial" | "free" | "admin" }: admins only. "admin" goes back to the real view. */
export async function POST(req: Request) {
  if (!sameOrigin(req) || !isAdmin(await currentUser())) return Response.json({ error: "not found" }, { status: 404 });
  const { as } = (await req.json().catch(() => ({}))) as { as?: string };
  const jar = await cookies();
  if (as === "admin") {
    jar.delete(VIEW_AS_COOKIE);
  } else if ((VIEW_AS_TIERS as readonly string[]).includes(as ?? "")) {
    jar.set(VIEW_AS_COOKIE, as!, { path: "/", httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 7 * 86_400 });
  } else {
    return Response.json({ error: "bad tier" }, { status: 400 });
  }
  return Response.json({ ok: true, as });
}
