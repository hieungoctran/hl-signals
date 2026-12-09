import Link from "next/link";

/** Brand mark: the OtterSpeed otter + wordmark, coloured like the full logo (brown name, gold accent). */
export function Logo({ href = "/", size = "md" }: { href?: string; size?: "md" | "lg" }) {
  const px = size === "lg" ? 48 : 36;
  return (
    <Link href={href} className="flex items-center gap-2" aria-label="OtterSpeed home">
      {/* eslint-disable-next-line @next/next/no-img-element -- small static brand image */}
      <img src="/brand/otter-icon.png" alt="" width={px} height={px} style={{ width: px, height: px }} className="-my-1" />
      <span className={`font-extrabold tracking-tight text-[#4a2616] ${size === "lg" ? "text-2xl" : "text-[19px]"}`}>
        Otter<span className="text-[#d89a0b]">Speed</span>
      </span>
    </Link>
  );
}
