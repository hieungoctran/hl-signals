// "Sign in with Google" using the plain OAuth 2.0 authorization-code flow with PKCE.
// Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (Google Cloud console → APIs & Services →
// Credentials → OAuth client ID, type "Web application"), set in .env.local.
import { createHash, randomBytes } from "node:crypto";

export const googleConfigured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
export const OAUTH_COOKIE = "hl_google_oauth";

/** Must match an "Authorized redirect URI" on the Google client exactly. */
export function redirectUri(req: Request): string {
  if (process.env.GOOGLE_REDIRECT_URI) return process.env.GOOGLE_REDIRECT_URI;
  // Behind a host's proxy (Railway) the request URL is internal; the forwarded headers say what the browser used.
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0] ?? new URL(req.url).protocol.replace(":", "");
  return host ? `${proto}://${host}/api/auth/google/callback` : `${new URL(req.url).origin}/api/auth/google/callback`;
}

export function authUrl(req: Request) {
  const state = randomBytes(16).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri(req), response_type: "code",
    scope: "openid email profile", state, code_challenge: challenge, code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return { url: url.toString(), cookie: `${state}.${verifier}` };
}

type IdClaims = { iss: string; aud: string; sub: string; email?: string; email_verified?: boolean; name?: string; exp: number };

/** Swap the code for tokens. The id_token comes straight from Google over TLS, so its claims can be read directly. */
export async function exchange(req: Request, code: string, verifier: string): Promise<IdClaims> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, code_verifier: verifier, client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!, redirect_uri: redirectUri(req), grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json()) as { id_token?: string; error?: string };
  if (!res.ok || !json.id_token) throw new Error(json.error ?? `token HTTP ${res.status}`);
  const claims = JSON.parse(Buffer.from(json.id_token.split(".")[1], "base64url").toString()) as IdClaims;
  if (!["accounts.google.com", "https://accounts.google.com"].includes(claims.iss)) throw new Error("bad issuer");
  if (claims.aud !== process.env.GOOGLE_CLIENT_ID) throw new Error("bad audience");
  if (claims.exp * 1000 < Date.now()) throw new Error("expired");
  return claims;
}
