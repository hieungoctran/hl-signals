import colors from "@/lib/coin-colors.json";
import { ticker } from "@/lib/markets";

type Meta = { logo: boolean; color: string | null };
const META = colors as Record<string, Meta>;

/** Text colour taken from the coin's logo (darkened to stay readable on white). */
export const coinColor = (coin: string) => META[coin]?.color ?? undefined;

const SIZES = { xs: 16, sm: 18, md: 22, lg: 30, xl: 40 } as const;
type Size = keyof typeof SIZES;

export function CoinLogo({ coin, size = "sm" }: { coin: string; size?: Size }) {
  const px = SIZES[size];
  const meta = META[coin];
  if (meta?.logo) {
    // eslint-disable-next-line @next/next/no-img-element -- tiny local SVGs, next/image adds nothing here
    return <img src={`/coins/${coin.replace(":", "_")}.svg`} alt="" width={px} height={px}
      className="shrink-0 rounded-full" style={{ width: px, height: px }} loading="lazy" />;
  }
  // No logo: first letter on a soft disc.
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-full bg-surface-2 font-bold text-muted"
      style={{ width: px, height: px, fontSize: px * 0.5 }}>
      {ticker(coin).slice(0, 1)}
    </span>
  );
}

/** Logo + ticker in the logo's colour. */
export function CoinName({ coin, size = "sm", className = "" }: { coin: string; size?: Size; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 align-middle ${size === "lg" || size === "xl" ? "gap-2.5" : ""} ${className}`}>
      <CoinLogo coin={coin} size={size} />
      <span className="coin-ink" style={{ "--coin": coinColor(coin) } as React.CSSProperties}>{ticker(coin)}</span>
    </span>
  );
}
