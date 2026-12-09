# HL Signals — giai đoạn 1

Theo dõi vị thế của top trader Hyperliquid theo thời gian thực và tổng hợp long/short theo từng coin.

## Chạy

Cần 2 tiến trình, mở 2 terminal:

```powershell
npm run worker
```

```powershell
npm run dev
```

Mở http://localhost:3000 (hoặc cổng mà `npm run dev` in ra).

## Cách hoạt động

- **worker/** — tiến trình Node chạy 24/7:
  - Mỗi 6 giờ tải leaderboard (~47K ví), lọc: lãi tháng này và lãi tổng, ROI > 0, tài khoản ≥ $50K,
    bỏ ví volume/tài khoản > 200 lần (bot market maker). Chấm điểm = 35% ROI 30d + 25% PnL 30d
    + 25% PnL all-time + 15% ROI 7d (theo percentile), lấy top 200.
  - Gọi `clearinghouseState` lần lượt từng ví, cách nhau 180ms trở lên (tự giãn khi bị giới hạn);
    một vòng gồm cả sổ crypto lẫn cổ phiếu hiện mất ~80–100s.
  - So với lần quét trước để ghi sự kiện: mở / đóng / thêm / giảm / đảo vị thế (bỏ qua thay đổi < $500).
  - Mỗi phút lưu snapshot đồng thuận từng coin (giữ 30 ngày).
- **Cổ phiếu Mỹ:** Hyperliquid liệt kê cổ phiếu, chỉ số, hàng hoá trên sàn con `xyz` (mã dạng `xyz:NVDA`).
  Worker quét thêm sổ xyz của mỗi trader: người đang có vị thế cổ phiếu được quét mỗi vòng, người khác 10 phút/lần.
  Worker cũng nghe luồng giao dịch realtime của mọi mã xyz để tìm ví đang giao dịch cổ phiếu; ví nào qua cùng bộ lọc
  leaderboard thì được thêm vào (tối đa `HL_STOCK_N` = 80, đánh dấu "S"/"stocks"), cập nhật mỗi 30 phút.
- **Tốc độ gọi API tự điều chỉnh:** gặp lỗi 429 thì giãn khoảng cách thêm 25%, vòng nào êm thì rút lại 5%.
- **data/hl.db** — SQLite (node:sqlite có sẵn trong Node 22+). Web chỉ đọc.
- **app/** — Next.js. Các trang tự làm mới mỗi 10s qua `/api/*`.

## Weighted consensus

`(Σ điểm trader đang long − Σ điểm trader đang short) / Σ điểm` trong khoảng −100 … +100.
Nhãn: |x| ≥ 60 "Strong", ≥ 30 "Leaning", còn lại "Mixed"; dưới 3 trader thì không kết luận.

## Biến môi trường (tuỳ chọn)

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `HL_TOP_N` | 200 | Số ví theo dõi |
| `HL_MIN_AV` | 50000 | Tài khoản tối thiểu (USD) |
| `HL_MAX_TURNOVER` | 200 | Volume 30d / tài khoản tối đa |
| `HL_STOCK_N` | 80 | Số ví chuyên cổ phiếu thêm vào |
| `HL_REQUEST_GAP_MS` | 180 | Khoảng cách tối thiểu giữa các request |
| `HL_DB_PATH` | data/hl.db | File database |

## Logo và màu mã

`npm run logos` tải logo SVG của từng coin/cổ phiếu từ Hyperliquid vào `public/coins/` và tính màu chữ theo màu chính của logo (làm tối lại nếu cần để đọc rõ trên nền trắng) vào `lib/coin-colors.json`. Chạy lại khi có mã mới; file đã có sẽ được bỏ qua.

## Tài khoản

Trang `/login` (đăng nhập) và `/login#signup` (tạo tài khoản). Tài khoản lưu ở `data/users.db` (tách khỏi dữ liệu thị trường); mật khẩu băm bằng scrypt, đăng nhập giữ bằng cookie httpOnly 30 ngày. Mỗi tài khoản mới có 14 ngày dùng thử (chưa khoá tính năng). Trang `/terms` hiện là **bản nháp** — cần thay bằng văn bản pháp lý thật trước khi ra mắt.

### Đăng nhập bằng Google

Tạo OAuth client (Web application) trong Google Cloud console, thêm Authorized redirect URI `http://localhost:3210/api/auth/google/callback` (và domain thật sau này), rồi chép `.env.example` thành `.env.local` và điền `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. Khởi động lại `npm run dev`. Tài khoản Google có email trùng với tài khoản email/mật khẩu sẵn có sẽ được gộp làm một.

## Deploy (Railway)

`npm start` chạy `scripts/serve.mjs`: web và worker chạy chung một container (vì dùng chung file SQLite), worker tự khởi động lại nếu bị dừng.

- **Volume:** gắn một Volume vào service, mount path `/app/data`. Không có volume thì mỗi lần deploy là mất hết dữ liệu và tài khoản.
- **Node:** cần Node 24+ (đặt trong `engines`).
- **Google:** thêm biến `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` trong Variables, và redirect URI `https://<domain>/api/auth/google/callback` trên Google Cloud.
