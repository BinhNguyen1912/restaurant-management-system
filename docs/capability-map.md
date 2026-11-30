# Bản đồ năng lực: CRM và ERP

> Đối chiếu trực tiếp mã nguồn trên `main` ngày 2026-11-30 (BE [`7d9bf39`], FE [`da7017d`]).
> Mỗi dòng dưới đây có đường dẫn kiểm chứng; không dòng nào dựa vào tài liệu giới thiệu.
> Mục đích: trả lời được câu "hệ thống có CRM/ERP không" mà vẫn bảo vệ được từng ý, và chỉ ra
> chỗ còn thiếu để không hứa quá.

## 1. Hai chữ này nghĩa là gì ở đây

- **CRM** (quản lý quan hệ khách hàng): nhận diện khách, lịch sử mua, chăm sóc, khuyến mại,
  đồng ý xử lý dữ liệu cá nhân.
- **ERP** (hoạch định nguồn lực): sổ kế toán, kho, mua hàng, tiền và két, đối soát, tổ chức.
  Đây là **ERP lõi của chuỗi F&B** (bán hàng – kho – tiền), không phải ERP sản xuất.

## 2. CRM

| Năng lực | Có | Kiểm chứng |
|---|---|---|
| Nhận diện khách bằng SĐT đã chuẩn hoá (`+84`/`0084`/dấu cách về `0xxxxxxxxx`), gộp hồ sơ với tài khoản đăng ký | Có | `prisma/schema.prisma:739` (`Customer.phone @unique`, `userId @unique`); `src/routes/customer/customer.identity.ts` |
| Lịch sử mua gắn với hồ sơ; xem đơn đang mở của khách | Có | `Order.customerId`; `GET /customers/:id/open-orders` — `src/routes/customer/customer.controller.ts:67` |
| Điểm tích luỹ + đổi điểm thành giảm giá, chính sách tách riêng có test | Có | `PointRedemption` (`prisma/schema.prisma:340`); `customer.point-policy.ts`; `POST /customers/:id/points/redeem` (`customer.controller.ts:101`) |
| Báo cáo khách: tổng hồ sơ, khách tới trong kỳ, khách mới/quay lại, tỉ lệ quay lại, top chi tiêu | Có | `GET /customers/report/overview` (`customer.controller.ts:38`); schema `src/routes/customer/customer.model.ts:156`; FE `src/app/manage/customers/customer-insight-cards.tsx` |
| Đồng ý xử lý dữ liệu **theo từng mục đích**, nhật ký append-only, đổi chính sách thì phải hỏi lại | Có | `ConsentLog` (`prisma/schema.prisma:783`); trigger chặn `UPDATE` — `prisma/migrations/20261128070000_consent_log/migration.sql:35`; `customer.consent-policy.ts`; `POST /customers/:id/consent` (`customer.controller.ts:86`) |
| Ẩn danh hoá PII khi khách yêu cầu xoá | Có | `customer.anonymize.ts`, `customer.anonymize-policy.ts`, `test/customer-anonymize.e2e-spec.ts` |
| Trả lời được "ai đã đọc hồ sơ của khách này" (NĐ 13/2023) | Có | `AccessLog` (`prisma/schema.prisma:816`); `@LogAccess` (`customer.controller.ts:45`) và `@LogCustomerAccess` (`src/shared/decorators/access-log.decorator.ts:32`) ghi qua `src/interceptor/access-log.interceptor.ts` |
| Voucher (%/tiền mặt), giới hạn lượt dùng, claim nguyên tử ở tầng `UPDATE` nên hai request đồng thời không cùng lọt | Có | `Voucher`/`VoucherSnapshot` (`prisma/schema.prisma:1108`, `:1132`); `src/shared/service/voucher.service.ts:111` |
| Ghi chú chăm sóc (dị ứng, VIP, sở thích) | Có | `Customer.note`; `PATCH /customers/:id/note` (`customer.controller.ts:111`) |
| Đặt bàn + cọc bảo đảm | Có | `Reservation` (`prisma/schema.prisma:691`), `DepositKind` (`:1419`) |
| Đánh giá món của khách | Có | `Review` (`prisma/schema.prisma:1201`) |
| Kênh trao đổi khách–quán (một kênh, trong ứng dụng) | Có | `Message` (`prisma/schema.prisma:1024`); `src/routes/messages` |
| Phân khúc/RFM, hạng khách (tier), chiến dịch gửi hàng loạt, tự động nhắc sinh nhật, hộp thư đa kênh, khảo sát NPS | Không | Không có model hay route tương ứng trong schema (1725 dòng) và `src/routes` |

Hệ quả: hiện hệ thống **nhìn** được khách (hồ sơ, lịch sử, điểm, tỉ lệ quay lại) nhưng chưa
**tác động** lên khách (không gửi được chiến dịch, không tự phân loại để chăm sóc).

## 3. ERP

