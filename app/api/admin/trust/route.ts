import { connection } from "next/server";
import { currentUser, isAdmin, listTrust, sameOrigin, setTrust } from "@/lib/auth";

const notFound = () => Response.json({ error: "not found" }, { status: 404 });

/** Admin trust wallets: the worker enters every new position they open. Admins only. */
export async function GET() {
  await connection();
  if (!isAdmin(await currentUser())) return notFound();
  return Response.json({ wallets: listTrust() });
}

/** { address, on: boolean, note? }: mark or unmark a wallet. */
export async function POST(req: Request) {
  await connection();
  const me = await currentUser();
  if (!sameOrigin(req) || !isAdmin(me)) return notFound();
  const body = (await req.json().catch(() => ({}))) as { address?: string; on?: boolean; note?: string | null };
  if (typeof body.address !== "string" || typeof body.on !== "boolean") return Response.json({ error: "address and on required" }, { status: 400 });
  if (!setTrust(body.address, body.on, me!.username, body.note ?? null)) return Response.json({ error: "not a wallet address (0x + 40 hex)" }, { status: 400 });
  return Response.json({ ok: true, wallets: listTrust() });
}
