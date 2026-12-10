import Link from "next/link";
import { Logo, TELEGRAM_URL, TelegramContact } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { FREE_LIMITS, PRICES } from "@/lib/entitlements";
import { whopReady } from "@/lib/whop";
import { PricingCards } from "./pricing-cards";

export const metadata = { title: "Pricing — OtterSpeed" };

export type Row = { label: string; free: string; premium: string };
const ROWS: Row[] = [
  { label: "Active signals", free: `Strongest ${Math.round(FREE_LIMITS.signalShare * 100)}%, 1 hour late`, premium: "All, real-time" },
  { label: "Signal track record", free: "Full", premium: "Full" },
  { label: "All tickers table", free: `Top ${FREE_LIMITS.tickers} coins · top ${FREE_LIMITS.stockTickers} stocks per group`, premium: "Every coin & stock" },
  { label: "Live position changes", free: `${FREE_LIMITS.eventDelayMs / 60_000} min delayed`, premium: "Real-time" },
  { label: "Top traders in each coin", free: "—", premium: "Size, entry, P&L, liquidation" },
  { label: "Crowd's average entry", free: "—", premium: "✓" },
  { label: "Consensus history", free: "24 hours", premium: "7 days" },
  { label: "Alerts: entry, stop, target (beta)", free: `${FREE_LIMITS.setups} newest`, premium: "All, real-time" },
  { label: "Alert notifications & sound", free: "—", premium: "✓" },
  { label: "Risk Management advice", free: "—", premium: "✓" },
  { label: "Alerts watchlist", free: `${FREE_LIMITS.watchlist} tickers`, premium: "Unlimited" },
];

export default function PricingPage() {
  const yearlySaving = Math.round((1 - PRICES.yearly / (PRICES.monthly * 12)) * 100);
  return (
    <div className="flex min-h-full flex-1 flex-col bg-surface-2">
      <header className="border-b border-line bg-surface/85">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-4 px-5">
          <Logo href="/" />
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            <Link href="/app/signals" className="btn btn-ghost btn-sm">Open dashboard</Link>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 space-y-10 px-5 py-12">
        <div className="space-y-2 text-center">
          <h1 className="text-4xl font-extrabold tracking-tight">Follow the best traders, in real time</h1>
          <p className="text-muted">Start on Free. Upgrade when you want everything in real time.</p>
        </div>

        <PricingCards canPay={whopReady()} monthly={PRICES.monthly} firstMonth={PRICES.firstMonth} yearly={PRICES.yearly} saving={yearlySaving} rows={ROWS} telegram={TELEGRAM_URL} />

        <section className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-semibold">Feature</th>
                <th className="px-5 py-3 font-semibold">Free</th>
                <th className="px-5 py-3 font-semibold text-brand">Premium</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map((r) => (
                <tr key={r.label} className="border-t border-line">
                  <td className="px-5 py-3 font-medium">{r.label}</td>
                  <td className="px-5 py-3 text-muted">{r.free}</td>
                  <td className="px-5 py-3 font-semibold">{r.premium}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <p className="text-center text-xs text-muted">
          Prices in USD. Cancel any time; Premium stays on until the end of the period you paid for.
          Not financial advice — top traders are wrong too.
        </p>
      </main>
      <footer className="mx-auto w-full max-w-5xl px-5 py-6"><TelegramContact compact /></footer>
    </div>
  );
}
