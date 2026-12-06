# Bảng năng lực hệ thống

Cập nhật: 2026-11-30 · Bảng này trả lời **"hệ thống làm được gì"** bằng hiện trạng trên đĩa, không
phải bằng dự định. Mỗi vé xong phải sửa bảng này (plan §6) — lệch ở đây là mất uy tín đúng chỗ nhạy
nhất: lời hứa với khách.

## Cách đọc

| Trạng thái | Nghĩa |
|---|---|
| **có** | Dùng được hằng ngày: có route + màn hình, có test, và với phần đụng tiền thì đã qua một lượt bấm thật |
| **một phần** | Có đường chạy nhưng thiếu một nhánh nghiệp vụ, hoặc cố ý làm hẹp (ghi rõ lý do) |
| **chưa có** | Không có model, không có route. Ô này mới là chỗ đáng đọc |

**Bằng chứng**: ghi *đường dẫn + chỗ neo* (tên route, tên hàm, tên `model`) chứ không ghi số dòng —
số dòng trôi sau mỗi lần sửa, còn tên hàm thì `grep` ra. Kiểm một dòng bằng mắt:

```bash
grep -n "preview\|send" src/routes/campaign/campaign.controller.ts
grep -n "model Campaign" prisma/schema.prisma
```

Màn hình ghi trong `restaurant-management-system-FE/src/app/manage/…` (gọi tắt `FE`).

## 1. Bán hàng tại quán

| Năng lực | Trạng thái | Bằng chứng |
|---|---|---|
| Bán theo bàn: mở bàn, gọi món, gộp đơn, chuyển bàn | có | `src/routes/orders/orders.controller.ts` (`transferTable`, `mergeOrders`); `src/routes/table-node/table-node.controller.ts` (`open`, `close`) |
| Thu tiền: tiền mặt, thẻ, chuyển khoản, VNPay | có | `enum PaymentMethod` (`prisma/schema.prisma`); `src/routes/payment/vnpay.controller.ts` |
| Ghi sổ cái ngay khi thu tiền | có | `src/shared/service/ledger-posting.service.ts`; `src/shared/service/order-ledger-lines.ts` |
| VAT theo từng món + phí phục vụ theo chi nhánh | có | `ProductSKUSnapshot.taxRate`, `Branch.serviceChargeRate` (`prisma/schema.prisma`); `src/routes/branch/branch.controller.ts` (`settings`) |
| Phiếu tính tiền chốt số tại lúc in (sửa đơn sau không làm sai phiếu) | có | `src/routes/invoice/invoice.service.ts`; `model Invoice` (`itemsSnapshot`, `taxLines`) |
| Tách hoá đơn, trả từng phần, in từng phiếu | có | `src/routes/order-split/order-split.controller.ts` (`payPart`, `getPartReceipt`); FE `manage/orders` |
| Giảm giá bằng voucher | có | `src/routes/voucher/voucher.controller.ts`; `model VoucherSnapshot` |
| Hoàn tiền khi huỷ đơn đã thu — ghi bút toán đảo, không sửa bút toán cũ | có | `src/shared/service/ledger-posting.service.ts` (nhánh hoàn); `test/refund-reversal.e2e-spec.ts`; sổ append-only: `prisma/migrations/20261127000000_ledger_append_only` |
| Mang về & giao hàng (địa chỉ, phí giao, trạng thái giao) | **chưa có** | `enum OrderType` chỉ `ONLINE`/`AT_TABLE`/`RESERVATION`; vé #13 đang chờ #12 (thuế của phí giao) |
| Hoá đơn điện tử (mẫu số, ký số) | **chưa có** | plan §5: cần chốt nhà cung cấp — không có model, không có route |

## 2. Đặt bàn

