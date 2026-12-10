"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { CoinLogo } from "@/components/coin";
import { useLive } from "@/components/live";
import { pickSignals } from "@/components/signal-card";
import type { CoinRow, Status } from "@/lib/queries";
import { price } from "@/lib/format";
import { ticker } from "@/lib/markets";

type Mode = "signin" | "signup";

// The tab lives in the URL hash (#signup), like capytrade's /login#signup.
const subscribeHash = (cb: () => void) => { window.addEventListener("hashchange", cb); return () => window.removeEventListener("hashchange", cb); };
const useMode = (): Mode => useSyncExternalStore(subscribeHash, () => (location.hash === "#signup" ? "signup" : "signin"), () => "signin");

export default function LoginPage() {
  const mode = useMode();
  const setMode = (m: Mode) => { history.replaceState(null, "", m === "signup" ? "#signup" : location.pathname); dispatchEvent(new HashChangeEvent("hashchange")); };

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex flex-col px-6 py-6 sm:px-12">
        <div className="flex items-center justify-between">
          <Logo />
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <Link href="/" className="text-sm text-muted hover:text-fg">← Back to site</Link>
          </div>
        </div>
        <div className="mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-center py-10">
          <h1 className="text-[34px] font-extrabold leading-tight tracking-tight">
            {mode === "signup" ? "Create your account" : "Welcome back"}
          </h1>
          <p className="mt-1 text-muted">
            {mode === "signup" ? "7 days of Premium free. See what the best traders hold, right now." : "Sign in to see where top traders are positioned."}
          </p>
          <div role="tablist" className="mt-6 grid grid-cols-2 rounded-full border border-line bg-surface-2 p-1 text-sm font-semibold">
            {(["signin", "signup"] as const).map((m) => (
              <button key={m} role="tab" type="button" aria-selected={mode === m} onClick={() => setMode(m)}
                className={`rounded-full py-2 transition ${mode === m ? "bg-surface text-fg shadow-sm" : "text-muted hover:text-fg"}`}>
                {m === "signin" ? "Sign in" : "Create account"}
              </button>
            ))}
          </div>
          <GoogleButton mode={mode} />
          <div className="my-5 flex items-center gap-3 text-xs text-muted">
            <span className="h-px flex-1 bg-line" />or with {mode === "signup" ? "email" : "username or email"}<span className="h-px flex-1 bg-line" />
          </div>
          {mode === "signup" ? <SignupForm /> : <SigninForm onSignup={() => setMode("signup")} />}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>© {2026} OtterSpeed. Information only — not financial advice.</span>
          <nav className="flex gap-4"><Link href="/#how" className="hover:text-fg">How it works</Link><Link href="/terms" className="hover:text-fg">Terms</Link><Link href="/terms#privacy" className="hover:text-fg">Privacy</Link></nav>
        </div>
      </div>
      <PhonePanel />
    </div>
  );
}

// ---------------------------------------------------------------- Google

const GOOGLE_ERRORS: Record<string, string> = {
  google_not_configured: "Google sign-in isn't set up on this server yet. Use email for now.",
  google_cancelled: "Google sign-in was cancelled.",
  google_unverified: "Your Google account's email isn't verified.",
  google_failed: "Google sign-in didn't work. Please try again.",
};
const noop = () => () => {};
const useQueryError = () => useSyncExternalStore(noop, () => new URLSearchParams(location.search).get("error"), () => null);

