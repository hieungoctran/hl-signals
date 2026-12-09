import { notFound } from "next/navigation";
import { connection } from "next/server";
import { currentUser, isAdmin } from "@/lib/auth";
import { AlertsView } from "./alerts-view";

/** Defended-dip alerts, scored live in the background. Admins only until the numbers prove out. */
export default async function AlertsPage() {
  await connection();
  if (!isAdmin(await currentUser())) notFound();
  return <AlertsView />;
}
