import Link from "next/link";
import { Td, Th } from "@/components/ui";
import type { DailyReport, MarketReport, Stats } from "@/worker/daily-report";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const fR = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}R`;
const tone = (x: number) => (x > 0 ? "text-long" : x < 0 ? "text-short" : "text-muted");
const OUTCOMES: Record<string, string> = { hit_target: "Chạm mục tiêu", locked_profit: "Khóa lời", hit_stop: "Cắt lỗ", expired: "Hết hạn", closed_early: "Đóng sớm", basket_tp: "Chốt lời cả giỏ" };

function StatLine({ s }: { s: Stats }) {
  if (!s.n) return <span className="text-muted">—</span>;
  return <span>{s.n} lệnh · {pct(s.win)} · <span className={tone(s.avgR)}>{fR(s.avgR)}</span>/lệnh · tổng <span className={tone(s.totalR)}>{fR(s.totalR)}</span></span>;
}

function Market({ m }: { m: MarketReport }) {
  const name = m.market === "crypto" ? "Crypto" : "Stocks";
  return (
    <section className="card space-y-5 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl font-bold">{name}</h2>
        <span className="text-xs text-muted">{m.open} lệnh đang mở · {m.withContext}/{m.all.n} lệnh có dữ liệu bối cảnh</span>
      </div>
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
        <h3 className="mb-2 font-semibold">Gợi ý bộ lọc <span className="text-xs font-normal text-muted">(chỉ gợi ý; quy tắc chỉ đổi khi bạn duyệt)</span></h3>
        {m.suggestions.length ? (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {m.suggestions.map((s) => (
              <li key={s.feature + s.value}>{s.text} <span className="text-xs text-muted">Nửa đầu {fR(s.afterFirstHalf.avgR)}, nửa sau {fR(s.afterSecondHalf.avgR)}.</span></li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">Chưa có bộ lọc nào giúp ích ở cả hai nửa dữ liệu.</p>}
      </div>

      <div className="overflow-x-auto">
        <h3 className="mb-2 font-semibold">Theo nhóm</h3>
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
    </section>
  );
}

function Box({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="rounded-xl border border-line p-3"><div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{label}</div>{children}</div>;
}

export function ReportView({ report, days, preview }: { report: DailyReport | null; days: string[]; preview: boolean }) {
  if (!report) return <p className="text-sm text-muted">Chưa có dữ liệu.</p>;
  return (
    <div className="space-y-6">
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
      <section className="card p-5">
        <h2 className="mb-2 font-semibold">Rút kinh nghiệm</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm">{report.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
      </section>
      {report.markets.map((m) => <Market key={m.market} m={m} />)}
      {report.exits.length > 0 && (
        <section className="card overflow-x-auto p-5">
          <h2 className="mb-2 font-semibold">So sánh cách thoát lệnh (trên cùng các lệnh đã đóng)</h2>
          <table className="w-full text-sm">
            <thead><tr><Th left>Thị trường</Th><Th left>Cách thoát (chạy ẩn)</Th><Th>Lệnh</Th><Th>Winrate</Th><Th>TB / lệnh</Th><Th>Cách đang dùng</Th></tr></thead>
            <tbody>{report.exits.map((e) => (
              <tr key={e.market + e.exit} className="border-t border-line">
                <td className="px-3 py-2 text-left">{e.market}</td><td className="px-3 py-2 text-left">{e.exit}</td>
                <Td>{e.n}</Td><Td>{pct(e.win)}</Td><Td><span className={tone(e.avgR)}>{fR(e.avgR)}</span></Td>
                <Td muted>{pct(e.liveWin)} · {fR(e.liveAvgR)}</Td>
              </tr>))}</tbody>
          </table>
        </section>
      )}
    </div>
  );
}