| Năng lực | Có | Kiểm chứng |
|---|---|---|
| Sổ kép thật: tài khoản, bút toán, dòng bút toán; append-only ở tầng DB | Có | `LedgerAccount` (`prisma/schema.prisma:56`), `LedgerEntry` (`:75`), `LedgerLine` (`:103`); `prisma/migrations/20261127000000_ledger_append_only` |
| Bất biến sổ: không đổi loại và không xoá tài khoản đã có dòng bút toán | Có | `src/routes/ledger-account/ledger-account.service.ts:76` (đổi loại), `:131` (xoá) |
| Tổng hợp ngày × chi nhánh: tiền món, giảm giá, phí phục vụ, tip, thuế, doanh thu thuần, tiền mặt/VNPay, hoàn tiền, COGS | Có | `DailyBranchSummary` (`prisma/schema.prisma:159`); `src/routes/reports/revenue-summary.ts`; `POST /reports/revenue/recompute` (`reports.controller.ts:37`) |
| Báo cáo doanh thu tổng và theo món | Có | `src/routes/reports/reports.controller.ts:23` (revenue), `:30` (by-item) |
| Kho: nguyên liệu, đơn vị + quy đổi, phiếu nhập kèm giá nhập và ảnh chứng từ, tồn sau khi nhập | Có | `Ingredient` (`:1084`), `Unit` (`:1044`), `UnitConversion` (`:1064`), `StockReceipt` (`:1156`) |
| Định lượng tiêu hao theo công thức món (BOM) → giá vốn | Có | `SKURecipeIngredient` (`:1179`), `SKUStockCache` (`:540`), `src/routes/recipe` |
| Mua hàng có quy trình: **danh mục nhà cung cấp**, đơn mua, công nợ phải trả | Không | `StockReceipt.supplier` chỉ là chuỗi tự do (`prisma/schema.prisma:1165`); không có model `Supplier`/`PurchaseOrder`/công nợ |
| Két và giao ca: mở/đóng ca, thu/chi, chênh lệch | Có | `CashShift` (`:1306`), `CashMovement` (`:1343`); FE `src/app/manage/cash-shifts`, `manage/cash-book` |
| Thanh toán: tiền mặt/chuyển khoản/VNPay, webhook đối chiếu ý định thu, hoàn tiền khi huỷ đơn đã thu | Có | `Payment` (`:944`), `PaymentIntent` (`:918`), `WebhookEvent` (`:933`), `PaymentMethod` (`:909`); `test/refund-reversal.e2e-spec.ts` |
| Phiếu tính tiền: chụp đầu phiếu + dòng hàng tại thời điểm cấp, cấp số tuần tự không trùng, VAT tách theo từng mức | Có | `Invoice` (`:976`), `taxLines` (`:1001`), `InvoiceSequence` (`:1015`) |
| Đối soát sổ với thực tế theo chi nhánh | Có | `ReconciliationRun` (`:1556`), `ReconciliationItem` (`:1577`), `src/routes/reconciliation/reconciliation-check.ts` |
| Tổ chức và kiểm soát: nhiều chi nhánh, vai trò/quyền, nhật ký thao tác ghi, chống dò mật khẩu, 2FA bắt buộc | Có | `Branch` (`:120`), `Role` (`:382`), `Permission` (`:417`), `AuditLog` (`:1659`), `LoginAttempt` (`:1700`); `test/two-factor.e2e-spec.ts` |
| Nhắc việc định kỳ giao cho vai trò | Có | `Reminders` (`:1362`), `ReminderLogs` (`:1384`); FE `src/app/manage/reminders` |
| Nhân sự/chấm công/lương, tài sản cố định & khấu hao, ngân sách, đa tiền tệ, lệnh sản xuất | Không | Không có model tương ứng; tiền tệ chỉ VND (`DailyBranchSummary.currency` mặc định `VND`, không có bảng tỉ giá) |

## 4. Nên nói thế nào khi demo hoặc bán

Nói được, vì bảo vệ được từng dòng bằng file trong repo:

- "ERP lõi cho chuỗi F&B: sổ kép append-only có đối soát, kho theo công thức món nên tính được
  giá vốn, phiếu tính tiền VAT theo từng mức, két và giao ca."
- "CRM: hồ sơ khách theo SĐT, điểm tích luỹ, báo cáo khách quay lại, đồng ý xử lý dữ liệu theo
  NĐ 13/2023 kèm nhật ký ai đã đọc hồ sơ."

Không nên nói "ERP đầy đủ" / "CRM đầy đủ". Hai khoảng trống lớn nhất, theo thứ tự ưu tiên:

1. **Mua hàng và công nợ phải trả** — thiếu danh mục nhà cung cấp, đơn mua, công nợ: đây là chỗ
   bị hỏi đầu tiên khi khách là chuỗi nhiều chi nhánh.
2. **Tác động lên khách** — phân khúc và chiến dịch: có dữ liệu để chia nhóm nhưng chưa có công
   cụ gửi.

## 5. Kiểm chứng lại

```bash
grep -n "^model \|^enum " prisma/schema.prisma     # danh sách model thật
ls src/routes                                       # route thật
```

Liên quan: `docs/prod-readiness-plan.md` (trạng thái phát hành từng đợt),
`docs/pii-retention-policy.md` (dữ liệu cá nhân đang lưu ở đâu và giữ bao lâu).
