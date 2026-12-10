import { liquidTradeUrl } from "@/components/brand";
import { ticker } from "@/lib/markets";

/**
 * "Trade ↗" that opens the market on Liquid (with our referral). Hidden until the row is hovered
 * (the row needs the `group` class); always shown on touch screens, which can't hover.
 */
export function RowTradeButton({ coin }: { coin: string }) {
  return (
    <a href={liquidTradeUrl(coin)} target="_blank" rel="noopener noreferrer" title={`Trade ${ticker(coin)} on Liquid`}
      className="ml-auto inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-ink px-2.5 py-1 text-[11px] font-semibold text-ink-fg opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
      Trade
      <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M7 17 17 7M8 7h9v9" /></svg>
    </a>
  );
}
