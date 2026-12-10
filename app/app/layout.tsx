import { Suspense } from "react";
import { Logo, TelegramContact } from "@/components/brand";
import { AppNav } from "@/components/app-nav";
import { AccountMenu, UpgradedNotice, ViewAsBanner } from "@/components/account";
import { AuthGate } from "@/components/auth-gate";
import { ThemeToggle } from "@/components/theme-toggle";
import { SetupAlertsWatcher } from "@/components/setup-alerts";

export default function AppLayout({ children }: LayoutProps<"/app">) {
  return (
    <div className="flex min-h-full flex-1 flex-col bg-surface-2">
      <header className="sticky top-0 z-20 border-b border-line bg-surface/85 backdrop-blur">
        <ViewAsBanner />
        <UpgradedNotice />
        {/* Phones: logo and account on the first row, the section switcher on its own row below. */}
        <div className="mx-auto flex min-h-16 max-w-7xl flex-wrap items-center gap-x-8 gap-y-2 px-4 py-2 lg:flex-nowrap lg:py-0">
          <Logo href="/" />
          <div className="order-last w-full min-w-0 lg:order-none lg:w-auto"><Suspense><AppNav /></Suspense></div>
          <div className="ml-auto flex items-center gap-2"><ThemeToggle /><AccountMenu /></div>
          <SetupAlertsWatcher />
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}><AuthGate>{children}</AuthGate></Suspense>
      </main>
      <footer className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-xs text-muted">
        <span>Data from the Hyperliquid public API. Not financial advice — top traders are wrong too.</span>
        <TelegramContact compact />
      </footer>
    </div>
  );
}
