export function usd(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(digits)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(digits)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(digits)}K`;
  return `${sign}$${a.toFixed(0)}`;
}

export function signedUsd(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return (n > 0 ? "+" : "") + usd(n);
}

export function price(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  const digits = a >= 1000 ? 1 : a >= 1 ? 3 : a >= 0.01 ? 5 : 7;
  return n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

export function pct(n: number | null | undefined, digits = 1, signed = true): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const v = n * 100;
  return `${signed && v > 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

export function ago(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return "—";
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function shortAddr(a: string): string {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

export function traderName(t: { address: string; display_name: string | null; rank: number | null }): string {
  return t.display_name || shortAddr(t.address);
}

/** Consensus label from the score-weighted bias and how many traders are in the coin. */
export function lean(bias: number, traders: number): { label: string; side: "long" | "short" | "none" } {
  if (traders < 3) return { label: "Too few traders", side: "none" };
  const a = Math.abs(bias);
  const side = bias > 0 ? "long" : "short";
  if (a >= 0.6) return { label: `Strong ${side}`, side };
  if (a >= 0.3) return { label: `Leaning ${side}`, side };
  return { label: "Mixed", side: "none" };
}
