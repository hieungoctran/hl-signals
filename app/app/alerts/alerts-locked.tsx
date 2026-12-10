import { PremiumLock } from "@/components/premium";

export function AlertsLocked() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 text-center">
      <div className="space-y-2">
        <h1 className="text-3xl font-extrabold tracking-tight">Alerts <span className="align-middle text-xs font-bold text-violet-fg">BETA</span></h1>
        <p className="text-sm text-muted">
          When most top traders are losing on a coin but hold or add instead of cutting — and price stops going against them —
          Alerts gives you the entry, stop and target, and pings your browser the moment it triggers.
        </p>
      </div>
      <PremiumLock rows={7} title="Alerts are a Premium feature"
        body="Entry, stop-loss and take-profit for every setup, a live board, your watchlist and browser notifications." />
    </div>
  );
}
