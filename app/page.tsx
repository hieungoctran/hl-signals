import { AppLink, LandingAccount } from "@/components/account";
import { Suspense } from "react";
import { Logo, TelegramContact } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { HeroVisual, LiveBadge, LiveSignals } from "@/components/landing-live";

const FAQ: [string, string][] = [
  ["Is this financial advice?",
    "No. OtterSpeed shows what other traders are doing on Hyperliquid, nothing more. Top traders lose too, and following a crowd can go wrong. Size your own risk."],
  ["Where does the data come from?",
    "Straight from Hyperliquid's public API: the leaderboard, each wallet's open positions, and the live trade stream. Every position is on-chain and can be checked on the Hyperliquid explorer."],
  ["How are the top traders picked?",
    "We start from all ~47,000 leaderboard wallets and keep those that are profitable this month and all-time, hold at least $50K, and aren't market-making bots. They're ranked on 30-day ROI and PnL, all-time PnL and this week's form. The list refreshes every 6 hours."],
  ["How fresh is it?",
    "Every followed wallet is re-checked every one to two minutes, and each open, add, trim, close or flip shows up in the live feed."],
  ["Does it cover US stocks?",
    "Yes. Hyperliquid lists US stocks, indices and commodities as perps (NVDA, TSLA, AAPL, the S&P 500, gold and more). We follow top traders there too, plus wallets that specialise in stocks."],
  ["What does it cost?",
    "Every new account gets 7 days of Premium free. After that you can stay on Free — top signals an hour late, the 2 newest Alerts, the 10 busiest markets and a delayed feed — or go Premium for $19.99/month or $200/year to get everything in real time, with alert notifications and risk management. See the pricing page for the full list."],
];

