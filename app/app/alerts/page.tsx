import { connection } from "next/server";
import { viewer } from "@/lib/entitlements";
import { AlertsView } from "./alerts-view";
import { AlertsLocked } from "./alerts-locked";

/** Defended-dip alerts: Premium and trial accounts; Free sees what they'd get. */
export default async function AlertsPage() {
  await connection();
  const { full } = await viewer();
  return full ? <AlertsView /> : <AlertsLocked />;
}
