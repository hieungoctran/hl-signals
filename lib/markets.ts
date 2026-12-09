// Grouping of stock-dex (xyz) tickers. Coins there are named "xyz:NVDA".

export type StockGroup = "tech" | "stocks" | "index" | "commodity";

const TECH = new Set([
  "NVDA", "AAPL", "MSFT", "GOOGL", "GOOG", "META", "AMZN", "TSLA", "AMD", "INTC", "MU", "AVGO", "ORCL",
  "NFLX", "PLTR", "TSM", "ARM", "ASML", "QCOM", "AMAT", "LRCX", "MRVL", "DELL", "IBM", "NOW", "WDC",
  "SNDK", "SMCI", "NET", "CRWD", "PANW", "SNOW", "RDDT", "ZM", "EBAY", "CRWV", "NBIS", "LITE", "AAOI",
  "GLW", "RBLX", "TTWO", "UMC", "HOOD", "COIN",
]);
const INDEX = new Set([
  "XYZ100", "SP500", "SMH", "SOXL", "SOXS", "TQQQ", "MAGS", "XLE", "XBI", "TLT", "EWY", "EWJ", "EWZ",
  "EWT", "KR200", "JP225", "NIFTY", "URNM", "KORU", "MUU", "SNXX",
]);
const COMMODITY = new Set([
  "GOLD", "SILVER", "CL", "BRENTOIL", "NATGAS", "COPPER", "PLATINUM", "PALLADIUM", "HO", "JPY", "EUR", "GBP",
]);

export const STOCK_GROUPS: { id: StockGroup | "all"; label: string }[] = [
  { id: "tech", label: "US Tech" },
  { id: "all", label: "All" },
  { id: "stocks", label: "Other stocks" },
  { id: "index", label: "Indices & ETFs" },
  { id: "commodity", label: "Commodities & FX" },
];

export function isStock(coin: string): boolean {
  return coin.startsWith("xyz:");
}

/** "xyz:NVDA" -> "NVDA" */
export function ticker(coin: string): string {
  const i = coin.indexOf(":");
  return i === -1 ? coin : coin.slice(i + 1);
}

export function stockGroup(coin: string): StockGroup {
  const t = ticker(coin);
  if (TECH.has(t)) return "tech";
  if (INDEX.has(t)) return "index";
  if (COMMODITY.has(t)) return "commodity";
  return "stocks";
}
