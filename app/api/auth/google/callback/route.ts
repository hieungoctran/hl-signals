import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { startSession, userFromGoogle } from "@/lib/auth";
import { exchange, googleConfigured, OAUTH_COOKIE } from "@/lib/google";

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const store = await cookies();
  const saved = store.get(OAUTH_COOKIE)?.value ?? "";
  store.delete(OAUTH_COOKIE);
  const [state, verifier] = saved.split(".");
  let target = "/login?error=google_failed";
  if (!googleConfigured()) target = "/login?error=google_not_configured";
  else if (params.get("error")) target = "/login?error=google_cancelled";
  else if (state && verifier && params.get("state") === state && params.get("code")) {
    try {
      const c = await exchange(req, params.get("code")!, verifier);
      if (!c.email || c.email_verified !== true) target = "/login?error=google_unverified";
      else {
        const user = userFromGoogle({ sub: c.sub, email: c.email, name: c.name });
        // A brand-new account was just made from this Google identity: count it as a sign-up.
        await startSession(user.id, Date.now() - user.created_at < 60_000 ? "google_signup" : "google");
        target = "/app/signals";
      }
    } catch (e) {
      console.error("google sign-in failed:", (e as Error).message);
    }
  }
  redirect(target);
}
