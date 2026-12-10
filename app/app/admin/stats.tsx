"use client";
import { useEffect, useState } from "react";
import { Td, Th } from "@/components/ui";

type Day = { day: string; signups: number; signins: number; active: number; premium: number };
type Stats = {
  days: Day[]; total: number; tiers: { trial: number; free: number; premium: number };
  since: { signups: number | null; logins: number | null };
};

const label = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString([], { month: "short", day: "numeric" });
const sum = (rows: Day[], k: keyof Omit<Day, "day">) => rows.reduce((s, r) => s + r[k], 0);

/** Sign-ups, sign-ins, active users and new Premium per day, for the admin page. */
export function AdminStats() {
  const [s, setS] = useState<Stats | null>(null);
  useEffect(() => {
    const load = () => fetch("/api/admin/stats", { cache: "no-store" }).then((r) => r.json()).then(setS).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);
  if (!s) return <section className="card h-40 animate-pulse" />;

  const today = s.days[0];
  const week = s.days.slice(0, 7);
  const oldestFirst = [...s.days].reverse();
  const tracked = s.since.logins ? new Date(s.since.logins).toLocaleDateString([], { month: "short", day: "numeric" }) : null;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold tracking-tight">Stats</h2>
        <span className="text-xs text-muted">
          Days in Vietnam time · sign-ins and active users counted {tracked ? `since ${tracked}` : "from now on"}
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Tile title="Today" rows={[["Sign-ups", today.signups], ["Sign-ins", today.signins], ["Active users", today.active], ["New Premium", today.premium]]} />
        <Tile title="Last 7 days" rows={[["Sign-ups", sum(week, "signups")], ["Sign-ins", sum(week, "signins")], ["Active users (peak day)", Math.max(...week.map((d) => d.active))], ["New Premium", sum(week, "premium")]]} />
        <Tile title={`Accounts · ${s.total}`} rows={[["On trial", s.tiers.trial], ["Free", s.tiers.free], ["Premium", s.tiers.premium]]} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Bars title="Sign-ups per day" days={oldestFirst} pick={(d) => d.signups} />
        <Bars title="Active users per day" days={oldestFirst} pick={(d) => d.active} />
      </div>

      <section className="card overflow-hidden">
        <div className="max-h-80 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-surface">
              <tr className="border-b border-line"><Th left>Day</Th><Th>Sign-ups</Th><Th>Sign-ins</Th><Th>Active users</Th><Th>New Premium</Th></tr>
            </thead>
            <tbody>
              {s.days.map((d) => (
                <tr key={d.day} className="border-t border-line">
                  <Td><span className="font-sans font-medium">{label(d.day)}</span></Td>
                  <Td muted={!d.signups}>{d.signups}</Td>
                  <Td muted={!d.signins}>{d.signins}</Td>
                  <Td muted={!d.active}>{d.active}</Td>
                  <Td muted={!d.premium}>{d.premium}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  );
}

function Tile({ title, rows }: { title: string; rows: [string, number][] }) {
  return (
    <div className="card p-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</div>
      <dl className="mt-2 space-y-1">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between text-sm">
            <dt className="text-muted">{k}</dt>
            <dd className="num text-base font-bold">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** One series, 30 bars, oldest left; hover a bar to see its day and value. */
function Bars({ title, days, pick }: { title: string; days: Day[]; pick: (d: Day) => number }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...days.map(pick));
  const h = hover === null ? null : days[hover];
  return (
    <div className="card p-4">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-semibold">{title}</span>
        <span className="num text-xs text-muted">{h ? `${label(h.day)}: ${pick(h)}` : `max ${max}`}</span>
      </div>
      <div className="mt-3 flex h-28 items-end gap-[2px]" onMouseLeave={() => setHover(null)}>
        {days.map((d, i) => {
          const v = pick(d);
          return (
            <div key={d.day} className="flex h-full flex-1 items-end" onMouseEnter={() => setHover(i)}>
              <div className={`w-full rounded-t-[3px] ${hover === i ? "bg-fg" : "bg-brand"} ${v ? "" : "opacity-30"}`}
                style={{ height: v ? `${Math.max(4, (v / max) * 100)}%` : "2px" }} />
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex justify-between text-[10px] text-muted">
        <span>{label(days[0].day)}</span><span>Today</span>
      </div>
    </div>
  );
}
