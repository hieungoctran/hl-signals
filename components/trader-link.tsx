"use client";
import Link from "next/link";
import { useMe } from "@/components/account";

/** A trader's name links to their page for admins only; everyone else just sees the name. */
export function TraderLink({ address, className = "", children }: { address: string; className?: string; children: React.ReactNode }) {
  const { me } = useMe();
  if (!me?.isAdmin) return <span className={className.replace(/hover:\S+/g, "").trim()}>{children}</span>;
  return <Link href={`/app/trader/${address}`} className={className}>{children}</Link>;
}
