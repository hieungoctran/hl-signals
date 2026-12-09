import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { currentUser } from "@/lib/auth";

/** The app is for signed-in users only; everyone else goes to sign-in. */
export async function AuthGate({ children }: { children: ReactNode }) {
  if (!(await currentUser())) redirect("/login");
  return children;
}
