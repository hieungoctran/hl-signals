"use client";
import { useEffect, useState } from "react";

/** Fetch JSON from an API route and refresh it every `everyMs`. */
export function useLive<T>(url: string | null, everyMs = 10_000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 0 until mounted: the clock is read only in the browser, never during prerender.
  const [now, setNow] = useState(0);
  const [loadedAt, setLoadedAt] = useState(0); // last successful load, to restart a countdown bar

  useEffect(() => {
    if (!url) return;
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(url, { cache: "no-store" });
        const json = await res.json();
        if (!alive) return;
        if (!res.ok) setError(json.error ?? `HTTP ${res.status}`);
        else { const t = Date.now(); setData(json as T); setError(null); setNow(t); setLoadedAt(t); }
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    };
    load();
    const id = setInterval(load, everyMs);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { alive = false; clearInterval(id); clearInterval(tick); };
  }, [url, everyMs]);

  return { data, error, now, loadedAt };
}

export function LiveDot({ at, now }: { at: number | null; now: number }) {
  const fresh = at !== null && now - at < 120_000;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted">
      <span className={`h-2 w-2 rounded-full ${fresh ? "bg-[#0aac23] animate-pulse" : "bg-[#fbb315]"}`} />
      {fresh ? "Live" : "Stale"}
    </span>
  );
}
