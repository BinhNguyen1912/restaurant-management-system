# Kế hoạch tính năng còn thiếu

> Đây là kế hoạch **làm tính năng mới**, không phải kế hoạch sửa lỗi: phần đó ở
> `docs/prod-readiness-plan.md` và đã xong sáu đợt (xem §0.1 trong đó). Cái gì đã có thì ghi ở
> `docs/capability-map.md`; tài liệu này chỉ nói cái **chưa có**, kèm bằng chứng và giá phải trả.
>
> Lập ngày 2026-11-30 trên `main` BE [`7d9bf39`] / FE [`da7017d`].

## 1. Nguyên tắc xếp thứ tự

1. Việc đang làm **mất tiền hoặc mất khách mỗi ngày** → làm trước.
2. Việc **đã có mô hình dữ liệu, chỉ thiếu đường đi** → rẻ, làm sớm (ví dụ trạng thái đặt bàn).
3. Việc chạm tiền/kế toán thì phải có bút toán + test, **không làm nửa**.
4. Việc cần bên thứ ba hoặc chữ ký của kế toán → để sau, nhưng phải biết trước là đang chờ gì.

## 2. Bảng tổng

| # | Tính năng | Vì sao cần — bằng chứng | Ước lượng |
|---|---|---|---|
| F0 | Cổng type cho thư mục test | `tsconfig.json` chỉ `include: ["src"]`, nên `test/**` không được `tsc` kiểm: test xanh không chứng minh test hợp kiểu | 0,5 ngày |
| F1 | Vòng đời đặt bàn | `ReservationStatus` có 7 trạng thái (`prisma/schema.prisma:1424`) nhưng cả mã nguồn chỉ ghi 2 (`DEPOSITED`, `CANCELLED` — `src/shared/handler/ReservationPayment.handler.ts:43`, `:78`); `CONFIRMED`/`CHECKED_IN`/`COMPLETED`/`NO_SHOW` không có đường nào tới. `src/routes/reservation/reservation.controller.ts` đúng 2 route: tạo và liệt kê | 4–5 ngày |
| F2 | Mua hàng & công nợ phải trả | Không có model `Supplier`/`PurchaseOrder`/công nợ; `StockReceipt.supplier` là chuỗi tự do (`prisma/schema.prisma:1165`); `Ingredient.supplier` cũng chỉ là chuỗi (`src/routes/ingredients/ingredient.model.ts:112`) | 7–9 ngày, 3 đợt |
| F3 | Kiểm kê & hao hụt | Không có model hay route nào; COGS hiện dựa hoàn toàn vào trừ kho lý thuyết theo công thức món | 3–4 ngày |
| F4 | Tách hoá đơn | Chỉ có **gộp** (`POST /orders/:id/merge-into` — `src/routes/orders/orders.controller.ts:109`); không có đường tách | 3–4 ngày |
| F5 | Màn hình bếp (KDS) | Không có trạng thái món nào ngoài "còn/huỷ"; hạ tầng đẩy sự kiện đã sẵn (`src/webSockets/app.gateway.ts`) | 3–4 ngày |
| F6 | CRM: phân khúc + chiến dịch | Điểm tích luỹ phẳng, không hạng (`src/routes/customer/customer.point-policy.ts:20`); có consent `MARKETING` đúng luật để dùng, nhưng chưa có công cụ gửi | 4 ngày |
| F7 | Mang về & giao hàng | `OrderType` chỉ có `ONLINE`/`AT_TABLE`/`RESERVATION` (`prisma/schema.prisma:1412`): không phí giao, không địa chỉ, không trạng thái giao | 3 ngày |

Tổng: **khoảng 5–6 tuần** một người, chưa tính review chéo.

## 3. Chi tiết và tiêu chí nghiệm thu

### F0 — Cổng type cho test (0,5 ngày)

Thêm `tsconfig.test.json` (include `src` + `test`) và một script `test:types`, gắn vào CI cạnh
`tsc --noEmit` hiện có.

- **Nghiệm thu**: `npm run test:types` xanh trên CI; sửa hết lỗi kiểu đang ẩn trong `test/**`.
- **Bẫy**: bật lên sẽ đỏ ngay lập tức. Sửa lỗi kiểu và bật cổng phải nằm trong **cùng một PR**, nếu
  không sẽ có một commit làm đỏ CI của người khác.