function GoogleButton({ mode }: { mode: Mode }) {
  const err = useQueryError();
  return (
    <div className="mt-6">
      {/* A plain link: the server sends the browser on to Google. */}
      <a href="/api/auth/google"
        className="flex w-full items-center justify-center gap-3 rounded-xl border border-line bg-surface py-3 text-[15px] font-semibold shadow-sm transition hover:bg-surface-2">
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
          <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
          <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
          <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
          <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
        </svg>
        {mode === "signup" ? "Sign up with Google" : "Continue with Google"}
      </a>
      {mode === "signup" && (
        <p className="mt-2 text-center text-xs text-muted">
          By continuing with Google you agree to the <Link href="/terms" target="_blank" className="text-brand hover:underline">Terms</Link> and{" "}
          <Link href="/terms#privacy" target="_blank" className="text-brand hover:underline">Privacy Policy</Link>.
        </p>
      )}
      {err && GOOGLE_ERRORS[err] && <p role="alert" className="mt-3 rounded-lg bg-error-bg px-3 py-2 text-sm text-error-fg">{GOOGLE_ERRORS[err]}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- forms

async function post(url: string, body: object) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: res.ok, json: (await res.json().catch(() => ({}))) as { error?: string; errors?: Record<string, string> } };
}

function SigninForm({ onSignup }: { onSignup: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError(null);
    const r = await post("/api/auth/login", { login: f.get("login"), password: f.get("password") });
    setBusy(false);
    if (r.ok) router.push("/app/signals"); else setError(r.json.error ?? "Something went wrong");
  };
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field label="Username or email"><input name="login" autoComplete="username" required placeholder="you@example.com" className="input" /></Field>
      <Field label="Password"><PasswordInput name="password" autoComplete="current-password" placeholder="Your password" /></Field>
      {error && <p role="alert" className="rounded-lg bg-error-bg px-3 py-2 text-sm text-error-fg">{error}</p>}
      <button disabled={busy} className="btn btn-brand w-full justify-center py-3 disabled:opacity-60">{busy ? "Signing in…" : "Sign in"}</button>
      <p className="text-center text-sm text-muted">New here? <button type="button" onClick={onSignup} className="font-semibold text-brand hover:underline">Create an account</button></p>
    </form>
  );
}

function SignupForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pw, setPw] = useState("");
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError(null); setErrors({});
    const r = await post("/api/auth/signup", {
      username: f.get("username"), email: f.get("email"), password: f.get("password"),
      confirm: f.get("confirm"), terms: f.get("terms") === "on",
    });
    setBusy(false);
    if (r.ok) router.push("/app/signals");
    else if (r.json.errors) setErrors(r.json.errors);
    else setError(r.json.error ?? "Something went wrong");
  };
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field label="Username" error={errors.username}>
        <input name="username" autoComplete="username" placeholder="choose_a_username" maxLength={20} className="input" aria-invalid={!!errors.username} />
      </Field>
      <Field label="Email" error={errors.email}>
        <input name="email" type="email" autoComplete="email" placeholder="you@example.com" className="input" aria-invalid={!!errors.email} />
      </Field>
      <Field label="Password" error={errors.password}>
        <PasswordInput name="password" autoComplete="new-password" placeholder="At least 8 characters" onChange={setPw} invalid={!!errors.password} />
        <Strength pw={pw} />
      </Field>
      <Field label="Confirm password" error={errors.confirm}>
        <PasswordInput name="confirm" autoComplete="new-password" placeholder="Type it again" invalid={!!errors.confirm} />
      </Field>
      <div>
        <label className="flex items-start gap-2.5 rounded-xl border border-line bg-surface-2 p-3 text-sm text-muted">
          <input name="terms" type="checkbox" aria-label="I agree to the Terms of Service and Privacy Policy" className="mt-0.5 size-4 accent-[var(--brand)]" />
          <span>
            I agree to the <Link href="/terms" target="_blank" className="font-semibold text-brand hover:underline">Terms of Service</Link> and{" "}
            <Link href="/terms#privacy" target="_blank" className="font-semibold text-brand hover:underline">Privacy Policy</Link>, and understand
            OtterSpeed shows what other traders hold — it is not financial advice.
          </span>
        </label>
        {errors.terms && <p className="mt-1 text-xs text-short">{errors.terms}</p>}
      </div>
      {error && <p role="alert" className="rounded-lg bg-error-bg px-3 py-2 text-sm text-error-fg">{error}</p>}
      <button disabled={busy} className="btn btn-brand w-full justify-center py-3 disabled:opacity-60">{busy ? "Creating account…" : "Create account"}</button>
    </form>
  );
}

function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold">{label}</span>
      {children}
      {error && <span className="mt-1 block text-xs text-short">{error}</span>}
    </label>
  );
}

function PasswordInput({ name, autoComplete, placeholder, onChange, invalid }: {
  name: string; autoComplete: string; placeholder: string; onChange?: (v: string) => void; invalid?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <span className="relative block">
      <input name={name} type={show ? "text" : "password"} autoComplete={autoComplete} placeholder={placeholder}
        onChange={(e) => onChange?.(e.target.value)} className="input pr-11" aria-invalid={invalid} />
      <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}
        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted hover:text-fg">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />
          {show && <path d="M3 3l18 18" />}
        </svg>
      </button>
    </span>
  );
}

