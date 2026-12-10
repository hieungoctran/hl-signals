import { notFound } from "next/navigation";
import { connection } from "next/server";
import { currentUser, isAdmin } from "@/lib/auth";
import { AdminUsers } from "./admin-users";

export default async function AdminPage() {
  await connection();
  if (!isAdmin(await currentUser())) notFound();
  return <AdminUsers />;
}
