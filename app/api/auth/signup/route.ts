import { clientIp, createUser, sameOrigin, startSession, throttle, validateSignup, type SignupInput } from "@/lib/auth";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Bad origin" }, { status: 403 });
  const wait = throttle(`signup:${clientIp(req)}`);
  if (wait) return Response.json({ error: `Too many attempts. Try again in ${Math.ceil(wait / 60)} min.` }, { status: 429 });
  const b = (await req.json().catch(() => ({}))) as Partial<SignupInput>;
  const input: SignupInput = {
    username: String(b.username ?? "").trim(), email: String(b.email ?? "").trim(),
    password: String(b.password ?? ""), confirm: String(b.confirm ?? ""), terms: b.terms === true,
  };
  const errors = validateSignup(input);
  if (Object.keys(errors).length) return Response.json({ errors }, { status: 400 });
  const r = await createUser(input);
  if (r.errors) return Response.json({ errors: r.errors }, { status: 409 });
  await startSession(r.user!.id, "signup");
  return Response.json({ user: { username: r.user!.username } });
}