- **Vì sao đứng đầu**: mọi tính năng dưới đây đều dựa vào e2e. Một test e2e có lỗi kiểu là test có
  thể đang khẳng định sai thứ mà không ai biết.
- **Xong 2026-11-30**: `tsconfig.test.json` + `npm run test:types`, gắn vào CI sau bước `tsc --noEmit`.
  37 lỗi kiểu ẩn đều nằm trong `test/finance.e2e-spec.ts` (annotation `created` lỗi thời, `userIds`
  khai hai lần, `originalBranchSettings` mất narrowing trong closure) — đã sửa, không đụng `src`.
  Kèm hai chỉnh nhỏ cùng chủ đề: `parserOptions.project` của ESLint nhận thêm `tsconfig.test.json`
  (trước đó `npm run lint` không lint được file nào trong `test/**`), và G1 ở
  `docs/prod-readiness-plan.md` §1.1 thêm `test:types`.

### F1 — Vòng đời đặt bàn (4–5 ngày)

Bốn lát cắt, làm theo thứ tự, mỗi lát cắt một PR xanh:

1. **Ma trận trạng thái** (1–1,5 ngày). Route chuyển trạng thái nghiệp vụ (`confirm`, `check-in`,
   `no-show`, `complete`, `cancel`), không phải một `PATCH status` tự do.
   *Nghiệm thu*: chuyển sai chiều (ví dụ `COMPLETED → CHECKED_IN`) trả 400; mỗi lần chuyển có
   `AuditLog`; e2e đi hết 7 trạng thái; `check_in_time` chỉ ghi một lần.
2. **Chống trùng giờ** (1 ngày). Kiểm chồng lấn theo `(tableNodeId, [reservationTime, +thời lượng])`.
   *Nghiệm thu*: hai request tạo cùng bàn cùng giờ, chạy song song thật (`Promise.all`), đúng một
   cái thành công, cái kia 409.
   *Bẫy*: kiểm tra bằng `findFirst` trong JS rồi `create` là **không đủ** — hai transaction cùng đọc
   "trống" rồi cùng ghi. Phải là ràng buộc ở DB (exclusion constraint của Postgres trên
   `tstzrange`, cần `btree_gist`) hoặc khoá dòng `TableNode` trong transaction.
3. **Tiền khi huỷ / không tới** (1,5 ngày). `SECURITY` (cọc bảo đảm): khách huỷ thì mất cọc, là khoản
   phạt cọc — **không** xuất hoá đơn, **không** tính GTGT. `PREPAYMENT`: hoàn tiền như đơn thường.
   *Nghiệm thu*: sổ cân sau mỗi nhánh; báo cáo doanh thu **không** cộng khoản phạt cọc vào doanh thu
   bán hàng; test riêng cho từng nhánh, có ca "huỷ sau khi đã check-in".
   *Bẫy*: đừng sinh hai bút toán cho một khoản như đợt cọc trước (đã từng phác thêm bút toán tất
   toán cọc riêng, ghi hai lần là đếm doanh thu hai lần — xem ghi chú ở `docs/prod-readiness-plan.md`
   §0.2).
4. **Màn hình lễ tân** (1 ngày). Danh sách theo ngày + giờ, nút hành động đúng trạng thái, tô màu
   khách sắp tới / đang ngồi / không tới.
   *Hiện trạng*: FE chỉ có `src/app/reservers/page.tsx` (bản đồ bàn cho khách tự đặt); trong
   `src/app/manage/` không có màn hình đặt bàn nào.

### F2 — Mua hàng & công nợ phải trả (7–9 ngày, ba đợt)

- **Đợt 1 — danh mục nhà cung cấp** (2 ngày). Model `Supplier` (mã, tên, SĐT, MST, ghi chú, công nợ
  đầu kỳ), `StockReceipt.supplierId` nullable; **giữ** cột chuỗi cũ để backfill, đọc ưu tiên FK.
  *Nghiệm thu*: backfill chạy trên dữ liệu dev thật không mất dòng nào; chặn xoá NCC đã có phiếu
  nhập (tắt `isActive` thay vì xoá, cùng kiểu `ledger-account`).
