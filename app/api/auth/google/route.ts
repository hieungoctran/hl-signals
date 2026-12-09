import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { authUrl, googleConfigured, OAUTH_COOKIE } from "@/lib/google";

export async function GET(req: Request) {
  if (!googleConfigured()) redirect("/login?error=google_not_configured");
  const { url, cookie } = authUrl(req);
  (await cookies()).set(OAUTH_COOKIE, cookie, {
    httpOnly: true, sameSite: "lax", path: "/api/auth/google", maxAge: 600, secure: process.env.NODE_ENV === "production",
  });
  redirect(url);
}
