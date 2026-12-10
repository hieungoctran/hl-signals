"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useMe } from "@/components/account";
import { price } from "@/lib/format";
import { ticker } from "@/lib/markets";
import type { SetupRow } from "@/lib/queries";

const SEEN_KEY = "alerts_seen";
const SOUND_KEY = "alerts_sound";
const POLL_MS = 15_000;
const TEST_EVENT = "otter:test-alert";

const supported = () => typeof window !== "undefined" && "Notification" in window;
const noop = () => () => {};

// ---------------------------------------------------------------- sound preference

const soundListeners = new Set<() => void>();
const soundOn = () => localStorage.getItem(SOUND_KEY) !== "off";
function setSound(on: boolean) {
  localStorage.setItem(SOUND_KEY, on ? "on" : "off");
  soundListeners.forEach((f) => f());
}
function useSoundOn() {
  return useSyncExternalStore((f) => { soundListeners.add(f); return () => { soundListeners.delete(f); }; }, soundOn, () => true);
}

/** A short two-note "ting", made in the browser so there is no file to load. */
let audio: AudioContext | null = null;
function ding() {
  if (!soundOn()) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    const t = audio.currentTime;
    for (const [freq, at] of [[880, 0], [1320, 0.13]] as const) {
      const osc = audio.createOscillator(), gain = audio.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + at);
      gain.gain.exponentialRampToValueAtTime(0.25, t + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.45);
      osc.connect(gain).connect(audio.destination);
      osc.start(t + at);
      osc.stop(t + at + 0.5);
    }
  } catch { /* no audio on this device */ }
}

// ---------------------------------------------------------------- the Alerts page controls

/** Notification permission, the sound switch and a test button, shown on the Alerts page. */
export function NotifyButton() {
  const [, bump] = useState(0);
  const perm = useSyncExternalStore(noop, () => (supported() ? Notification.permission : "unsupported"), () => "default");
  const sound = useSoundOn();
  const small = "rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-fg hover:bg-surface-2";
  return (
    <span className="flex flex-wrap items-center justify-center gap-2">
      {perm === "granted" && <span className="rounded-full bg-brand-soft px-3 py-1.5 text-xs font-semibold text-brand">🔔 Notifications on</span>}
      {perm === "denied" && <span className="text-xs text-muted">Browser notifications are blocked in site settings, so alerts show on this page only.</span>}
      {perm === "default" && (
        <button type="button" className="btn btn-brand btn-sm"
          onClick={() => Notification.requestPermission().then(() => bump((n) => n + 1))}>
          🔔 Turn on notifications
        </button>
      )}
      <button type="button" className={small} title={sound ? "Mute the alert sound" : "Play a sound on new alerts"}
        onClick={() => { setSound(!sound); if (!sound) ding(); }}>
        {sound ? "🔊 Sound on" : "🔇 Sound off"}
      </button>
      <button type="button" className={small} title="Show a test alert now"
        onClick={() => window.dispatchEvent(new Event(TEST_EVENT))}>
        Send test
      </button>
    </span>
  );
}

// ---------------------------------------------------------------- the watcher

type Toast = { id: string; title: string; body: string };

const keyOf = (r: SetupRow) => `${r.coin}|${r.side}|${Math.floor((r.entry_at ?? 0) / 60_000)}`;
const titleOf = (r: SetupRow) => `${ticker(r.coin)} ${r.side > 0 ? "▲ LONG" : "▼ SHORT"} @ ${price(r.entry)}`;
const bodyOf = (r: SetupRow) => `Stop ${price(r.stop)} · Target ${price(r.target)} · R:R ${r.rr?.toFixed(1) ?? "—"}`;
const TITLE_TAG = /^\(\d+\) New entry · /;

/**
 * Tells Premium and trial users when a new entry triggers, on every app page:
 * a toast with a sound and a blinking tab title always, plus a browser notification when allowed.
 * The first check on a device only records what is already open.
 */
export function SetupAlertsWatcher() {
  const { me } = useMe();
  const router = useRouter();
  const full = me?.tier === "trial" || me?.tier === "premium";
  const [toasts, setToasts] = useState<Toast[]>([]);
  const unread = useRef(0);
  const dismiss = (id: string) => setToasts((list) => list.filter((x) => x.id !== id));

  // Show one alert every way we can.
  const alertRef = useRef<(t: Toast) => void>(() => {});
  useEffect(() => {
    alertRef.current = (t) => {
      setToasts((list) => [t, ...list.filter((x) => x.id !== t.id)].slice(0, 4));
      setTimeout(() => setToasts((list) => list.filter((x) => x.id !== t.id)), 60_000);
      ding();
      if (document.hidden) unread.current++;
      if (supported() && Notification.permission === "granted") {
        try {
          const n = new Notification(t.title, { body: t.body, tag: t.id, icon: "/icon.png" });
          n.onclick = () => { window.focus(); router.push("/app/alerts"); };
        } catch { /* some phones only allow notifications from a service worker */ }
      }
    };
  }, [router]);

  // Blink the tab title while alerts wait unseen in a background tab.
  useEffect(() => {
    const plain = () => document.title.replace(TITLE_TAG, "");
    let on = false;
    const id = setInterval(() => {
      if (!unread.current) return;
      on = !on;
      document.title = on ? `(${unread.current}) New entry · ${plain()}` : plain();
    }, 1000);
    const seen = () => {
      if (!document.hidden && unread.current) { unread.current = 0; document.title = plain(); }
    };
    document.addEventListener("visibilitychange", seen);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", seen); };
  }, []);

  // The test button on the Alerts page.
  useEffect(() => {
    const test = () => alertRef.current({
      id: `test-${Date.now()}`,
      title: "Test alert · BTC ▲ LONG @ 100,000",
      body: "This is how a new entry will look. Stop 98,000 · Target 104,000 · R:R 2.0",
    });
    window.addEventListener(TEST_EVENT, test);
    return () => window.removeEventListener(TEST_EVENT, test);
  }, []);

  useEffect(() => {
    if (!full) return;
    let alive = true;
    const check = async () => {
      try {
        const res = await fetch("/api/setups", { cache: "no-store" });
        if (!res.ok || !alive) return;
        const { open } = (await res.json()) as { open: SetupRow[] };
        const stored = localStorage.getItem(SEEN_KEY);
        const seen = new Set<string>(stored ? JSON.parse(stored) : []);
        const fresh = open.filter((r) => !seen.has(keyOf(r)));
        if (stored) for (const r of fresh) alertRef.current({ id: keyOf(r), title: titleOf(r), body: bodyOf(r) });
        for (const r of fresh) seen.add(keyOf(r));
        localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-500)));
      } catch { /* try again next time */ }
    };
    check();
    const id = setInterval(check, POLL_MS);
    return () => { alive = false; clearInterval(id); };
  }, [full]);

  if (!toasts.length) return null;
  // Portal: the header's backdrop blur would otherwise trap a fixed element inside it.
  return createPortal(
    <div className="fixed right-4 bottom-4 z-50 flex w-[min(92vw,360px)] flex-col gap-2" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="card flex items-start gap-3 p-4 shadow-xl">
          <span className="text-lg leading-none">🔔</span>
          <button type="button" className="min-w-0 flex-1 text-left"
            onClick={() => { dismiss(t.id); router.push("/app/alerts"); }}>
            <div className="num text-sm font-bold">{t.title}</div>
            <div className="num mt-1 text-xs text-muted">{t.body}</div>
          </button>
          <button type="button" aria-label="Dismiss" className="text-muted hover:text-fg" onClick={() => dismiss(t.id)}>✕</button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
