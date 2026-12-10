import Link from "next/link";
import { Logo } from "@/components/brand";

export const metadata = { title: "Terms & Privacy — OtterSpeed" };

// DRAFT: placeholder wording to be replaced by properly reviewed legal text before launch.
export default function TermsPage() {
  return (
    <div className="mx-auto max-w-2xl px-6 py-10">
      <div className="flex items-center justify-between"><Logo /><Link href="/login#signup" className="text-sm text-muted hover:text-fg">← Back to sign up</Link></div>
      <p className="mt-8 rounded-lg bg-warn-bg px-4 py-3 text-sm text-warn-fg">Draft — this text will be replaced before OtterSpeed launches.</p>
      <div className="prose-sm mt-8 space-y-4 text-[15px] leading-relaxed text-fg">
        <h1 className="text-3xl font-extrabold tracking-tight">Terms of Service</h1>
        <p>OtterSpeed shows positions held by public wallets on Hyperliquid and summarises how they lean. It is information only. It is not
          financial, investment or trading advice, and nothing on the site is a recommendation to buy or sell anything.</p>
        <p>Top traders lose money too. Past results, including our backtests and live track record, do not predict future results. You are
          responsible for your own trades and risk.</p>
        <p>New accounts start on a Free plan with limited features. Premium is a paid
          subscription (monthly or yearly) shown on the <Link href="/pricing" className="underline">pricing page</Link>. It renews automatically
          until you cancel; when you cancel, Premium stays on until the end of the period you paid for. Prices may change, and we will tell
          you before a change applies to your subscription. The discounted first month is once per person.</p>
        <p>Payments are processed by Whop (whop.com), which handles your card, wallet or crypto details; we never see or store them.
          You manage or cancel your subscription in your Whop account. Whop&apos;s own terms apply to the payment.</p>
        <p>Data comes from the Hyperliquid public API and may be delayed, incomplete or wrong. We may change or stop the service at any time.</p>
        <h2 id="privacy" className="pt-6 text-2xl font-extrabold tracking-tight">Privacy Policy</h2>
        <p>We store your username, email address, a hashed version of your password (never the password itself) and the time you accepted
          these terms. A cookie keeps you signed in for 30 days.</p>
        <p>We use your email only to run your account and contact you about it. We do not sell your data. To delete your account, contact us.</p>
      </div>
    </div>
  );
}