export default function Landing() {
  return (
    <div className="flex flex-1 flex-col bg-surface">
      <header className="sticky top-0 z-30 border-b border-line/70 bg-surface/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-8 px-5">
          <Logo />
          <nav className="hidden items-center gap-7 text-sm font-medium text-muted md:flex">
            <a href="#signals" className="hover:text-fg">Signals</a>
            <a href="#how" className="hover:text-fg">How it works</a>
            <a href="#faq" className="hover:text-fg">FAQ</a>
            <a href="/pricing" className="hover:text-fg">Pricing</a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            <LandingAccount />
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute -right-40 -top-40 h-[520px] w-[520px] rounded-full bg-brand-soft blur-3xl" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-5 pb-20 pt-14 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <Suspense><LiveBadge /></Suspense>
            <h1 className="mt-6 text-5xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl">
              Trade with the best.<br />
              <span className="text-brand">See their moves first.</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted">
              OtterSpeed follows Hyperliquid&apos;s most profitable wallets in real time and tells you, for every coin and
              US stock, which side they&apos;re on, how many agree, and where they got in.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <AppLink href="/app/signals" className="btn btn-brand" signedOut="Sign up free — 7 days">Open the dashboard</AppLink>
              <a href="#signals" className="btn btn-ghost">See live signals</a>
            </div>
            <div className="mt-7 flex flex-wrap gap-2 text-xs font-medium text-muted">
              {["Crypto perps", "US tech stocks", "Indices & commodities", "Live position feed"].map((t) => (
                <span key={t} className="rounded-full border border-line px-3 py-1">{t}</span>
              ))}
            </div>
          </div>
          <Suspense><HeroVisual /></Suspense>
        </div>
      </section>

      {/* Strip */}
      <div className="border-y border-line bg-surface-2">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-4 text-sm">
          <span><span className="font-semibold">Every position is on-chain.</span> <span className="text-muted">No screenshots, no guru claims.</span></span>
          <span className="text-muted">Data: Hyperliquid public API · refreshed every 1–2 min</span>
        </div>
      </div>

      {/* Live signals */}
      <section id="signals" className="mx-auto w-full max-w-6xl scroll-mt-20 px-5 py-24">
        <div className="max-w-2xl">
          <h2 className="text-4xl font-extrabold tracking-tight">Live right now.</h2>
          <p className="mt-3 text-lg text-muted">
            The coins and stocks where top traders agree the most. These cards update on their own.
          </p>
        </div>
        <div className="mt-8"><Suspense><LiveSignals /></Suspense></div>
      </section>

      {/* Anatomy */}
      <section className="bg-surface-2">
        <div className="mx-auto grid max-w-6xl items-center gap-14 px-5 py-24 lg:grid-cols-2">
          <div>
            <h2 className="text-4xl font-extrabold tracking-tight">One card. Everything that matters.</h2>
            <p className="mt-3 text-lg text-muted">Not a wall of wallets — the answer, in one glance.</p>
          </div>
          <ol className="space-y-6">
            {[
              ["Which side the money is on", "Long or short, from the open books of the best wallets — not from opinions."],
              ["How many agree", "“14 of 18 top traders are short”, weighted by each trader’s track record."],
              ["Where they got in", "Their average entry, and how far price has moved since."],
              ["How it’s changing", "Consensus over the last hour and a live feed of every open, add, trim and close."],
            ].map(([t, d], i) => (
              <li key={t} className="flex gap-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-sm font-bold text-brand">{i + 1}</span>
                <div>
                  <h3 className="font-bold">{t}</h3>
                  <p className="mt-1 text-muted">{d}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* How it works */}
      <section id="how" className="mx-auto w-full max-w-6xl scroll-mt-20 px-5 py-24 text-center">
        <h2 className="text-4xl font-extrabold tracking-tight">How it works</h2>
        <div className="mt-14 grid gap-10 md:grid-cols-3">
          {[
            ["We pick the traders", "From ~47,000 leaderboard wallets we keep the consistently profitable ones and drop bots."],
            ["We watch every position", "Each wallet's crypto and stock book is re-read every 1–2 minutes, around the clock."],
            ["You see the consensus", "Per coin and per stock: who's long, who's short, and how strongly they agree."],
          ].map(([t, d], i) => (
            <div key={t} className="flex flex-col items-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-brand text-lg font-bold text-brand">{i + 1}</span>
              <h3 className="mt-5 text-lg font-bold">{t}</h3>
              <p className="mt-2 max-w-xs text-muted">{d}</p>
            </div>
          ))}
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="mx-auto grid w-full max-w-6xl scroll-mt-20 gap-10 px-5 pb-24 lg:grid-cols-[1fr_1.6fr]">
        <div>
          <h2 className="text-4xl font-extrabold tracking-tight">Questions, answered</h2>
          <p className="mt-3 text-muted">Anything else? Open the dashboard and look — it&apos;s all live data.</p>
        </div>
        <div className="divide-y divide-line border-y border-line">
          {FAQ.map(([q, a], i) => (
            <details key={q} className="group py-5" open={i === 0}>
              <summary className="flex items-center justify-between gap-4 font-semibold">
                {q}
                <span className="faq-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line text-muted transition-transform">+</span>
              </summary>
              <p className="mt-3 leading-relaxed text-muted">{a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* CTA */}
      <section className="mx-auto w-full max-w-6xl px-5 pb-20">
        <div className="relative overflow-hidden rounded-[2rem] bg-[#0b1510] px-8 py-14 text-white ring-1 ring-line sm:px-14">
          <div className="pointer-events-none absolute -right-20 -top-24 h-80 w-80 rounded-full bg-brand/40 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-32 left-10 h-72 w-72 rounded-full bg-long/30 blur-3xl" />
          <div className="relative max-w-xl">
            <h2 className="text-4xl font-extrabold tracking-tight">Stop guessing. Watch the traders who win.</h2>
            <p className="mt-4 text-lg text-white/70">Open the dashboard and see where the best Hyperliquid wallets stand — right now.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <AppLink href="/app/signals" className="btn btn-brand" signedOut="Sign up free">Open the dashboard</AppLink>
              <AppLink href="/app/stocks" className="btn border border-white/25 text-white" signedOut="Sign in" signedOutHref="/login">US stocks view</AppLink>
            </div>
            <p className="mt-5 text-sm text-white/50">7 days of Premium free. Create an account to get in.</p>
          </div>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm text-muted">
          <Logo />
          <span>Data from the Hyperliquid public API. Not investment advice.</span>
          <TelegramContact />
          <span>© {2026} OtterSpeed</span>
        </div>
      </footer>
    </div>
  );
}
