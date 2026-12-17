"use client";
import { Fragment, useState } from "react";
import Link from "next/link";
import { Td, Th } from "@/components/ui";
import type { Period, Suggestion, TrustReview, WalletHealth } from "@/worker/trust-review";

const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const fR = (x: number | null) => (x == null ? "—" : `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`);
const tone = (x: number | null) => (x == null ? "text-muted" : x > 0 ? "text-long" : x < 0 ? "text-short" : "text-muted");
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const usd = (x: number | null) => (x == null ? "—" : `${x < 0 ? "-" : ""}$${Math.abs(x) >= 1e6 ? `${(Math.abs(x) / 1e6).toFixed(2)}M` : `${Math.round(Math.abs(x) / 1000)}k`}`);
const STATUS: Record<WalletHealth["status"], { label: string; cls: string }> = {
  ok: { label: "✅ Ổn", cls: "bg-long/10 text-long" },
  watch: { label: "🟡 Theo dõi", cls: "bg-surface-2 text-fg" },
  remove: { label: "🔴 Cân nhắc gỡ", cls: "bg-short/10 text-short" },
};

function Card({ title, summary, children }: { title: string; summary: React.ReactNode; children: React.ReactNode }) {
  return (
    <details className="card group" open>
      <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1 p-5 [&::-webkit-details-marker]:hidden">
        <span className="text-muted transition-transform group-open:rotate-90">▸</span>
        <h2 className="text-lg font-bold">{title}</h2>
        <span className="text-sm text-muted">{summary}</span>
      </summary>
      <div className="space-y-3 border-t border-line p-5">{children}</div>
    </details>
  );
}

function AddTrust({ s }: { s: Suggestion }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const add = async () => {
    if (!confirm(`Thêm ${short(s.address)} vào Admin trust? Từ giờ Alerts sẽ copy lệnh khi ví này lỗ ≥ 2% (trustdip).`)) return;
    setState("busy");
    const r = await fetch("/api/admin/trust", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: s.address, on: true, note: `Gợi ý ${new Date().toISOString().slice(5, 10)}` }) }).catch(() => null);
    setState(r?.ok ? "done" : "error");
  };
  if (state === "done") return <span className="text-xs text-long">Đã thêm</span>;
  return (
    <button type="button" onClick={add} disabled={state === "busy"}
      className="rounded-full border border-line px-3 py-1 text-xs font-semibold hover:bg-surface-2 disabled:opacity-50">
      {state === "busy" ? "đang thêm…" : state === "error" ? "Lỗi, thử lại" : "Thêm vào trust"}
    </button>
  );
}

const periodText = (p: Period) => (p.n ? `${p.hits}/${p.n} chạm target · ${fR(p.avgR)}` : "chưa có lệnh chốt");