function Strength({ pw }: { pw: string }) {
  if (!pw) return null;
  const score = [pw.length >= 8, pw.length >= 12, /[A-Z]/.test(pw) && /[a-z]/.test(pw), /\d/.test(pw), /[^A-Za-z0-9]/.test(pw)].filter(Boolean).length;
  const [label, color] = score <= 1 ? ["Weak", "var(--short)"] : score <= 3 ? ["OK", "#d97706"] : ["Strong", "var(--brand)"];
  return (
    <span className="mt-2 flex items-center gap-2 text-xs text-muted">
      <span className="flex flex-1 gap-1">
        {[0, 1, 2, 3, 4].map((i) => <span key={i} className="h-1 flex-1 rounded-full" style={{ background: i < score ? color : "var(--neutral)" }} />)}
      </span>
      {label}
    </span>
  );
}

// ---------------------------------------------------------------- right panel: live signals as phone notifications

type Overview = { status: Status; coins: CoinRow[] };

function PhonePanel() {
  const crypto = useLive<Overview>("/api/overview?market=crypto", 30_000);
  const stocks = useLive<Overview>("/api/overview?market=stocks", 30_000);
  const now = crypto.now || stocks.now;
  const picks = [
    ...(crypto.data ? pickSignals(crypto.data.coins, 8, 2) : []),
    ...(stocks.data ? pickSignals(stocks.data.coins, 5, 2) : []),
  ];
  const d = now ? new Date(now) : null;

  return (
    <div className="relative hidden flex-col items-center justify-center overflow-hidden bg-[linear-gradient(160deg,#eef8f2_0%,#e3f3ea_45%,#e9f1f6_100%)] dark:bg-[linear-gradient(160deg,#0f1f18_0%,#0c1a15_45%,#0e161c_100%)] px-10 py-12 lg:flex">
      <div className="pointer-events-none absolute -right-24 -top-24 size-96 rounded-full bg-[#bfe8cf] opacity-50 dark:bg-[#14532d] blur-3xl" />
      <div className="relative w-[300px] rounded-[48px] border-[10px] border-[#0b1510] bg-[linear-gradient(180deg,#123d2c_0%,#0d2a22_55%,#0b1d1a_100%)] px-4 pb-10 pt-4 shadow-[0_30px_80px_-20px_rgba(11,21,16,0.45)]">
        <div className="mx-auto h-6 w-24 rounded-full bg-black" />
        <div className="mt-6 text-center text-white">
          <div className="text-sm font-medium opacity-80" suppressHydrationWarning>
            {d ? d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) : " "}
          </div>
          <div className="text-[64px] font-semibold leading-none tracking-tight" suppressHydrationWarning>
            {d ? d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false }) : " "}
          </div>
        </div>
        <div className="mt-6 space-y-2.5">
          {picks.length === 0 && [0, 1, 2, 3].map((i) => <div key={i} className="h-[62px] animate-pulse rounded-2xl bg-white/20" />)}
          {picks.map((c) => {
            const n = c.long_count + c.short_count;
            const long = c.bias >= 0;
            return (
              <div key={c.coin} className="rounded-2xl bg-surface/85 px-3 py-2.5 shadow-sm backdrop-blur">
                <div className="flex items-center justify-between text-[10px] font-semibold tracking-wide text-muted">
                  <span className="flex items-center gap-1.5"><CoinLogo coin={c.coin} size="xs" /> OTTERSPEED</span><span>now</span>
                </div>
                <div className="mt-1 text-[13px] font-bold leading-snug text-fg">
                  {ticker(c.coin)}: top traders {long ? "long" : "short"} at {price(c.mark_px)}
                </div>
                <div className="text-[11px] text-muted">
                  {long ? c.long_count : c.short_count} of {n} agree · consensus {long ? "+" : ""}{Math.round(c.bias * 100)}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <h2 className="relative mt-10 max-w-sm text-center text-2xl font-extrabold tracking-tight">Know when the best traders agree</h2>
      <p className="relative mt-2 max-w-sm text-center text-muted">Crypto and US stocks, straight from Hyperliquid&apos;s top wallets — updated within seconds of their trades.</p>
    </div>
  );
}
