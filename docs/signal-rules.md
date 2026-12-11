# Bộ quy tắc phát tín hiệu của OtterSpeed

> **Tài liệu cốt lõi của sản phẩm.** Người dùng trả tiền vì tin vào các tín hiệu này. Mỗi lần đổi một ngưỡng
> hay một điều kiện thì cập nhật file này **trong cùng commit**, và ghi vào [Nhật ký thay đổi](#nhật-ký-thay-đổi)
> lý do cùng số liệu backtest đã dùng để quyết định.

Khi tài liệu và code khác nhau, **code là chuẩn**:

| Phần | File | Hằng số |
|---|---|---|
| Chọn trader | `worker/index.ts` | `TOP_N`, `STOCK_N`, `MIN_ACCOUNT_VALUE`, `MAX_TURNOVER` |
| Điểm trader | `worker/trader-score.ts` | `MIN_TRADES`, `CONFIDENT_TRADES`, các trọng số trong `rerank()` |
| Signals (đồng thuận) | `worker/signals.ts` | `LIVE_PARAMS`, `step()` |
| Alerts (Defended dip) | `worker/setups.ts`, `worker/setups-live.ts` | `LIVE_SETUP_PARAMS`, `MAX_OPEN_RR` |

Worker và backtest dùng **chung** các hàm quy tắc trên, nên kết quả backtest phản ánh đúng những gì chạy live.

---

## Bước 0: Chọn trader để theo dõi (dùng chung cho mọi tín hiệu)

Trader lấy từ leaderboard của Hyperliquid và phải đạt **tất cả** các điều kiện sau:

- [ ] Tài khoản có ít nhất **$50.000**.
- [ ] Đang **lời** cả tháng này lẫn từ trước đến nay, tính cả theo số tiền (PnL) và theo % (ROI).
- [ ] Không phải bot: khối lượng giao dịch trong tháng **≤ 200 lần** số vốn.
- [ ] Hệ thống theo dõi **200 trader crypto** và **80 trader stocks** (các trader từng giữ mã `xyz:` trong 7 ngày gần nhất).

### Điểm trader (0–100)

Điểm tính từ **cách** trader giao dịch, không tính theo khối lượng hay số tiền, vì khối lượng chỉ cho biết ai là cá voi chứ không cho biết ai giỏi. Mỗi trader được chấm từ lịch sử lệnh 30 ngày (`userFills`). Một "lệnh" là một lần thoát vị thế; các lệnh đóng trên cùng một mã cách nhau dưới 1 giờ được gộp làm một.

| Thành phần | Trọng số | Cách đo |
|---|---|---|
| Thâm niên | 25% | ½ × thứ hạng tuổi tài khoản + ½ × tỉ lệ số ngày có giao dịch trong 30 ngày |
| Số lệnh × tỉ lệ thắng | 35% | tỉ lệ thắng đã làm mượt (thắng+1)/(lệnh+2) × hệ số theo số lệnh (đủ ở 50 lệnh) |
| Đa dạng mã | 20% | số mã hiệu dụng, tức exp(entropy) của phân bố lệnh theo mã |
| Thời gian giữ lệnh | 20% | tỉ lệ lệnh đóng trong **≤ 3 ngày** |

- Điểm cuối là **thứ hạng** của tổng có trọng số, so trong nhóm trader có **≥ 10 lệnh**, rồi nhân với min(1, số lệnh / 20).
- Dưới 10 lệnh thì điểm tối đa là **49**. Ví dụ: 2 lệnh chỉ được khoảng 3 điểm. Phải có từ 20 lệnh trở lên mới đạt điểm tối đa.
- Điểm này là **trọng số** của từng trader khi tính đồng thuận. Trader chưa được chấm tạm dùng ½ × điểm leaderboard cũ.
- Mỗi trader được chấm lại sau 3 ngày. Mỗi vòng quét chấm 1 trader.

---

## Loại 1: Signals (đồng thuận), trang Signals

**Đồng thuận** = (tổng điểm phe Long − tổng điểm phe Short) / tổng điểm, giá trị từ −1 đến +1.

### Mở signal: đủ cả 3 điều kiện
- [ ] Số trader đang giữ mã: **≥ 8** với crypto, **≥ 5** với stocks.
- [ ] |Đồng thuận| **≥ 0.5**. Signal đi theo chiều của đồng thuận.
- [ ] Có giá thị trường hợp lệ.

### Đóng signal: chỉ cần 1 điều kiện
- Số trader còn lại < 60% mức tối thiểu ("traders left").
- Đồng thuận **đảo chiều** ("flipped").
- |Đồng thuận| < **0.2** ("consensus faded").

### Chấm kết quả
Lời/lỗ theo chiều signal tại các mốc **1h, 4h, 24h** sau khi mở, cùng kết quả lúc đóng.

### Gói Free
Chỉ thấy **30%** số signal mạnh nhất của mỗi thị trường, và **trễ 1 giờ**.

---

## ★ + giá xác nhận 4h (`star:crypto:v1`): chạy ẨN, chỉ crypto

Code: `STAR_RULE` trong `worker/fresh-rules.ts`. Ghi vào bảng `setups`, không hiện trên Alerts. Xem kết quả bằng `npm run fresh:report`.
- [ ] Trader có điểm **≥ 90** vừa mở hoặc đảo lệnh crypto (dòng ★ mới trong Watching).
- [ ] Giá đã chạy **theo chiều lệnh đó trong 4 giờ qua**.
- Chốt lời +0.5 / cắt lỗ −0.5 × biến động ngày, giữ tối đa 72h. Mỗi mã 1 lệnh, nghỉ 12h giữa hai lần vào.
- Backtest: đúng 73% (vào ngẫu nhiên với cùng mức chốt lời/cắt lỗ chỉ đúng khoảng 49%), nhưng chỉ có 22 lệnh, hai nửa dữ liệu lần lượt 82% / 64%. Chỉ bật cho người dùng nếu live giữ được ≥ 70%.

## Cách thoát lệnh Alerts (từ 10/12/2026)

R = khoảng cắt lỗ ban đầu (1 lần biến động ngày).
- **Stocks:** chốt **toàn bộ ở +0.5R**, cắt lỗ −1R, không giới hạn thời gian (72 giờ cho tới 11/12/2026).
- **Crypto: khóa lời bậc thang, không giới hạn thời gian.**
  - Cắt lỗ −1R, không có mục tiêu chốt cố định.
  - Đạt +1R thì dời cắt lỗ lên **+0.5R**, đạt +1.5R thì lên +1R, đạt +2R thì lên +1.5R… (mỗi bậc 0.5R).
  - Lệnh chỉ đóng khi chạm cắt lỗ. Nếu cắt lỗ lúc đó đã ở vùng lời, kết quả ghi là "Profit locked".
  - Trên trang Alerts, cột STOP là mức cắt lỗ hiện tại, cột TARGET là giá mà ở đó cắt lỗ sẽ được dời lên bậc tiếp theo.
  - Backtest 10 ngày: tổng lời crypto +14.9R so với +7.8R khi chốt ở +0.5R. Nhưng toàn bộ phần lời thêm đến từ giai đoạn có xu hướng mạnh; ở giai đoạn đi ngang, bậc thang thua (−0.40R/lệnh, đúng 33%). Winrate sẽ thấp hơn trước (khoảng 60%), đổi lại có lệnh lời lớn.
- **Chốt lời cả giỏ: ĐÃ TẮT từ 11/12/2026** (`BASKET_R = 0`), để thử chốt riêng: mỗi lệnh tự thoát theo bậc thang (crypto) hoặc +0.5R / −1R (stocks). Mục "Chốt rổ hay chốt riêng" trên Report tiếp tục so các mức rổ trên lệnh thật. Mô tả khi còn bật (10–11/12/2026): cứ 10 giây cộng lời/lỗ theo R của mọi lệnh Alerts đang mở (crypto và stocks chung một giỏ; quy tắc ★ chạy ẩn không tính). Tổng **≥ +3R** thì đóng toàn bộ theo giá hiện tại, kết quả "Basket take-profit". Mã bị đóng kiểu này **không phải nghỉ**: đủ điều kiện vào lệnh là vào lại ngay (lệnh đóng theo cách thường vẫn nghỉ 12 giờ). Hằng số `BASKET_R` trong `worker/fresh-rules.ts`.
  - Chạy ẩn `no_basket` theo dõi tiếp các lệnh đó với cách thoát cũ, để báo cáo hằng ngày so: chốt giỏ thu được bao nhiêu R so với để tự chạy.

## So sánh cách thoát lệnh: chạy ẨN cho lệnh Alerts

Code: `worker/exit-shadow.ts`, bảng `setup_exits`. Xem kết quả bằng `npm run fresh:report`. Lệnh hiện cho người dùng **vẫn giữ** cách thoát cũ: chốt lời +0.5R, cắt lỗ −1R, giữ tối đa 72h.

Mỗi lệnh Alerts mới (từ 10/12/2026) được theo dõi thêm theo 2 cách (với crypto, bậc thang có giới hạn 72h, để so với bản không giới hạn đang chạy thật) (R = khoảng cắt lỗ):
- **Bậc thang (`ladder`):** không đặt mục tiêu chốt lời. Đạt +1R thì khóa +0.5R, đạt +1.5R thì khóa +1R, đạt +2R thì khóa +1.5R… (mỗi bậc 0.5R). Giữ tối đa 72h.
- **Chốt nửa + bậc thang (`half_ladder`):** chốt một nửa ở +0.5R và dời cắt lỗ phần còn lại về hoà vốn, rồi chạy bậc thang như trên.
- Backtest 10 ngày: bậc thang gấp đôi lời crypto khi có xu hướng mạnh, nhưng thua ở giai đoạn đi ngang; với stocks thì kém hơn. Cần dữ liệu live để quyết.

## Điểm Trust (chất lượng điểm vào lệnh): chạy ẨN, chưa dùng cho Alerts

Code: `worker/trust.ts`, bảng `trader_trades`, cột `traders.trust` / `trust_n`. Xem ở trang Traders (cột Trust) và trong chú thích khi rê chuột vào dòng ★.
- Mỗi lệnh **mở mới hoặc đảo chiều** mà worker thấy lúc diễn ra được theo dõi trong 72 giờ, hoặc tới khi trader đóng hay đảo lệnh. Đơn vị đo là biến động ngày của mã.
  - **Vào đẹp (+1):** giá đi đúng chiều ≥ 1 lần trước khi ngược 0.5 lần (lời/rủi ro ≥ 2), và đang lời sau 1 giờ.
  - **Vào tệ (−1):** giá ngược ≥ 1 lần trước khi đi đúng chiều được 0.5 lần.
  - Còn lại: 0.
- Trust = (số lệnh đẹp − số lệnh tệ) trong 30 ngày, lệnh mới nặng ký hơn (giảm một nửa sau 15 ngày). Kéo về mức trung bình bằng 5 lệnh ảo. Thang 0–100, 50 là trung bình.
- Bỏ qua lệnh có giá vào cách giá hiện tại quá 0.5 lần biến động ngày (vị thế cũ, không phải lệnh mới).
- **Backtest (10 ngày):** Trust ở nửa đầu **không dự báo được** nửa sau (tương quan ≈ 0; nhóm Trust cao còn vào lệnh tệ hơn). Vì vậy chỉ gom dữ liệu live. Chỉ đưa vào Alerts khi dữ liệu live cho thấy Trust giữ được qua thời gian.

## "Defended dip" (mua rẻ hơn cá mập): chạy ẨN từ 10/12/2026, không còn hiện trên Alerts

Ý tưởng: khi phần lớn top trader **đang lỗ nhưng vẫn giữ lệnh**, thị trường đang bán cho mình giá tốt hơn giá họ đã vào. Hệ thống không vào ngay. Nó chờ xem họ **bảo vệ lệnh** và chờ giá **ngừng chạy ngược**.

| Tham số | Crypto | Stocks |
|---|---|---|
| Số trader tối thiểu cùng phe | 5 | 3 |
| Đồng thuận tối thiểu | 0.5 | 0.5 |
| Giá đi ngược giá vào TB của đám đông | ≥ 0.25 × biến động ngày | ≥ 0.25 × biến động ngày |
| Tỉ lệ trader đang lỗ | ≥ 50% | ≥ 50% |
| R:R tối thiểu | 1.5 | 1.5 |
| Mục tiêu tối đa | 3R | 2.5R |

### ① Watching (đang theo dõi): đủ cả 4 điều kiện
- [ ] Đủ số trader cùng phe và đồng thuận ≥ 0.5.
- [ ] Giá đã đi ngược giá vào trung bình (theo khối lượng) của đám đông ít nhất 0.25 × biến động ngày.
- [ ] Đủ tỉ lệ trader đang lỗ, tính trên những người biết được giá vào.
- [ ] Đám đông **không tháo chạy**. Tháo chạy nghĩa là số người cắt lệnh > số người gồng thêm, **và** tổng vị thế giảm > 25%.

### ② Entry (báo điểm vào): đủ cả 3 điều kiện
- [ ] **Bảo vệ lệnh** trong 6 giờ gần nhất: có ≥ 1 người gồng thêm, số người gồng thêm ≥ số người cắt, và tổng vị thế giảm không quá 10%.
- [ ] **Thời điểm**, một trong hai:
  - giá **ngừng tạo đáy/đỉnh mới** ít nhất **2 giờ**; hoặc
  - **hợp lưu**: giá **vừa tạo** đáy (khi BUY) hoặc đỉnh (khi SELL) trong giờ vừa qua.
- [ ] **R:R ≥ 1.5**. Kế hoạch lệnh như sau:
  - **Vùng vào**: từ giá hiện tại đến giá trung bình của các lệnh gồng thêm gần đây.
  - **Cắt lỗ**: ngoài đáy/đỉnh của 12 giờ gần nhất, cộng thêm khoảng đệm 0.25 × biến động ngày.
  - **Mục tiêu**: đi được 85% quãng đường từ giá hiện tại về giá hoà vốn của đám đông, và không vượt quá mức R tối đa.

### Bỏ theo dõi khi
- Đám đông rời đi: còn < 60% số trader tối thiểu.
- Đám đông tháo chạy.
- Giá đã hồi về giá vào của đám đông.
- Quá **24 giờ** mà chưa có điểm vào.

### Kết thúc lệnh
- Chạm **mục tiêu** (hit_target), hoặc chạm **cắt lỗ** (hit_stop).
- Lệnh đang mở có R:R > **3** thì đóng ở giá thị trường, ghi là **Closed** (closed_early).

### ★ Top trader
Trader có điểm **≥ 90** mở lệnh mới hoặc đảo chiều lệnh: mã đó vào Watching trong **24 giờ**, gắn nhãn ★ TOP TRADER. Theo dõi kết thúc khi họ đóng lệnh hoặc đổi chiều. Tính năng chỉ bật khi đã chấm đủ **100 trader**.

### Gói Free
Thấy **2** điểm vào mới nhất, đầy đủ thông tin; phần còn lại bị khoá. Không có thông báo. Watchlist tối đa 3 mã.

---

## Alerts: "Fresh agreement" (đang hiện cho người dùng từ 10/12/2026)

Code: `worker/fresh-rules.ts` (`FRESH_RULES`). Lệnh ghi vào bảng `setups` (`params_id` = `fresh:crypto:v1` / `fresh:stocks:v1`), trang Alerts đọc trực tiếp. Xem kết quả bằng `npm run fresh:report`.
Dữ liệu Alerts cũ đã được xoá khi chuyển sang bộ này (10/12/2026); chỉ những lệnh mở **sau** thời điểm reset mới được tính là "vừa mở". Signals không bị ảnh hưởng.

| | Crypto (`fresh:crypto:v1`) | Stocks (`fresh:stocks:v1`) |
|---|---|---|
| Trader được tính | chỉ **top 25% điểm cao** | tất cả |
| Số trader đang giữ mã | ≥ 8 | ≥ 3 |
| Đồng thuận có trọng số | ≥ 0.5 | ≥ 0.5 |
| "Lệnh mới" cùng chiều | ≥ 2 trader mở hoặc đảo lệnh trong **12h** qua, nhóm này đồng thuận **≥ 0.9** cùng chiều (gần như tất cả cùng một phía) | ≥ 2 trader trong 24h qua, nhóm này đồng thuận **≥ 0.5** cùng chiều |
| Số lệnh cùng chiều mở cùng lúc | tối đa **8** | không giới hạn |
| Cách vào | vào ngay (chờ giá rẻ hơn: **tạm tắt**) | vào ngay |
| Chiều lệnh | **chỉ Short** (từ 11/12/2026); tín hiệu Long chỉ hiện ở Watching Pro Trade | cả hai |
| Chốt lời / cắt lỗ | +0.5 / −1 × biến động ngày | +0.5 / −1 × biến động ngày |
| Giữ tối đa | không giới hạn (bậc thang) | không giới hạn (72h cho tới 11/12) |

- Mỗi mã chỉ mở 1 lệnh tại một thời điểm cho mỗi bộ quy tắc, và không mở lại trong vòng 12 giờ kể từ lệnh trước.
- **Crypto chờ giá rẻ hơn trader: TẠM TẮT (10/12/2026)**, chủ sản phẩm đang xem xét thêm. Code còn giữ (`dip` trong `FRESH_RULES`); lệnh đang chờ lúc tắt được bỏ với outcome `dip_off`. Mô tả khi bật: Khi đủ điều kiện, chưa vào ngay mà chuyển sang Watching Pro Trade ("WAIT PRICE"):
  - Giá chờ = giá vào trung bình (theo điểm) của nhóm trader vừa mở cùng chiều, lùi thêm **0.25 × biến động ngày** theo hướng bất lợi cho họ.
  - Giá chạm giá chờ trong **12 giờ** thì vào lệnh; cắt lỗ và bậc thang tính từ giá vào này.
  - Nếu trader đã lời **0.5 × biến động ngày** trước đó, hoặc hết 12 giờ, thì bỏ (state `dropped`, outcome `trader_profit` / `no_dip`), mã đó nghỉ 12 giờ. Nếu lúc có tín hiệu họ đã lời quá mức đó thì không chờ luôn.
  - Người dùng free thấy mã đang chờ nhưng không thấy giá chờ.
  - Backtest 30/11–10/12 (giữ 24h): vào ngay +4.89%/lệnh trên 20 lệnh; chờ 0.25 vol +6.45%/lệnh nhưng chỉ khớp 10/24 tín hiệu. Chờ sâu hơn (0.5–1 vol) gần như không khớp. Mẫu rất nhỏ (5 lệnh mỗi nửa): áp dụng live theo quyết định của chủ sản phẩm, theo dõi trong báo cáo hằng ngày.
- **Siết lại ngày 10/12/2026.** Trước đó crypto chỉ cần nhóm "vừa mở" trong 24h nghiêng về một phía, và không giới hạn số lệnh cùng chiều (ở máy: 17 lệnh Short trên 17 mã trong 2 giờ, 12 lệnh chỉ có đúng 2 trader vừa mở). Backtest 30/11–10/12, giữ 24h, so với thị trường, chia hai nửa:
  - Crypto cũ: 5.1 lệnh/ngày, đúng 88% / 40%, hơn thị trường −0.44% / +0.42% (không có lợi thế).
  - Crypto mới (12h, đồng thuận ≥ 0.9): 2.0 lệnh/ngày, đúng 100% / 67%, hơn thị trường +1.12% / +2.12%.
  - Tăng số trader vừa mở lên 3–4, chỉ tính trader top, hay đòi giá đã chạy đúng hướng đều **không** giúp.
  - Stocks cũ: +0.56% / +2.28%; mới (đồng thuận nhóm vừa mở ≥ 0.5): +1.40% / +1.96%, 3.3 lệnh/ngày.
  - Mẫu nhỏ (8–13 lần cược mỗi nửa, 10 ngày): cần xác nhận bằng kết quả live. Giới hạn 8 lệnh cùng chiều (ban đầu 5, nâng lên 8 ngày 10/12) là quy tắc kiểm soát rủi ro, chưa backtest.
- ★ Top trader (điểm ≥ 90 mở lệnh → Watching 24h) vẫn giữ nguyên.
- Backtest 10 ngày: crypto đúng 100% / 76% ở hai nửa dữ liệu (cao hơn vào lệnh ngẫu nhiên khoảng 22 điểm %); stocks đúng 83% / 79% (cao hơn khoảng 12 điểm %).
- **Theo dõi:** nếu sau khoảng 25 lệnh live mà tỉ lệ đúng dưới 70% hoặc lời trung bình âm, cần xem lại quy tắc.

## Đo độ tin cậy

Cách đo bắt buộc trước khi đổi bất kỳ quy tắc nào:

1. **Trừ biến động chung của thị trường.** Ví dụ: cả thị trường giảm 5% thì một signal SHORT giảm 5% không chứng tỏ được gì. Phải so với mức trung bình của cả thị trường trong cùng thời điểm.
2. **Gộp các signal cùng giờ, cùng chiều thành một lần cược.** 30 mã cùng SHORT một lúc thực chất chỉ là một lần cược vào thị trường.
3. **Chỉ số t ≥ 2** thì kết quả mới không phải may rủi. Cần ít nhất khoảng 20 lần cược độc lập.
4. Backtest **thiên về lạc quan**, vì trader được chọn theo thành tích gần đây. Kết quả live mới là thước đo cuối cùng.

Công cụ: `npm run backtest` (lấy dữ liệu và replay); thêm `-- --no-fetch` để chỉ replay. Kết quả đang lưu ở `backtest-report.md`.

### Hiện trạng (10/12/2026)
- **Signals crypto**: có lợi thế thật nhưng nhỏ, khoảng +1–2% mỗi signal sau khi trừ biến động thị trường (t ≈ 2). Lúc này mọi signal crypto đều là SHORT.
- **Signals stocks**: chưa có lợi thế rõ (t ≈ 1.3).
- **Đang thử**: thêm điều kiện "giá đã đi đúng hướng signal so với thị trường trong 4 giờ qua". Trên dữ liệu 2–9/12: crypto t ≈ 3.2 sau 4h. Chưa áp dụng live.

### Báo cáo Alerts hằng ngày (từ 10/12/2026)
- Mỗi sáng **07:15 (giờ VN)**, worker phân tích toàn bộ lệnh Alerts đã đóng (`worker/daily-report.ts`) và lưu vào bảng `daily_reports`. Xem ở trang admin **/app/report**.
- Mỗi lệnh mới lưu **bối cảnh lúc vào** (cột `setups.ctx`): giờ VN, BTC và mã đó chạy 4h/24h, độ biến động, funding, số trader, mức đồng thuận, số lệnh mới, điểm và Trust trung bình. Lệnh cũ không có bối cảnh.
- Báo cáo gồm: winrate và R so với backtest, chuỗi thua, sụt vốn, lệnh thua từng lời bao nhiêu trước khi quay đầu, lệnh thắng bị kéo ngược bao xa, kết quả theo từng nhóm, so sánh cách thoát chạy ẩn.
- **Gợi ý bộ lọc** chỉ hiện khi bỏ nhóm đó giúp ích ở **cả hai nửa** dữ liệu, loại ít nhất 5 lệnh và giữ ít nhất 60% số lệnh. Nhóm chỉ bị đánh dấu yếu khi có ít nhất 10 lệnh.
- **Không tự đổi quy tắc.** Mỗi gợi ý cần chủ sản phẩm duyệt và backtest lại.

---

## Đánh giá từng lệnh vào (worker/entry-review.ts)

- Worker chấm mỗi lệnh Alerts đã đóng một lần (cột `setups.review`), sớm nhất 4 giờ sau khi vào để thấy phản ứng của trader. Lệnh cũ được chấm lại khi tính năng chạy lần đầu.
- **Kết luận:** Kém khi đóng ở R ≤ 0; Tạm được khi lời nhưng từng bị kéo ngược ≥ 0.7R, hoặc từng lời ≥ 1R mà đóng dưới 40% mức đó; còn lại là Hiệu quả.
- **Lý do vào chưa hợp lý** (một lệnh có thể có nhiều lý do; thiếu dữ liệu thì ghi "không đủ dữ liệu"):
  - Đuổi giá: mã đã chạy theo chiều lệnh hơn 0.75 × biến động ngày trong 4h trước khi vào.
  - Vào sát đỉnh/đáy 24h: Long ở ≥ 85% biên độ 24h, Short ở ≤ 15%.
  - Ngược BTC: BTC 24h đi ngược chiều lệnh hơn 0.5% (không xét BTC và stocks).
  - Đồng thuận mỏng: ≤ 2 trader vừa mở, hoặc đồng thuận dưới 60%.
  - Biến động cao: biến động ngày thuộc 25% cao nhất của các lệnh cùng thị trường.
  - Đám đông bỏ chạy: trong 4h sau khi vào, ≥ 2 trader được theo dõi cắt lệnh cùng chiều và tổng khối lượng cắt lớn hơn 2 lần khối lượng thêm. Xét mọi trader được theo dõi ở mã đó, vì lệnh không lưu danh sách trader dẫn tín hiệu.
  - Bị kéo ngược ngay: lỗ ≥ 0.7R trong giờ đầu.
- **Nên tránh:** với mỗi lý do (và khung giờ vào), so lệnh có với lệnh không có. Chỉ đánh dấu khi có ≥ 10 lệnh và R trung bình kém hơn ít nhất 0.1R ở cả tổng lẫn hai nửa dữ liệu. Chỉ là gợi ý; quy tắc chỉ đổi khi chủ sản phẩm duyệt.

## Chốt rổ hay chốt riêng (worker/basket-study.ts)

- Trang Report chạy lại các lệnh Alerts thật trên đường giá 15 phút với: chốt riêng (mỗi lệnh theo cách thoát của nó: crypto bậc thang khóa lời, stocks +0.5R / −1R) và chốt rổ ở +2, +3, +4, +5, +6, +8R.
- Lệnh còn đang chạy tính theo giá hiện tại. Không mô phỏng các lệnh vào lại sau khi chốt rổ.
- Gợi ý đổi ngưỡng chỉ hiện khi một mức tốt hơn mức đang dùng ở cả hai nửa dữ liệu, sụt tối đa không tệ hơn, và đã có ≥ 3 lần chốt rổ. Không tự đổi ngưỡng.

## Nhật ký thay đổi

| Ngày | Thay đổi | Lý do / số liệu |
|---|---|---|
| 2026-12-11 | **Crypto chỉ vào Short.** Tín hiệu Long đủ điều kiện vẫn hiện ở Watching Pro Trade ("WATCH LONG · no entry"), tự biến mất khi tín hiệu hết; không vào lệnh, không tính nghỉ 12 giờ | Chủ sản phẩm thấy các lệnh Long cho kết quả xấu. Lưu ý: 10 ngày dữ liệu là thị trường giảm, nên Short được lợi; số liệu ở máy không có lệnh Long crypto nào |
| 2026-12-11 | Stocks: **bỏ giới hạn 72 giờ**, lệnh chỉ đóng khi chạm +0.5R hoặc −1R | Theo quyết định của chủ sản phẩm, để thử |
| 2026-12-11 | **Tắt chốt rổ**, chuyển sang chốt riêng từng lệnh (`BASKET_R` 3 → 0) | Theo quyết định của chủ sản phẩm, để thử; backtest 1–10/12 chốt riêng +20.6R so với rổ +3R +17.0R |
| 2026-12-11 | Report thêm mục **Chốt rổ hay chốt riêng** (worker/basket-study.ts) | Backtest 1–10/12: chốt riêng +20.6R, rổ +3R +17.0R, rổ +8R +22.6R, mẫu 1–3 lần chốt rổ; theo dõi trên lệnh thật trước khi đổi ngưỡng |
| 2026-12-11 | **Đánh giá từng lệnh vào** (trang Report): mỗi lệnh đóng được chấm Hiệu quả / Tạm được / Kém kèm lý do vào chưa hợp lý; lý do kém nhất quán được đánh dấu Nên tránh. Trang Report thu gọn, bấm để mở | Theo yêu cầu của chủ sản phẩm: rút kinh nghiệm để tránh các kiểu vào lệnh xấu |
| 2026-12-10 | Crypto: tối đa 8 lệnh cùng chiều (thay vì 5) | Chủ sản phẩm quyết định |
| 2026-12-10 | Tạm tắt bước chờ giá rẻ hơn trader; crypto vào lệnh ngay khi đủ điều kiện | Chủ sản phẩm muốn xem xét thêm |
| 2026-12-10 | **Crypto chờ giá rẻ hơn trader**: giá chờ = giá vào của nhóm trader vừa mở lùi 0.25 vol, chờ tối đa 12h, bỏ nếu họ đã lời 0.5 vol | Theo quyết định của chủ sản phẩm; backtest lời/lệnh +4.9% → +6.5% nhưng chỉ khớp khoảng một nửa tín hiệu, mẫu nhỏ |
| 2026-12-10 | **Siết điều kiện vào lệnh Alerts.** Crypto: "vừa mở" trong 12h (thay vì 24h), nhóm vừa mở đồng thuận ≥ 0.9, tối đa 5 lệnh cùng chiều. Stocks: nhóm vừa mở đồng thuận ≥ 0.5 | Quy tắc crypto cũ không hơn thị trường trong backtest (−0.44% / +0.42%); bản mới +1.12% / +2.12%, số lệnh giảm khoảng một nửa |
| 2026-12-10 | **Chốt lời cả giỏ** khi tổng lệnh Alerts đang mở ≥ +3R; mã bị chốt giỏ không phải nghỉ, đủ điều kiện là vào lại. Worker quản lý lệnh Alerts mỗi 10 giây bằng giá từ luồng giao dịch real-time | Theo quyết định của chủ sản phẩm; chưa backtest, đang so sánh ẩn với `no_basket` |
| 2026-12-10 | Thêm báo cáo Alerts hằng ngày (07:15 giờ VN, trang /app/report) và lưu bối cảnh lúc vào lệnh. Bảng Alerts có dòng tổng Profit % và R dưới Entry signals | Rút kinh nghiệm từ lệnh thật; quy tắc không đổi |
| 2026-12-10 | Crypto trên Alerts chuyển sang **khóa lời bậc thang, không giới hạn thời gian**; stocks giữ chốt hết ở +0.5R | Theo quyết định của chủ sản phẩm, sau backtest |
| 2026-12-10 | Chạy ẩn 2 cách thoát lệnh (bậc thang, chốt nửa + bậc thang) song song với Alerts | Backtest chưa đủ chắc; so trên dữ liệu thật |
| 2026-12-10 | Danh sách trader cập nhật **mỗi ngày lúc 07:00 (giờ VN)**, giữ cố định trong ngày. Loại trader lỗ 30 ngày, lỗ quá 10% trong 7 ngày, tụt dưới hạng 240, hoặc đã rút hết tiền. Thêm trader điểm cao nhất. Có nhật ký thay đổi ở trang Traders | Trước đây danh sách đổi mỗi 30 phút, gây xáo trộn và lệnh mở giả |
| 2026-12-10 | Thêm điểm Trust chạy ẩn; sửa lỗi lệnh mở giả khi trader bị bỏ rồi được thêm lại trong lúc đang chờ đọc | Backtest Trust chưa có khả năng dự báo; lỗi lệnh giả làm sai dữ liệu "vừa mở lệnh" |
| 2026-12-10 | Thêm quy tắc chạy ẩn "★ + giá xác nhận 4h" (crypto) | Backtest: lợi thế khoảng +24 điểm so với vào ngẫu nhiên, nhưng mẫu nhỏ |
| 2026-12-10 | ★ Top trader: ngưỡng từ ≥ 95 xuống ≥ 90 (top 10%) | Theo yêu cầu |
| 2026-12-10 | Alerts chuyển sang "Fresh agreement"; xoá toàn bộ dữ liệu Alerts cũ; Defended dip chuyển sang chạy ẩn | Bộ có winrate ≥ 70% ở cả hai nửa backtest. Theo yêu cầu: thử bộ mới với lịch sử sạch |
| 2026-12-10 | Thêm 2 bộ quy tắc "Fresh agreement" (crypto, stocks) chạy ẩn. Sửa lỗi: trader rời danh sách rồi quay lại thì vị thế cũ bị tính là "vừa mở" | Bộ quy tắc duy nhất đạt ≥ 70% ở cả hai nửa dữ liệu và vượt rõ vào lệnh ngẫu nhiên. Lỗi kia làm sai các sự kiện gồng thêm/cắt lệnh và "lệnh mới" |
| 2026-12-10 | Alerts: stocks cần ≥ 50% đang lỗ (trước là 70%); thêm cách vào "hợp lưu" (giá vừa tạo đáy/đỉnh); bỏ thoát lệnh sau 48h | Backtest 10 ngày, stocks: 14 → 21 lệnh, lời TB/lệnh +1.7%. Bỏ thoát sau 48h: lời TB +1.73% → +2.24%. Giữ "bảo vệ lệnh" vì bỏ đi thì tỉ lệ đúng giảm 64% → 55%. Không nâng lên 10 trader vì số lệnh giảm hơn một nửa mà không tốt hơn |
| 2026-12-10 | Điểm trader nhân hệ số theo số lệnh; chỉ xếp hạng trong nhóm ≥ 10 lệnh (c99163d) | Trader 1–2 lệnh vẫn được điểm cao: vô lý |
| 2026-12-10 | Điểm trader tính theo cách giao dịch (thâm niên, số lệnh × tỉ lệ thắng, đa dạng mã, giữ lệnh ≤ 3 ngày); ★ ≥ 95 vào Watching (32cca01) | Khối lượng giao dịch không phản ánh kỹ năng |
| 2026-12 | Đóng lệnh Alerts có R:R > 3 ở giá thị trường (8358e76) | 90% lần chốt lời của top trader nằm dưới khoảng 3.3R (crypto) và 2.7R (stocks) |