export function TrustReviewView({ review, preview }: { review: TrustReview; preview: boolean }) {
  const flagged = review.wallets.filter((w) => w.status !== "ok").length;
  return (
    <>
      <Card title="Gợi ý pro trader mới"
        summary={review.suggestions.length ? `${review.suggestions.length} ví mới có score ≥ 90` : "Hôm nay không có ví mới đủ chuẩn"}>
        <p className="text-xs text-muted">
          {preview ? "Bản xem trước (tính ngay lúc này; bản chính chạy mỗi sáng 07:15). " : `Ngày ${review.day}. `}
          Các ví được thêm ở lượt chọn trader lúc 07:00 trong 24 giờ qua, có score ≥ 90 (★, top 10%) và chưa nằm trong trust list.
          Score tính từ lịch sử 30 ngày, nên không đảm bảo ví sẽ tiếp tục trade tốt.
        </p>
        {review.suggestions.length > 0 && (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr><Th left>Ví</Th><Th>Score</Th><Th>Lệnh 30 ngày</Th><Th>Thắng</Th><Th>Số mã</Th><Th>Giữ TB</Th><Th>ROI tuần / tháng</Th><Th left>Đang giữ</Th><Th>{""}</Th></tr></thead>
            <tbody>{review.suggestions.map((s) => (
              <tr key={s.address} className="border-t border-line">
                <td className="px-3 py-2 text-left whitespace-nowrap"><Link href={`/app/trader/${s.address}`} className="font-mono hover:underline">{short(s.address)}</Link>
                  {s.name && <span className="ml-1 text-muted">{s.name}</span>}{s.source === "stocks" && <span className="ml-1 text-xs text-muted">(stocks)</span>}</td>
                <Td><b>{Math.round(s.score * 100)}</b></Td><Td>{s.trades ?? "—"}</Td><Td>{pct(s.winRate)}</Td><Td>{s.coins ?? "—"}</Td>
                <Td muted>{s.holdMedH == null ? "—" : `${s.holdMedH.toFixed(1)}h`}</Td>
                <Td muted>{pct(s.roiWeek)} / {pct(s.roiMonth)}</Td>
                <td className="px-3 py-2 text-left text-muted">{s.holding.join(", ") || "—"}</td>
                <td className="px-3 py-2 text-right"><AddTrust s={s} /></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </Card>
      <Card title="Sức khỏe trust wallet" summary={`${review.wallets.length} ví · ${flagged ? `${flagged} ví cần xem` : "tất cả ổn"}`}>
        <p className="text-xs text-muted">
          Chấm từ các lệnh Alerts copy từ ví (7 ngày gần nhất so với 7 ngày trước), lệnh copy đang mở, và tài khoản của chính ví. Hệ thống chỉ gợi ý:
          gỡ ví ở trang <Link href="/app/admin" className="underline">Admin</Link>.
        </p>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr><Th left>Ví</Th><Th left>Trạng thái</Th><Th>7 ngày</Th><Th>7 ngày trước</Th><Th>Tất cả</Th><Th>Đang mở</Th><Th>Lỗ chưa chốt / tài khoản</Th><Th>Lệnh tự mở (30 ngày)</Th></tr></thead>
          <tbody>{review.wallets.map((w) => (<Fragment key={w.address}>
            <tr className="border-t border-line align-top">
              <td className="px-3 py-2 text-left whitespace-nowrap"><Link href={`/app/trader/${w.address}`} className="font-mono hover:underline">{short(w.address)}</Link>
                {w.note && <div className="text-xs text-muted">{w.note}</div>}</td>
              <td className="px-3 py-2 text-left whitespace-nowrap">
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[w.status].cls}`}>{STATUS[w.status].label}</span>
              </td>
              <Td>{periodText(w.last7)}</Td><Td muted>{periodText(w.prev7)}</Td>
              <Td muted>{periodText(w.all)}{w.all.n ? ` · ${w.all.avgH?.toFixed(1)}h` : ""}</Td>
              <Td>{w.open.length ? w.open.map((o) => (
                <div key={o.id}>{o.coin} {o.side > 0 ? "L" : "S"} <span className={tone(o.r ?? o.ret)}>{o.r != null ? fR(o.r) : pct(o.ret)}</span> <span className="text-muted">{Math.round(o.hours)}h</span></div>
              )) : <span className="text-muted">—</span>}</Td>
              <Td><span className={w.stress && w.stress >= 0.3 ? "text-short" : ""}>{usd(w.upnl)} / {usd(w.accountValue)}{w.stress ? ` (${pct(w.stress)})` : ""}</span></Td>
              <Td muted>{w.own.n ? `${w.own.good} tốt · ${w.own.bad} xấu / ${w.own.n}` : "chưa có"}</Td>
            </tr>
            {w.reasons.length > 0 && (
              <tr><td colSpan={8} className="px-3 pb-3 pt-0 text-left">
                <ul className="list-disc pl-5 text-xs text-muted">{w.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
              </td></tr>
            )}
          </Fragment>))}</tbody>
        </table></div>
      </Card>
    </>
  );
}
