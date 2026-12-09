import { Suspense } from "react";
import { Logo } from "@/components/brand";
import { AppNav } from "@/components/app-nav";
import { AccountMenu } from "@/components/account";
import { AuthGate } from "@/components/auth-gate";

export default function AppLayout({ children }: LayoutProps<"/app">) {
  return (
    <div className="flex min-h-full flex-1 flex-col bg-surface-2">
      <header className="sticky top-0 z-20 border-b border-line bg-white/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-8 px-4">
          <Logo href="/" />
          <Suspense><AppNav /></Suspense>
          <div className="ml-auto"><AccountMenu /></div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}><AuthGate>{children}</AuthGate></Suspense>
      </main>
      <footer className="mx-auto w-full max-w-7xl px-4 py-6 text-xs text-muted">
        Data from the Hyperliquid public API. Not financial advice — top traders are wrong too.
      </footer>
    </div>
  );
}