| Năng lực | Trạng thái | Bằng chứng |
|---|---|---|
| Đặt bàn tại quầy và khách tự đặt | có | `src/routes/reservation/reservation.controller.ts`; `reservation-customer.controller.ts` |
| Vòng đời đủ: xác nhận → check-in → hoàn tất / không tới / huỷ | có | `reservation.controller.ts` (`confirm`, `checkIn`, `complete`, `noShow`, `cancel`); luật ở `reservation-state.ts` |
| Chặn trùng giờ trên cùng một bàn | có | `src/routes/reservation/reservation-slot.ts` (vé #02) |
| Cọc giữ bàn, và tiền cọc đi đâu khi huỷ / khách không tới | có | `src/routes/reservation/reservation-deposit.ts`; `src/shared/service/deposit-settlement.ts`; `src/shared/handler/ReservationPayment.handler.ts` |
| Màn hình lễ tân (giữ bàn theo trạng thái) | có | FE `manage/reservations` (vé #04) |

## 3. Kho và mua hàng

| Năng lực | Trạng thái | Bằng chứng |
|---|---|---|
| Nguyên liệu, đơn vị, quy đổi, công thức món | có | `src/routes/ingredients/`, `unit/`, `unitConversion/`, `recipe/` (mỗi thư mục một `*.controller.ts`) |
| Phiếu nhập kho | có | `ingredients.controller.ts` (`POST /ingredients/:id/receipts`, `listReceipts`); `model StockReceipt` |
| Danh mục nhà cung cấp, phiếu nhập trỏ FK thật | có | `src/routes/supplier/supplier.controller.ts`; `StockReceipt.supplierId` (vé #07) |
| Đơn mua hàng: xác nhận, nhận nhiều đợt, nhận thừa bị chặn, đóng phần còn lại | có | `src/routes/purchase-order/purchase-order.controller.ts` (`confirm`, `receive`, `close`, `cancel`) (vé #08) |
| Kiểm kê và hao hụt | có | `src/routes/stocktake/stocktake.controller.ts` (`recordCounts`, `close`, `recordWaste`, `wasteReport`) (vé #06) |
| Tồn kho hiện tại theo món và theo nguyên liệu | có | `model SKUStockCache`, `Ingredient.quantity`; FE `manage/products`, `manage/ingredients` |
| Định giá tồn kho (giá vốn) và bút toán tồn kho | **chưa có** | chờ chốt phương pháp giá vốn — vé #09 (`blocked-on-human`); nhận hàng hiện **cố ý** không ghi sổ cái |
| Công nợ phải trả nhà cung cấp | **chưa có** | vé #10 (chờ #08 và #09): không có model công nợ, không có route thanh toán nhà cung cấp |

## 4. Tài chính

| Năng lực | Trạng thái | Bằng chứng |
|---|---|---|
| Sổ cái hai chiều (nợ/có), kiểm cân bằng | có | `src/routes/ledger-entry/ledger-entry.controller.ts` (`integrity`); `ledger-entry-balance.ts`; append-only ở tầng DB: `prisma/migrations/20261127000000_ledger_append_only` |
| Bất biến danh mục tài khoản: không đổi loại, không xoá tài khoản đã có bút toán | có | `src/routes/ledger-account/ledger-account.service.ts` |
| Sổ quỹ tiền mặt, số dư đầu/cuối | có | `ledger-entry.controller.ts` (`cashBook`, `cashBookLines`); FE `manage/cash-book` |
| Ca quỹ: mở ca, thu/chi, đóng ca | có | `src/routes/cash-shift/cash-shift.controller.ts` (`open`, `addMovement`, `close`); FE `manage/cash-shifts` |
| Đối soát VNPay ↔ Payment ↔ sổ cái | có | `src/routes/reconciliation/reconciliation.controller.ts`; `enum ReconciliationKind` (`MISSING_IN_LEDGER`, `AMOUNT_MISMATCH`, `DUPLICATE`, `STATUS_MISMATCH`) |
| Khoá sổ kỳ kế toán | **chưa có** | không có route hay model khoá kỳ; sổ quỹ chỉ có `opening`/`closing` (`ledger-entry.repo.ts`) |

## 5. Báo cáo

| Năng lực | Trạng thái | Bằng chứng |
|---|---|---|
| Doanh thu theo ngày/chi nhánh, đọc từ sổ (projection + cron 01:05) | có | `src/routes/reports/reports.controller.ts` (`revenue`); `model DailyBranchSummary`; FE `manage/reports` |
| Doanh thu theo món | có | `reports.controller.ts` (`by-item`) |
| Dashboard tổng quan | có | `src/routes/dashboard/dashboard.controller.ts` (`overview`, `getDashboardIndicator`); FE `manage/dashboard` |
| Lãi gộp / giá vốn hàng bán / lãi lỗ | **chưa có** | phụ thuộc giá vốn — vé #09; `reports.service.ts` chỉ cộng doanh thu từ projection |
| Tờ khai thuế | **chưa có** | đã tách VAT theo từng mức trên phiếu (`Invoice.taxLines`), chưa có tờ khai |
| Báo cáo khách hàng theo kỳ: khách mới, khách quay lại, tỷ lệ quay lại, top chi tiêu | có | `src/routes/customer/customer.controller.ts` (`report/overview`); `customer.service.ts` (`report` — `resolveRange`) |

## 6. Khách hàng

| Năng lực | Trạng thái | Bằng chứng |
|---|---|---|
| Hồ sơ khách, điểm tích luỹ, đổi điểm | có | `src/routes/customer/customer.controller.ts` (`points`, `redeemPoints`, `openOrders`); `model PointRedemption` |
| Nhận diện khách bằng SĐT chuẩn hoá, gộp hồ sơ trùng | có | `src/routes/customer/customer.identity.ts`; `Customer.phone` `@unique` |
| Ghi chú chăm sóc (dị ứng, VIP) — nhật ký chỉ giữ độ dài, không giữ nội dung | có | `customer.controller.ts` (`updateNote`); `customer.service.ts` (`updateNote` → `AuditLog`) |
| Điểm phẳng, không phân hạng tự động | một phần (cố ý) | `src/routes/customer/customer.point-policy.ts`; plan §5 quyết bỏ tier đến khi F6 chứng minh khách cần |
| Đồng ý nhận tin `MARKETING`/`SERVICE`, có phiên bản chính sách | có | `model ConsentLog`; `customer.consent-policy.ts` (`currentConsents`, `CONSENT_POLICY_VERSION`); trigger chặn `UPDATE` ở tầng DB: `prisma/migrations/20261128070000_consent_log` |
| Ẩn danh hoá hồ sơ + nhật ký truy cập dữ liệu cá nhân | có | `docs/pii-retention-policy.md`; `model AccessLog`; route đọc PII khai `@LogAccess` |
| Phân khúc khách + xem trước số người nhận + log từng người | có | `src/routes/campaign/campaign.controller.ts` (`segments`, `preview`, `send`, `recipients`); `campaign.segment-policy.ts` (vé #14) |
| Gửi tin thật qua SMS / Zalo / email / push | **chưa có** | không có gateway nào trong `package.json` lẫn `src/`: chiến dịch chỉ **chốt danh sách + ghi log**, danh sách kèm SĐT được xuất ra để gửi bằng kênh ngoài |
| Hạng khách tự động (bronze/silver/gold) | **chưa có** | plan §5 |
| Khách đánh giá món | **chưa có** | `model Review` nằm trong schema nhưng **không route nào đọc/ghi** — chỉ script seed demo chạm tới; FE không có màn hình |

## 7. Vận hành và nền tảng

| Năng lực | Trạng thái | Bằng chứng |
|---|---|---|
| Vai trò + quyền theo từng module, chặn theo bước | có | `src/routes/role/`, `permission/`; `src/scripts/ScriptOfSystem/create-permissions.ts` |
| Nhiều chi nhánh, dữ liệu lọc theo phạm vi người đăng nhập | có | `src/shared/service/branch.resolver.ts`; `branch.controller.ts`. Người không phải ADMIN bị ép về chi nhánh của tài khoản trên: bàn, đơn, bếp, đặt bàn, ca & két, kiểm kê, báo cáo, sổ quỹ/sổ cái, và danh sách khách hàng. **Thực đơn (sản phẩm/danh mục), nguyên liệu, nhà cung cấp, đơn mua và voucher dùng chung toàn hệ thống** — chưa có chi nhánh trong mô hình, không phải lỗi phân quyền |
| Đăng nhập, 2FA, OTP, ghi lần đăng nhập sai | có | `src/routes/auth/auth.controller.ts`; `model LoginAttempt` |
| Nhật ký thao tác (ai làm gì, trước/sau) | có | `model AuditLog`; `src/shared/service/audit-log.service.ts`; FE `manage/audit-logs` |
| Nhắc việc nội bộ định kỳ, giao theo vai trò | có | `src/routes/reminders/reminders.controller.ts`; FE `manage/reminders` |
| Chat khách ↔ nhân viên (realtime) | có | `src/routes/messages/message.controller.ts`; `src/webSockets/app.gateway.ts` |
| Trợ lý AI tra cứu nội bộ (Mistral/Gemini) | **một phần** | `src/routes/assistant/assistant.controller.ts` (`POST /assistant/messages`); tool báo cáo kiểm quyền, câu trả lời server-rendered, test mock/HTTP. FE có dialog `restaurant-management-system-FE/src/components/assistant-dialog.tsx`, nhưng chưa chạy end-to-end với DB. Mistral đã qua check generation/function calling **200**; nguồn budget khai là Vibe, chưa xác minh độc lập. **Chưa cấp quyền trên DB, chưa deploy VPS**. Gemini từng trả 403. Xem `docs/assistant-mistral.md` |
| Sơ đồ bàn: khu vực, bàn, kéo thả | có | `area/`, `table/`, `table-node/`, `table-layout/` (mỗi thư mục một `*.controller.ts`); FE `manage/setting-table` |
| Màn hình bếp (KDS): gửi bếp, trạng thái một chiều, huỷ món | có | `src/routes/kitchen/kitchen.controller.ts` (`snapshot`, `updateStatus`, `sendToKitchen`); FE `manage/kitchen` (vé #11) |
| Đa ngôn ngữ danh mục (món, nhóm món, người dùng) | có | `model Language`, `ProductTranslation`, `CategoryTranslation`, `UserTranslation` |
| Upload ảnh | có | `src/routes/media/media.controller.ts` (`image/upload`, `upload`) |
| Sao lưu và khôi phục dữ liệu | có (thủ công) | `docs/backup.md` |
| Nhân sự, chấm công, lương | **chưa có** | plan §5: nghiệp vụ khác, phần mềm khác lo |
| Tài sản cố định, khấu hao | **chưa có** | plan §5 |
| Đa tiền tệ (chỉ VND) | **chưa có** | plan §5; `Order.currency`, `Invoice.currency` mặc định `VND` |

## 8. Đối chiếu plan §2 (F0–F7)

| # | Việc | Trạng thái hôm nay | Vé |
|---|---|---|---|
| F0 | Cổng type cho thư mục `test` | có — `tsconfig.test.json` + `npm run test:types` | — |
| F1 | Vòng đời đặt bàn | có — đủ 7 trạng thái có đường đi, cọc xử lý theo lý do kết thúc | #01–#04 |
| F2 | Mua hàng & công nợ phải trả | **một phần** — danh mục NCC, đơn mua, nhận nhiều đợt xong; công nợ phải trả chưa | #07, #08 xong; #10 chờ #09 |
| F3 | Kiểm kê & hao hụt | có | #06 |
| F4 | Tách hoá đơn | có | #05 |
| F5 | Màn hình bếp (KDS) | có | #11 |
| F6 | CRM: phân khúc + chiến dịch | **một phần** — phân khúc/log xong; gửi tin thật chưa có vì chưa có gateway | #14 |
| F7 | Mang về & giao hàng | **chưa có** | #13 chờ #12 |

## 9. Ba ô còn chờ người quyết

Bảng này có ba chỗ **không thể** chuyển từ "chưa có" sang "có" bằng cách viết thêm code, vì thiếu
quyết định nghiệp vụ của chủ quán:

1. **Phương pháp giá vốn** (#09) — chặn định giá tồn kho, bút toán tồn kho, công nợ phải trả, lãi gộp.
2. **Thuế của phí giao và phí phục vụ theo kênh** (#12) — chặn mang về & giao hàng.
3. **Kênh gửi tin** (#14, phần còn lại) — cần chọn nhà cung cấp SMS/Zalo và chi phí mỗi tin trước khi
   hệ thống được phép nói "đã gửi".

Cho tới khi ba ô đó được chốt, các dòng tương ứng ở trên giữ nguyên trạng thái — và đó là điều bảng
này muốn nói.

## 10. Giữ bảng này đúng

- Vé nào xong thì sửa **đúng dòng của nó**, không viết lại cả bảng.
- Trạng thái chỉ đổi sang **có** khi có bằng chứng chạy: test xanh và, với phần đụng tiền, một lượt bấm
  trên trình duyệt thật (plan §6).
- Thêm năng lực mới thì thêm dòng vào nhóm tương ứng; đừng gộp hai năng lực vào một dòng để bảng trông
  gọn — gộp rồi thì không ai biết cái nào còn thiếu.
- `docs/prod-readiness-plan.md` là danh sách **lỗi đã sửa và cổng kiểm**; bảng này là **năng lực**. Đừng
  chép qua lại.
