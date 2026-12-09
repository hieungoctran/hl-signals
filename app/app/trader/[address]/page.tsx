import { notFound } from "next/navigation";
import { connection } from "next/server";
import { currentUser, isAdmin } from "@/lib/auth";
import { TraderView } from "./trader-view";

/** Top traders are for admins only: regular users get the signals, not the wallet list. */
export default async function Page() {
  await connection();
  if (!isAdmin(await currentUser())) notFound();
  return <TraderView />;
}
