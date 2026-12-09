import { redirect } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { currentUser } from "@/lib/auth";

/** The app is for signed-in users only; everyone else goes to sign-in. */
export async function AuthGate({ children }: { children: ReactNode }) {
  await connection(); // per-request: reads the session cookie and the clock
  if (!(await currentUser())) redirect("/login");
  return children;
}
