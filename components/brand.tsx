import Link from "next/link";

export const TELEGRAM_URL = "https://t.me/HIEUTN97";

/** Liquid (a Hyperliquid trading app) referral code: trades from our "Trade" buttons earn a fee share. */
export const LIQUID_REF = "50TAD212";
/** Same market names as Hyperliquid ("BTC", "xyz:NVDA"); the extra params match Liquid's own invite redirect. */
export const liquidTradeUrl = (coin: string) =>
  `https://app.liquid.trade/trade/${coin}?ref=${LIQUID_REF}&c=referral&pid=user_referral&af_sub1=${LIQUID_REF}&deep_link_value=referral&deep_link_sub1=${LIQUID_REF}`;

/** "Contact me" link to the founder's Telegram. */
export function TelegramContact({ compact = false }: { compact?: boolean }) {
  return (
    <a
      href={TELEGRAM_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center gap-2 rounded-full font-semibold text-ink transition hover:text-[#229ED9] ${
        compact ? "" : "border border-line bg-surface px-3.5 py-1.5 hover:border-[#229ED9]"
      }`}
      aria-label="Contact me on Telegram (@HIEUTN97)"
    >
      <svg viewBox="0 0 24 24" width={compact ? 16 : 18} height={compact ? 16 : 18} aria-hidden="true">
        <circle cx="12" cy="12" r="12" fill="#229ED9" />
        <path fill="#fff" d="M5.4 11.8 16.9 7.3c.5-.2 1 .1.8.9l-1.9 9c-.1.6-.5.8-1 .5l-2.9-2.1-1.4 1.4c-.2.2-.3.3-.6.3l.2-2.9 5.3-4.8c.2-.2 0-.3-.3-.1l-6.6 4.1-2.8-.9c-.6-.2-.6-.6.1-.9Z" />
      </svg>
      <span>Contact me <span className="font-normal text-muted">@HIEUTN97</span></span>
    </a>
  );
}

/** Brand mark: the OtterSpeed otter + wordmark, brown "Otter", brand-green "Speed". */
export function Logo({ href = "/", size = "md" }: { href?: string; size?: "md" | "lg" }) {
  const px = size === "lg" ? 48 : 36;
  return (
    <Link href={href} className="flex items-center gap-2" aria-label="OtterSpeed home">
      {/* eslint-disable-next-line @next/next/no-img-element -- small static brand image */}
      <img src="/brand/otter-icon.png" alt="" width={px} height={px} style={{ width: px, height: px }} className="-my-1" />
      <span className={`font-extrabold tracking-tight text-logo-brown ${size === "lg" ? "text-2xl" : "text-[19px]"}`}>
        Otter<span className="text-brand">Speed</span>
      </span>
    </Link>
  );
}
