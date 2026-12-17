import Link from "next/link";
import { Td, Th } from "@/components/ui";
import type { DailyReport, MarketReport, Stats } from "@/worker/daily-report";
import type { BasketStudy } from "@/worker/basket-study";
import type { TrustReview } from "@/worker/trust-review";
import { TrustReviewView } from "./trust-review";
import { REASONS, VERDICTS, type ReviewAnalysis, type ReviewedTrade, type Verdict } from "@/worker/entry-review";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const fR = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`;
const tone = (x: number) => (x > 0 ? "text-long" : x < 0 ? "text-short" : "text-muted");
const OUTCOMES: Record<string, string> = { hit_target: "Chạm mục tiêu", locked_profit: "Khóa lời", hit_stop: "Cắt lỗ", expired: "Hết hạn", closed_early: "Đóng sớm", basket_tp: "Chốt lời cả giỏ", trader_exit: "Ví trust đóng lệnh", manual_close: "Admin chốt rổ tay" };

function StatLine({ s }: { s: Stats }) {
  if (!s.n) return <span className="text-muted">—</span>;
  return <span>{s.n} lệnh · {pct(s.win)} · <span className={tone(s.avgR)}>{fR(s.avgR)}</span>/lệnh · tổng <span className={tone(s.totalR)}>{fR(s.totalR)}</span></span>;
}

function Market({ m }: { m: MarketReport }) {
  const name = m.market === "crypto" ? "Crypto" : "Stocks";
  return (
    <Fold title={name} summary={<><StatLine s={m.all} /> · {m.open} đang mở</>}>
      <div className="text-xs text-muted">{m.withContext}/{m.all.n} lệnh có dữ liệu bối cảnh</div>
      <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Box label="Tất cả lệnh đã đóng"><StatLine s={m.all} /><div className="text-xs text-muted">Backtest: {pct(m.expected.win)} · {fR(m.expected.avgR)}/lệnh</div></Box>
        <Box label="24 giờ qua"><StatLine s={m.last24h} /></Box>
        <Box label="7 ngày qua"><StatLine s={m.last7d} /></Box>
        <Box label="Rủi ro">
          <div>Chuỗi thua dài nhất: <b>{m.longestLosingStreak}</b></div>
          <div>Sụt vốn tối đa: <b className="text-short">{fR(-m.maxDrawdownR)}</b></div>
          <div>Giữ lệnh trung bình: {m.avgHoldH.toFixed(1)}h</div>
        </Box>
      </div>
      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <Box label="Lệnh thua">
          {m.losers.n ? <>Trước khi cắt lỗ, đã lời trung bình <b>{fR(m.losers.avgMfeR)}</b>. {m.losers.wentHalfRFirst}/{m.losers.n} lệnh từng lời ≥ 0.5R rồi quay đầu.</> : "Chưa có."}
        </Box>
        <Box label="Lệnh thắng">
          {m.winners.n ? <>Trước khi chạy, bị kéo ngược trung bình <b>{fR(-m.winners.avgMaeR)}</b>. {m.winners.deepPullback}/{m.winners.n} lệnh từng bị kéo ngược ≥ 0.7R.</> : "Chưa có."}
        </Box>
      </div>
      <div className="text-xs text-muted">Kết quả: {Object.entries(m.outcomes).map(([k, v]) => `${OUTCOMES[k] ?? k} ${v}`).join(" · ") || "—"}</div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">Gợi ý bộ lọc <span className="text-xs font-normal text-muted">(chỉ gợi ý; quy tắc chỉ đổi khi bạn duyệt)</span></h3>
        {m.suggestions.length ? (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {m.suggestions.map((s) => (
              <li key={s.feature + s.value}>{s.text} <span className="text-xs text-muted">Nửa đầu {fR(s.afterFirstHalf.avgR)}, nửa sau {fR(s.afterSecondHalf.avgR)}.</span></li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">Chưa có bộ lọc nào giúp ích ở cả hai nửa dữ liệu.</p>}
      </div>

      <SubFold title={`Theo nhóm (${m.groups.length})`}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr><Th left>Yếu tố</Th><Th left>Nhóm</Th><Th>Lệnh</Th><Th>Winrate</Th><Th>TB / lệnh</Th><Th>Tổng</Th><Th>Nửa đầu</Th><Th>Nửa sau</Th></tr></thead>
          <tbody>
            {m.groups.map((g) => (
              <tr key={g.feature + g.value} className={`border-t border-line ${g.flag ? "bg-short/5" : ""}`}>
                <td className="px-3 py-2 text-left">{g.flag ? "⚠ " : ""}{g.feature}</td>
                <td className="px-3 py-2 text-left">{g.value}</td>
                <Td>{g.all.n}</Td><Td>{pct(g.all.win)}</Td>
                <Td><span className={tone(g.all.avgR)}>{fR(g.all.avgR)}</span></Td>
                <Td><span className={tone(g.all.totalR)}>{fR(g.all.totalR)}</span></Td>
                <Td muted>{g.firstHalf.n ? `${g.firstHalf.n} · ${fR(g.firstHalf.avgR)}` : "—"}</Td>
                <Td muted>{g.secondHalf.n ? `${g.secondHalf.n} · ${fR(g.secondHalf.avgR)}` : "—"}</Td>
              </tr>
            ))}
            {!m.groups.length && <tr><td colSpan={8} className="px-3 py-3 text-center text-xs text-muted">Chưa có lệnh đóng.</td></tr>}
          </tbody>
        </table>
      </div>
      </SubFold>
    </Fold>
  );
}

/** A card that shows only its title and a one-line summary until opened. */
function Fold({ title, summary, open, children }: { title: React.ReactNode; summary?: React.ReactNode; open?: boolean; children: React.ReactNode }) {
  return (
    <details className="card group" open={open}>
      <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1 p-5 [&::-webkit-details-marker]:hidden">
        <span className="text-muted transition-transform group-open:rotate-90">▸</span>
        <h2 className="text-lg font-bold">{title}</h2>
        {summary && <span className="text-sm text-muted">{summary}</span>}
      </summary>
      <div className="space-y-5 border-t border-line p-5">{children}</div>
    </details>
  );
}
/** A smaller fold inside a card. */
function SubFold({ title, open, children }: { title: React.ReactNode; open?: boolean; children: React.ReactNode }) {
  return (
    <details className="group/sub" open={open}>
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <span className="text-muted transition-transform group-open/sub:rotate-90">▸</span>{title}
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

const VERDICT_CLS: Record<Verdict, string> = { good: "bg-long/10 text-long", fair: "bg-surface-2 text-muted", poor: "bg-short/10 text-short" };

function Reviews({ data, poorOnly, listOpen }: { data: NonNullable<Props["reviews"]>; poorOnly: boolean; listOpen: boolean }) {
  const { analysis: a, trades, total, page, pages } = data;
  const avoid = a.factors.filter((f) => f.avoid);
  const count = (m: string) => { const c = a.counts[m]; return c ? `${c.good} hiệu quả · ${c.fair} tạm · ${c.poor} kém` : "—"; };
  const href = (p: { rv?: string; rp?: number }) => `/app/report?${new URLSearchParams({ ...(p.rv ? { rv: p.rv } : {}), ...(p.rp && p.rp > 1 ? { rp: String(p.rp) } : {}) })}`;
  return (
    <Fold title="Đánh giá lệnh vào" open={listOpen}
      summary={<>Crypto {count("crypto")} · Stocks {count("stocks")} · <b className={avoid.length ? "text-short" : ""}>{avoid.length} điều nên tránh</b></>}>
      <div className="text-sm">
        {avoid.length ? <ul className="list-disc space-y-1 pl-5">{avoid.map((f) => <li key={f.market + f.key}><b>{f.market}</b>: {f.text}</li>)}</ul>
          : <p className="text-muted">Chưa có lý do nào đủ dữ liệu và kém nhất quán để nên tránh. Một lý do chỉ bị đánh dấu khi có ít nhất 10 lệnh và kém hơn ở cả hai nửa dữ liệu.</p>}
        {a.pending > 0 && <p className="mt-1 text-xs text-muted">{a.pending} lệnh vừa đóng đang chờ chấm (cần 4 giờ sau khi vào để xem phản ứng của trader).</p>}
      </div>

      <SubFold title={`Từng lý do: có so với không có (${a.factors.length})`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr><Th left>Thị trường</Th><Th left>Lý do</Th><Th>Có</Th><Th>Không có</Th><Th>Trong lệnh kém</Th><Th left>Kết luận</Th></tr></thead>
            <tbody>{a.factors.map((f) => (
              <tr key={f.market + f.key} className={`border-t border-line ${f.avoid ? "bg-short/5" : ""}`}>
                <td className="px-3 py-2 text-left">{f.market}</td>
                <td className="px-3 py-2 text-left">{f.avoid ? "⚠ " : ""}{f.label}</td>
                <Td>{f.with.n} · <span className={tone(f.with.avgR)}>{fR(f.with.avgR)}</span></Td>
                <Td muted>{f.without.n} · {fR(f.without.avgR)}</Td>
                <Td muted>{pct(f.inPoor)}</Td>
                <td className="px-3 py-2 text-left text-xs text-muted">{f.avoid ? "Nên tránh" : f.text}</td>
              </tr>))}</tbody>
          </table>
        </div>
      </SubFold>

      <SubFold open={listOpen} title={`Danh sách lệnh (${total}${poorOnly ? " kém" : ""})`}>
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
          <Link href={href({ rv: "all" })} className={`rounded-full border border-line px-2.5 py-0.5 ${!poorOnly ? "bg-surface-2 font-semibold" : "text-muted hover:text-fg"}`}>Tất cả</Link>
          <Link href={href({ rv: "poor" })} className={`rounded-full border border-line px-2.5 py-0.5 ${poorOnly ? "bg-surface-2 font-semibold" : "text-muted hover:text-fg"}`}>Chỉ lệnh kém</Link>
          <span className="text-muted">Bấm vào một lệnh để xem vì sao.</span>
        </div>
        <div className="divide-y divide-line rounded-xl border border-line">
          {trades.map((t) => <ReviewRow key={t.id} t={t} />)}
          {!trades.length && <p className="px-3 py-3 text-center text-xs text-muted">Chưa có lệnh nào được chấm.</p>}
        </div>
        {pages > 1 && (
          <div className="mt-2 flex items-center justify-end gap-2 text-xs">
            {page > 1 && <Link href={href({ rv: poorOnly ? "poor" : "all", rp: page - 1 })} className="rounded border border-line px-2 py-0.5 hover:bg-surface-2">‹ Trước</Link>}
            <span className="text-muted">Trang {page}/{pages}</span>
            {page < pages && <Link href={href({ rv: poorOnly ? "poor" : "all", rp: page + 1 })} className="rounded border border-line px-2 py-0.5 hover:bg-surface-2">Sau ›</Link>}
          </div>
        )}
      </SubFold>
    </Fold>
  );
}

function ReviewRow({ t }: { t: ReviewedTrade }) {
  const v = t.review;
  // Reasons matter for the trades that did not work; on a good trade they are only shown when opened.
  const shown = v.verdict === "good" ? [] : v.reasons;
  return (
    <details className="group/row">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm hover:bg-surface-2/60 [&::-webkit-details-marker]:hidden">
        <span className={`w-20 shrink-0 rounded px-1.5 py-0.5 text-center text-xs font-semibold ${VERDICT_CLS[v.verdict]}`}>{VERDICTS[v.verdict]}</span>
        <span className="w-28 font-semibold">{t.coin.replace(/^xyz:/, "")} <span className={`text-xs ${t.side > 0 ? "text-long" : "text-short"}`}>{t.side > 0 ? "Long" : "Short"}</span></span>
        <span className={`w-16 text-right font-mono tabular-nums ${tone(v.r)}`}>{fR(v.r)}</span>
        <span className="flex-1 truncate text-xs text-muted">{shown.length ? shown.map((c) => REASONS[c]).join(" · ") : v.verdict === "poor" ? "Không thấy dấu hiệu vào sai rõ ràng" : ""}</span>
        <span className="text-xs text-muted">{new Date(t.closedAt).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
      </summary>
      <div className="space-y-1 bg-surface-2/40 px-3 py-2 text-xs">
        <div className="text-muted">
          {OUTCOMES[t.outcome] ?? t.outcome} · lời cao nhất {fR(v.mfeR)} · bị kéo ngược sâu nhất {fR(-v.maeR)}
          {v.mae1hR !== null && <> · giờ đầu {fR(-v.mae1hR)}</>}
          {" · "}{v.toHalfRH !== null ? `lên +0.5R sau ${v.toHalfRH.toFixed(1)}h` : "chưa từng lên +0.5R"} · vào lúc {v.hourBucket}
        </div>
        {v.reasons.length ? <ul className="list-disc pl-5">{v.reasons.map((c) => <li key={c}><b>{REASONS[c]}</b>{v.detail[c] ? `: ${v.detail[c]}` : ""}</li>)}</ul>
          : <div>Không dính lý do nào.</div>}
        {v.unknown.length > 0 && <div className="text-muted">Không đủ dữ liệu để xét: {v.unknown.map((c) => REASONS[c]).join(", ")}.</div>}
      </div>
    </details>
  );
}

type Props = { report: DailyReport | null; days: string[]; preview: boolean;
  reviews: { analysis: ReviewAnalysis; trades: ReviewedTrade[]; total: number; page: number; pages: number } | null; poorOnly: boolean; listOpen: boolean;
  basket: BasketStudy | null; trust: { review: TrustReview; preview: boolean } | null };

function Basket({ b }: { b: BasketStudy }) {
  const name = (l: number) => (l ? `Rổ +${l}R` : "Chốt riêng");
  const best = b.levels.find((l) => l.level === b.best), cur = b.levels.find((l) => l.level === b.current);
  return (
    <Fold title="Chốt rổ hay chốt riêng"
      summary={best && cur ? <>Tốt nhất: <b>{name(best.level)}</b> <span className={tone(best.totalR)}>{fR(best.totalR)}</span> · đang dùng {b.current ? `rổ +${b.current}R` : "chốt riêng"}: <span className={tone(cur.totalR)}>{fR(cur.totalR)}</span></> : "Chưa có lệnh"}>
      <p className="text-sm">{b.suggestion ?? "Chưa có gợi ý đổi ngưỡng: một mức khác chỉ được gợi ý khi tốt hơn ở cả hai nửa dữ liệu, sụt tối đa không tệ hơn và đã có ít nhất 3 lần chốt rổ."}</p>
      <SubFold title="Bảng so sánh các mức">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr><Th left>Cách chốt</Th><Th>Lần chốt rổ</Th><Th>Lệnh đã đóng / đang chạy</Th><Th>Tổng R</Th><Th>TB / lệnh</Th><Th>Winrate</Th><Th>Sụt tối đa</Th><Th>Nửa đầu</Th><Th>Nửa sau</Th></tr></thead>
            <tbody>{b.levels.map((l) => (
              <tr key={l.level} className={`border-t border-line ${l.level === b.current ? "bg-surface-2" : ""}`}>
                <td className="px-3 py-2 text-left">{name(l.level)}{l.level === b.current ? " (đang dùng)" : ""}{l.level === b.best ? " ★" : ""}</td>
                <Td>{l.level ? l.baskets : "—"}</Td><Td muted>{l.closed} / {l.open}</Td>
                <Td><span className={tone(l.totalR)}>{fR(l.totalR)}</span></Td><Td>{fR(l.avgR)}</Td><Td>{pct(l.win)}</Td>
                <Td><span className="text-short">{fR(-l.maxDD)}</span></Td><Td muted>{fR(l.firstHalf)}</Td><Td muted>{fR(l.secondHalf)}</Td>
              </tr>))}</tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted">
          Chạy lại {b.trades} lệnh thật trên đường giá 15 phút. Lệnh còn đang chạy được tính theo giá hiện tại (lời chưa chốt). Không tính các lệnh vào lại sau khi chốt rổ.
        </p>
      </SubFold>
    </Fold>
  );
}

function Box({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="rounded-xl border border-line p-3"><div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{label}</div>{children}</div>;
}

export function ReportView({ report, days, preview, reviews, poorOnly, listOpen, basket, trust }: Props) {
  if (!report) return <p className="text-sm text-muted">Chưa có dữ liệu.</p>;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Báo cáo Alerts hằng ngày</h1>
        <p className="mt-1 text-sm text-muted">
          {preview ? "Bản xem trước (tính ngay lúc này, chưa lưu). " : `Ngày ${report.day}, tạo lúc ${new Date(report.at).toLocaleString("vi-VN")}. `}
          Tự chạy mỗi sáng lúc 07:15 (giờ VN) trên các lệnh Alerts thật. R = khoảng cắt lỗ ban đầu.
        </p>
        {days.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1 text-xs">
            {days.map((d) => <Link key={d} href={`/app/report?day=${d}`} className={`rounded-full border border-line px-2 py-0.5 ${d === report.day && !preview ? "bg-surface-2 font-semibold" : "text-muted hover:text-fg"}`}>{d}</Link>)}
          </div>
        )}
      </div>
      {trust && <TrustReviewView review={trust.review} preview={trust.preview} />}
      <Fold title="Rút kinh nghiệm" summary={`${report.notes.length} ghi chú`}>
        <ul className="list-disc space-y-1 pl-5 text-sm">{report.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
      </Fold>
      {reviews && <Reviews data={reviews} poorOnly={poorOnly} listOpen={listOpen} />}
      {basket && <Basket b={basket} />}
      {report.markets.map((m) => <Market key={m.market} m={m} />)}
      {report.exits.length > 0 && (
        <Fold title="So sánh cách thoát lệnh" summary={`${report.exits.length} cách thoát chạy ẩn`}>
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr><Th left>Thị trường</Th><Th left>Cách thoát (chạy ẩn)</Th><Th>Lệnh</Th><Th>Winrate</Th><Th>TB / lệnh</Th><Th>Cách đang dùng</Th></tr></thead>
            <tbody>{report.exits.map((e) => (
              <tr key={e.market + e.exit} className="border-t border-line">
                <td className="px-3 py-2 text-left">{e.market}</td><td className="px-3 py-2 text-left">{e.exit}</td>
                <Td>{e.n}</Td><Td>{pct(e.win)}</Td><Td><span className={tone(e.avgR)}>{fR(e.avgR)}</span></Td>
                <Td muted>{pct(e.liveWin)} · {fR(e.liveAvgR)}</Td>
              </tr>))}</tbody>
          </table></div>
        </Fold>
      )}
    </div>
  );
}