- **Đợt 2 — đơn mua và nhận hàng** (2–3 ngày). `PurchaseOrder` + dòng, trạng thái, nhận **một phần**;
  nhận hàng sinh `StockReceipt` gắn dòng đơn mua, thay vì nhập tay từng nguyên liệu như hiện nay
  (`POST /ingredients/:id/receipts` vẫn giữ cho nhập lẻ).
  *Nghiệm thu*: nhận 2/5 thùng thì đơn còn 3; nhận đủ thì đơn `RECEIVED`; nhận thừa bị chặn.
- **Đợt 3 — công nợ phải trả** (3–4 ngày). Hoá đơn mua, thanh toán nhiều lần, tài khoản sổ `AP` và
  bút toán `Nợ INVENTORY / Có AP`, trả tiền `Nợ AP / Có CASH`; báo cáo tuổi nợ 30/60/90.
  *Nghiệm thu*: tổng AP = Σ hoá đơn − Σ đã trả, khớp sổ; trả thừa bị chặn.
- **Quyết định chặn trước đợt 3 — CHỜ KẾ TOÁN XÁC NHẬN**: đề xuất bình quân gia quyền tại
  [`docs/adr/0003-phuong-phap-gia-von.md`](./adr/0003-phuong-phap-gia-von.md) (vé #09), phù hợp
  với phép tính `unitCost` hiện có. Đây chưa phải phê duyệt phương pháp kế toán; công nợ phải trả
  vẫn bị chặn cho tới khi quyết định được xác nhận.

### F3 — Kiểm kê & hao hụt (3–4 ngày)

- Phiên kiểm kê: chụp tồn sổ, nhập số đếm thực tế, chênh lệch theo dòng kèm lý do (mất/hỏng/đổ
  vỡ/nhập sai).
- Ghi nhận hao hụt/huỷ nguyên liệu ngoài phiên kiểm kê.
- Bút toán điều chỉnh tồn; báo cáo tỉ lệ hao hụt theo nguyên liệu và theo kỳ.
- *Nghiệm thu*: sau khi chốt phiên, tồn hệ thống = số đếm; COGS kỳ đó không nhảy; e2e có ca "đang
  bán hàng thì kiểm kê".
- *Bẫy*: phải chọn một trong hai — khoá trừ kho trong lúc kiểm kê (đơn tạo ra bị treo), hoặc cho
  bán tiếp và chấp nhận lệch (mọi chênh lệch phải có lý do). Không chọn thì số liệu vô nghĩa.

### F4 — Tách hoá đơn (3–4 ngày)

- Tách theo món (chọn dòng + số lượng) hoặc theo số khách (chia đều).
- Mỗi phần một `Payment` riêng; giảm giá và VAT phân bổ theo tỉ lệ, phần dư làm tròn dồn về phần
  cuối để **Σ các phần = tổng gốc từng đồng**.
- *Nghiệm thu*: tách 3 phần từ đơn trộn mức VAT, Σ = gốc đúng từng đồng; sổ cân; in được phiếu cho
  từng phần.
- *Bẫy*: đây đúng là chỗ đã từng lệch 1 đồng ở đợt VAT theo mức (`docs/prod-readiness-plan.md`
  §0.1 #50). Bắt buộc có test đối chiếu tổng, không chỉ test từng phần.

### F5 — Màn hình bếp (3–4 ngày)

- Trạng thái món: chờ / đang làm / xong / huỷ; đẩy qua socket đã có; màn hình bếp lọc theo chi nhánh;
  in phiếu bếp khi gửi.
- *Nghiệm thu*: gửi bếp → màn hình nhận dưới 1 giây; huỷ món hiện ngay trên bếp; món xong thì chi
  tiết đơn thấy trạng thái.
- *Bẫy*: KDS mất mạng rồi vào lại phải **lấy snapshot**, không tin chuỗi sự kiện — nếu không, món
  gửi trong lúc mất mạng sẽ biến mất khỏi màn hình bếp.

### F6 — CRM: phân khúc và chiến dịch (4 ngày)

- Phân khúc bằng truy vấn, không lưu cứng: khách mới / quay lại / chi tiêu cao / ngủ đông (quá X
  ngày không tới).
- Chiến dịch: chọn phân khúc → xem trước **số người thực sự nhận** → gửi → log từng lần gửi.
- *Nghiệm thu*: khách đã rút consent hoặc có consent phiên bản cũ (`stale`) **không** nằm trong danh
  sách nhận; con số xem trước bằng số log thực tế.
- *Bẫy*: dùng đúng consent `MARKETING`, không dùng `SERVICE` — cho số để quán gọi về đơn không phải
  là đồng ý nhận quảng cáo (`docs/pii-retention-policy.md` §2).

### F7 — Mang về & giao hàng (3 ngày)

- `OrderType` thêm `TAKEAWAY`, `DELIVERY`; phí giao; SĐT/địa chỉ người nhận; trạng thái giao.
- *Nghiệm thu*: báo cáo tách doanh thu theo kênh; phí phục vụ chỉ áp cho tại quán; VAT của phí giao
  **chờ kế toán xác nhận trước khi code**. Các phương án đang đề xuất nằm tại
  [`docs/adr/0004-thue-phi-theo-kenh.md`](./adr/0004-thue-phi-theo-kenh.md) (vé #12); chưa chốt
  mức VAT, tài khoản doanh thu hay cách làm tròn cho phí giao.
- *Bẫy*: `computeOrderMoney` đang cộng phí phục vụ theo mức thuế của đơn — thêm kênh mới phải kiểm
  lại đúng chỗ đó, và đơn chỉ còn một mức thuế thì công thức làm tròn một lần (đừng đổi).

## 4. Thứ tự làm

| Đợt | Nội dung | Vì sao đợt này |
|---|---|---|
| Sprint 1 (≈2 tuần) | F0 → F1 | Mô hình dữ liệu đặt bàn đã có sẵn; bốn trạng thái chết; lễ tân đang phải ghi sổ ngoài hệ thống |
| Sprint 2 (≈2 tuần) | F4 → F3 | Hai việc làm con số tiền và kho đáng tin hơn, không cần bên thứ ba |
| Sprint 3 (≈3 tuần) | F2 đợt 1–2 → đợt 3 | Lớn nhất; đợt 3 chặn ở quyết định phương pháp giá vốn |
| Sprint 4 | F5 → F7 → F6 | Làm theo nhu cầu khách thật, không theo sơ đồ |

Muốn nhanh hơn: F1 lát cắt 1–2 và F4 là hai thứ bán được ngay cho quán đang vận hành; F2 có thể
lùi lại nếu khách chưa phải chuỗi nhiều chi nhánh.

## 5. Không làm (và vì sao)

| Việc | Vì sao không |
|---|---|
| Hoá đơn điện tử (M10) | Cần chốt nhà cung cấp, mẫu số, ký số — đã quyết bỏ khỏi phạm vi |
| Nhân sự, chấm công, lương | Nghiệp vụ khác, phần mềm khác lo; làm nửa vời thì không ai dùng |
| Tài sản cố định, khấu hao | Không có nhu cầu trong vận hành nhà hàng |
| Đa tiền tệ | Chỉ VND; thêm vào là đổi toàn bộ tầng tiền và làm tròn |
| Hạng khách tự động (tier) | Điểm phẳng đang đủ; chỉ làm nếu F6 chứng minh khách cần phân hạng |

## 6. Cổng kiểm cho mọi tính năng

Giữ đúng sáu cổng đã dùng cho sáu đợt trước (`docs/prod-readiness-plan.md` §1.1): unit, e2e trên
Postgres/Redis thật, `tsc --noEmit` (thêm `test:types` sau F0), `eslint "src/**/*.ts"`,
`next build`, và **một lượt bấm trên trình duyệt thật** cho mọi thứ đụng tiền.

Mỗi tính năng xong phải sửa lại **[`docs/capability-map.md`](./capability-map.md)**: bảng đó là thứ
trả lời khách, để lệch là mất uy tín đúng chỗ nhạy nhất. Bảng đã dựng (vé #15) và là nguồn sự thật
duy nhất về "hệ thống làm được gì" — plan này nói **vì sao làm**, bảng kia nói **đã có gì**.
