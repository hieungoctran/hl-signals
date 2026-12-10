import { clientIp, sameOrigin, startSession, throttle, verifyLogin } from "@/lib/auth";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Bad origin" }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { login?: string; password?: string };
  const login = String(b.login ?? "").trim();
  const wait = throttle(`login:${clientIp(req)}`) || throttle(`login:${login.toLowerCase()}`);
  if (wait) return Response.json({ error: `Too many attempts. Try again in ${Math.ceil(wait / 60)} min.` }, { status: 429 });
  const user = login && b.password ? await verifyLogin(login, String(b.password)) : null;
  if (!user) return Response.json({ error: "Wrong username/email or password" }, { status: 401 });
  await startSession(user.id, "password");
  return Response.json({ user: { username: user.username } });
}
