import { notFound } from "next/navigation";
import { connection } from "next/server";
import { currentUser, isAdmin, listTrust } from "@/lib/auth";
import { getBasketStudy, getDailyReport, getEntryReviews, getTrustReview } from "@/lib/queries";
import { ReportView } from "./report-view";

/** Daily review of the Alerts trades: admins only. */
export default async function Page({ searchParams }: { searchParams: Promise<{ day?: string; rv?: string; rp?: string }> }) {
  await connection();
  if (!isAdmin(await currentUser())) notFound();
  const { day, rv, rp } = await searchParams;
  const poorOnly = rv === "poor";
  return <ReportView {...getDailyReport(day)} reviews={getEntryReviews(poorOnly, Number(rp) || 1)} poorOnly={poorOnly} basket={getBasketStudy()}
    trust={getTrustReview(listTrust().map((t) => ({ address: t.address.toLowerCase(), note: t.note })), day)}
    listOpen={rv !== undefined || rp !== undefined} />;
}
