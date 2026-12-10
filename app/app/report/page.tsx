import { notFound } from "next/navigation";
import { connection } from "next/server";
import { currentUser, isAdmin } from "@/lib/auth";
import { getDailyReport } from "@/lib/queries";
import { ReportView } from "./report-view";

/** Daily review of the Alerts trades: admins only. */
export default async function Page({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  await connection();
  if (!isAdmin(await currentUser())) notFound();
  const { day } = await searchParams;
  return <ReportView {...getDailyReport(day)} />;
}
