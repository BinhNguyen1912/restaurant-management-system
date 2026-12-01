# Plan review & fix theo module trước khi lên production

Tài liệu này là **kế hoạch làm việc**, không phải báo cáo kiểm toán. Mục tiêu: đưa hệ thống
`res-mana-system` (BE NestJS/Prisma + FE Next.js) ra production với 3 bảo đảm:

1. **Không sai tiền** — sổ cái, doanh thu, tồn kho, ca két khớp và giải trình được.
2. **Đúng nghiệp vụ nhà hàng VN** — đặt bàn/cọc, tách thuế, huỷ/hoàn, kiểm soát nội bộ.
3. **Đúng nghĩa vụ pháp lý VN** — hoá đơn, lưu trữ kế toán, dữ liệu cá nhân, an toàn thông tin.

> Mọi mục "pháp lý" trong tài liệu là **đánh giá kỹ thuật**, phải được kế toán trưởng và luật sư
> xác nhận trước khi dùng để kê khai/giải trình.

## Trạng thái phát hành

Đã lên `main` qua sáu đợt (bấm vào là ra đúng trang):

| Đợt | PR BE | PR FE | Merge commit BE · FE | CI trên `main` |
|---|---|---|---|---|
| 27 lỗi + đối soát theo chi nhánh (§0.1 #1–#28) | [#56](https://github.com/BinhNguyen1912/restaurant-management-system/pull/56) | [#47](https://github.com/BinhNguyen1912/restaurant-management-system-FE/pull/47) | [`d117dcb`](https://github.com/BinhNguyen1912/restaurant-management-system/commit/d117dcb8efa80cf75e7e026322b79adfb549531b) · [`cc0c490`](https://github.com/BinhNguyen1912/restaurant-management-system-FE/commit/cc0c490477a6f46873f1f1532483d8f7863976be) | [BE 46128382043](https://github.com/BinhNguyen1912/restaurant-management-system/actions/runs/46128382043) · [FE 46128389519](https://github.com/BinhNguyen1912/restaurant-management-system-FE/actions/runs/46128389519) |
| Bắt buộc 2FA, step-up, dọn nhật ký (§0.1 #29–#31) | [#72](https://github.com/BinhNguyen1912/restaurant-management-system/pull/72) · [#73](https://github.com/BinhNguyen1912/restaurant-management-system/pull/73) | [#52](https://github.com/BinhNguyen1912/restaurant-management-system-FE/pull/52) | [`ddd1fd3`](https://github.com/BinhNguyen1912/restaurant-management-system/commit/ddd1fd3) · [`cc79b07`](https://github.com/BinhNguyen1912/restaurant-management-system-FE/commit/cc79b07) | [BE 46162920196](https://github.com/BinhNguyen1912/restaurant-management-system/actions/runs/46162920196) · [FE 46142497358](https://github.com/BinhNguyen1912/restaurant-management-system-FE/actions/runs/46142497358) |
| Huỷ một món, cọc bảo đảm/đặt trước, phiếu tính tiền (§0.1 #32–#34) | [#74](https://github.com/BinhNguyen1912/restaurant-management-system/pull/74) | [#53](https://github.com/BinhNguyen1912/restaurant-management-system-FE/pull/53) | [`7f99a11`](https://github.com/BinhNguyen1912/restaurant-management-system/commit/7f99a11) · [`3d0cd3b`](https://github.com/BinhNguyen1912/restaurant-management-system-FE/commit/3d0cd3b) | [BE 46202730598](https://github.com/BinhNguyen1912/restaurant-management-system/actions/runs/46202730598) · [FE 46202749782](https://github.com/BinhNguyen1912/restaurant-management-system-FE/actions/runs/46202749782) |
| Sổ cái: chặn làm tròn nuốt lệch, tài khoản sổ bất biến, append-only ở DB, connection khi `app.close()` (§0.1 #44–#46) | [#85](https://github.com/BinhNguyen1912/restaurant-management-system/pull/85) · [#86](https://github.com/BinhNguyen1912/restaurant-management-system/pull/86) | — | [`cf059cc`](https://github.com/BinhNguyen1912/restaurant-management-system/commit/cf059cc) · [`e2e6784`](https://github.com/BinhNguyen1912/restaurant-management-system/commit/e2e6784) | [BE 46257277809](https://github.com/BinhNguyen1912/restaurant-management-system/actions/runs/46257277809) · [BE 46266470363](https://github.com/BinhNguyen1912/restaurant-management-system/actions/runs/46266470363) |
| Hoàn tiền khi huỷ đơn đã thu (§0.1 #47–#49) | [#87](https://github.com/BinhNguyen1912/restaurant-management-system/pull/87) | [#58](https://github.com/BinhNguyen1912/restaurant-management-system-FE/pull/58) | [`e38fbdf`](https://github.com/BinhNguyen1912/restaurant-management-system/commit/e38fbdf) · [`b568221`](https://github.com/BinhNguyen1912/restaurant-management-system-FE/commit/b568221) | [BE 46276818836](https://github.com/BinhNguyen1912/restaurant-management-system/actions/runs/46276818836) · [FE 46276832057](https://github.com/BinhNguyen1912/restaurant-management-system-FE/actions/runs/46276832057) |
| VAT theo từng món — bia 10%, đồ ăn 8% (§0.1 #50) | [#88](https://github.com/BinhNguyen1912/restaurant-management-system/pull/88) | [#59](https://github.com/BinhNguyen1912/restaurant-management-system-FE/pull/59) | [`e988489`](https://github.com/BinhNguyen1912/restaurant-management-system/commit/e988489) · [`da7017d`](https://github.com/BinhNguyen1912/restaurant-management-system-FE/commit/da7017d) | [BE 46280296164](https://github.com/BinhNguyen1912/restaurant-management-system/actions/runs/46280296164) · [FE 46280306901](https://github.com/BinhNguyen1912/restaurant-management-system-FE/actions/runs/46280306901) |

- Nhánh review (giữ lại để đối chiếu diff): [BE](https://github.com/BinhNguyen1912/restaurant-management-system/tree/review/prod-readiness) · [FE](https://github.com/BinhNguyen1912/restaurant-management-system-FE/tree/review/prod-readiness)
- Bản sửa đối soát ghép theo chi nhánh (§0.1 #28): [`reconciliation-check.ts`](https://github.com/BinhNguyen1912/restaurant-management-system/blob/main/src/routes/reconciliation/reconciliation-check.ts) · [`reconciliation.service.ts`](https://github.com/BinhNguyen1912/restaurant-management-system/blob/main/src/routes/reconciliation/reconciliation.service.ts)
- BE và FE của **cùng một đợt phải đi cùng nhau**: `pay all` đổi `GET → POST` ở đợt 1, `/invoices`
  chỉ tồn tại từ đợt 3. Merge lệch nhau giữa hai repo là chỗ hay sinh lỗi gọi sai endpoint.

> Cả sáu đợt vào `main` **không có review độc lập** (chỉ có CI xanh: typecheck, unit, `next build`,
> và E2E trên Postgres/Redis dựng mới). Chỗ nên có người đọc lại diff: bút toán đảo khi huỷ đơn,
> quyết toán cọc, ghép bút toán theo chi nhánh, mức cọc do BE chốt (§0.2), và nay thêm hai đường
> cùng ghi lại tiền của một đơn — `voidOrderItem` (đợt 3) và `redeemPoints` (đợt 1: tính lại
> `subtotal` từ dòng món, đã sửa để bỏ dòng đã huỷ) — cùng phép chia thuế theo nhóm mức và quy
> tắc \"một mức thì làm tròn một lần, nhiều mức thì làm tròn từng nhóm\" (đợt 6, §0.1 #50).

---

## 0. Trạng thái xuất phát (sau 2 vòng audit + fix)

Đo được, không phải cảm nhận:

| Hạng mục | Kết quả |
|---|---|
| `tsc --noEmit` BE | PASS |
| `tsc --noEmit` FE | PASS |
| `prisma validate` | PASS (schema + 3 migration mới) |
| Unit test BE | **279 passed / 42 suite** |
| E2E BE | 4 suite (`finance`, `inventory`, `stock-receipt`, `table-open`) — **52/52**, chạy lại sau mỗi đợt sửa auth (3 lần liên tiếp trên DB dựng lại từ đầu ở đợt trước); CI cũng xanh trên Postgres+Redis mới |
| `npm audit --omit=dev` | BE: 35 lỗ hổng (1 critical) · FE: 18 (1 critical) |
| Lỗi chặn production đã **sửa** | 36 (danh sách §0.1) |
| Lỗi chặn production **còn lại** | 2 nhóm — 1 BLOCKER + 1 HIGH (danh sách §0.2) |

> Số trong bảng trên là mốc **lúc lập kế hoạch**. Số đo lại mới nhất: §0.3.

### 0.1 Đã sửa (có test chứng minh)

| # | Lỗi | File chính | Test |
|---|---|---|---|
| 1 | `vnp_TxnRef` khác `PaymentIntent.reference` ⇒ webhook VNPay không tìm được intent, mất chốt số tiền, đơn cọc báo `amount_mismatch` dù khách đã bị trừ tiền | `src/shared/service/vnpay.service.ts` | `vnpay-txnref.spec.ts` |
| 2 | `GET /guest/listGuests` trả khách **mọi chi nhánh** kèm `token` QR của bàn (chiếm được phiên khách bàn khác) | `guest.repo.ts`, `guest.service.ts`, `guest.controller.ts`, `guest.model.ts` | build + review |
| 3 | Socket: khách tự join `ManagerRoom` nhận đơn/tiền toàn chuỗi; `guest-send-message` tin `guestId` từ body | `app.gateway.ts`, `webSocket.adapter.ts` | build + review |
| 4 | Mỗi lần restart, tồn kho Redis bị ghi đè bằng Postgres ⇒ hoàn lại phần đã bán của đơn đang chờ job ⇒ bán âm | `cacheLoader.service.ts` | `cacheLoader.service.spec.ts` |
| 5 | Job tồn kho ghi **số tuyệt đối** ⇒ xoá hàng vừa nhập; nhánh đơn đặt bàn thiếu `deducted`; lỗi transaction không hoàn Redis | `inventory.processor.ts`, `shared-orders.repo.ts` | `inventory.processor.spec.ts` |
| 6 | Báo cáo/dashboard kỳ đang mở bị "đóng băng" ở lần tính đầu tiên trong ngày | `reports.service.ts` | `reports-projection.spec.ts` |
| 7 | Nhân viên đã xoá/khoá vẫn dùng hệ thống tới khi token hết hạn | `access-token.guard.ts` | `access-token.guard.spec.ts` |
| 8 | Đóng ca: `Number("1.000.000")` → `NaN` → `null` → BE coerce thành **0** ⇒ đóng ca 0đ, tự sinh bút toán thiếu quỹ cả két | `cash-shift-board.tsx`, `cash-shift.model.ts` | `cash-shift.model.spec.ts` |
| 9 | Khách refresh token gọi sai route (404) + RT không rotate + cookie `expires` sai (`ext`) | `apiRequest/guest.ts`, `guest.controller.ts`, `guest.repo.ts`, `refresh-token/route.ts` | build + review |
| 10 | `deploy:prepare:prod` chạy `create-permissions` ⇒ mỗi deploy xoá quyền đã tick trên UI + khởi động app thứ hai ghi đè Redis | `package.json`, `docs/deploy.md` | review |
| 11 | Phiếu nhập hàng ghi `stock: newStock` tuyệt đối ⇒ 2 phiếu đồng thời mất 1 | `ingredient.repo.ts` | `createStockReceipt` dùng `increment` |
| 12 | Ghi chéo chi nhánh ở `table-node` (sửa/mở/đóng/xoá/batch) và `PUT /orders/:id`; `GET /tables` thiếu `roleName` ⇒ ADMIN 403 | `table-node.repo/service/controller.ts`, `orders.service/controller.ts`, `table.service/controller.ts` | `tsc` + review |
| 13 | Sửa số lượng/giảm giá không tính lại tiền (và sửa tiền đơn đã thu) | `shared-orders.repo.ts` (`updateOrder`) | `order-status-machine.spec.ts` |
| 14 | Huỷ đơn đã thu: **không** đảo sổ, **không** hoàn kho, **không** đảo COGS, **không** nhả voucher; `PAID→CANCELLED` lọt | `shared-orders.repo.ts` (`refundPaidOrder`, `computeOrderIngredientUsage`) | `order-status-machine.spec.ts` + e2e |
| 15 | `LedgerEntry/LedgerLine/AuditLog` append-only chỉ bằng quy ước | `prisma/migrations/20261127000000_ledger_append_only` | migration + e2e (`UPDATE` phải lỗi) |
| 16 | Đối soát báo lệch giả: bỏ sót `RESERVATION_DEPOSIT`, cộng cả `CASH_MOVEMENT/CASH_VARIANCE` | `shared/constants/ledger.constant.ts`, `reconciliation.service.ts`, `ledger-entry.repo.ts` | review |
| 17 | Voucher: 2 request đồng thời cùng vượt `usageLimit`; huỷ đơn không nhả lượt | `prisma/migrations/20261127010000_voucher_used_count`, `voucher.service.ts`, `shared-orders.repo.ts` | `voucher.service.spec.ts` |
| 18 | Mở ca không ghi bút toán tiền lẻ đầu ca ⇒ sổ quỹ thiếu đúng `openingFloat` | `prisma/migrations/20261127020000_shift_opening_float`, `cash-shift.service.ts`, `cash-shift.repo.ts` | review + e2e |
| 19 | Thu tiền "pay all" bằng **GET** (prefetch/retry gọi hộ), 1 click không xác nhận, không ghi phương thức | `orders.controller/service/repo.ts`, `orders.model/dtos.ts`, `test/finance.e2e-spec.ts` | e2e (đã đổi sang POST) |
| 20 | FE không invalidate sổ quỹ/sổ cái/báo cáo sau khi thu tiền; badge "Đã thanh toán" chỉ cộng `items[0]` | `useOrder.ts`, `order-guest-detail.tsx` | `tsc` + review |
| 21 | VNPay redirect về `/payment-success` (và `payment-failed/error`) bị **404** vì FE không có route | `src/app/payment-success|payment-failed|payment-error/page.tsx` + `apiRequest/order.ts` | `tsc` + smoke test |
| 22 | Double-submit khi đặt món / tạo đơn ⇒ 2 đơn, thu tiền 2 lần | `menu-order.tsx`, `add-order.tsx` | `tsc` + review |
| 23 | Refresh token nhân viên lưu plaintext, không rotate, không thu hồi khi xoá user | `prisma/migrations/20261128000000_refresh_token_rotation`, `auth.repo.ts`, `auth.service.ts`, `token-hash.ts`, `shared-refreshToken.ts`, `users.service.ts` | `auth.service.refresh.spec.ts`, `token-hash.spec.ts` |
| 24 | Cọc reservation: BE tính một số, VNPay thu số khác — `Payment.amount` ghi số client gửi, tiền thu theo `expectedDeposit` ⇒ lệch tới 1.000đ, và chính con số client đó đi vào bút toán quyết toán cọc; cọc lệch trả **500** thay vì 400; `depositPercent` lạ (40%) nổ 500 | `src/shared/service/deposit-policy.ts`, `src/routes/reservation/reservation.repo.ts`, `src/routes/orders/orders.dtos.ts` | `deposit-policy.spec.ts` |
| 25 | Đơn đặt bàn có preorder **không thể thu tiền**: `payOrdersByGuest` đòi `Payment.amount === grandTotal` trong khi `Payment.amount` là tiền cọc; và nó ghi `Nợ CASH = grandTotal` **rồi** thêm bút toán tất toán cọc ⇒ doanh thu và tiền mặt bị đếm hai lần | `src/routes/orders/orders.repo.ts`, `src/shared/service/order-ledger-lines.ts`, `deposit-settlement.ts` | `order-ledger-lines.spec.ts`, `orders-deposit-settlement.spec.ts` |
| 26 | Lần thu thứ hai (phần còn lại) không có chỗ ghi: `Order.paymentId` đã trỏ vào Payment cọc (`SUCCESS`) nên `updateMany({ status: PENDING })` khớp 0 dòng | `prisma/migrations/20261128010000_payment_order_link`, `prisma/schema.prisma` (`Payment.orderId`) | `orders-deposit-settlement.spec.ts` |
| 27 | Bút toán thu tiền dùng chung một khoá idempotency cho cả lần thu cọc và lần thu nốt ⇒ lần thứ hai bị coi là bản trùng và mất bút toán | `src/routes/orders/orders.repo.ts` (`cash:deposit-settle:<paymentId>`) | `orders-deposit-settlement.spec.ts` |
| 28 | Đối soát gán bút toán cho payment **chỉ theo `refId`**, bỏ qua chi nhánh ⇒ một bút toán thu tiền ở chi nhánh khác trùng `refId` (bút toán giả của test báo cáo dùng `refId` 1,2,3,9,11; hoặc DB bị reset/import làm sequence id Payment đếm lại) bị quy cho payment thật ⇒ báo lệch giả `DUPLICATE`, `MATCHED = 0` | `src/routes/reconciliation/reconciliation-check.ts` (`selectEntriesForPayment`), `reconciliation.service.ts` | `reconciliation-check.spec.ts` (4 ca) + e2e trên DB dựng mới |
| 29 | Mức cọc reservation do **client** quyết: `depositAmount` nằm trong body tạo reservation nên con số đó đi vào `Payment.amount`, số VNPay thu và bút toán quyết toán cọc | `src/routes/reservation/reservation.model.ts` (bỏ `depositAmount` khỏi `reservationBodySchema`), `reservation.repo.ts`, `src/shared/service/deposit-policy.ts` | `reservation-deposit-input.spec.ts`, `deposit-policy.spec.ts` |
| 30 | `/auth/login` không đếm lần sai ⇒ dò mật khẩu không giới hạn; chỉ có throttler 40 request/phút/IP vừa chặn nhầm nhiều chi nhánh dùng chung một IP văn phòng, vừa không chặn được kẻ đổi IP | `prisma/migrations/20261128020000_login_lockout`, `src/routes/auth/login-lockout.ts`, `auth.service.ts`, `auth.repo.ts`, `auth.error.ts`, `audit-log.service.ts` | `login-lockout.spec.ts`, `auth.service.lockout.spec.ts` |
| 31 | OTP: mã lưu **plaintext**, không đếm lượt nhập sai, mã cũ vẫn sống sau khi phát mã mới (mỗi mã là dòng vô danh nên không có chỗ gắn bộ đếm); `createVerificationCode` còn nuốt lỗi vì `try { return promise } catch` thiếu `await` ⇒ trả `undefined` mà không ném | `prisma/migrations/20261128030000_otp_hash_and_attempts`, `src/routes/auth/otp-policy.ts`, `auth.service.ts`, `auth.repo.ts`, `auth.model.ts`, `auth.error.ts` | `otp-policy.spec.ts` (10 ca), `auth.service.otp.spec.ts` (10 ca) |
| 32 | Không huỷ được **một món**, chỉ huỷ được cả đơn ⇒ "khách trả lại 1 đĩa" phải huỷ cả bill. Nay dòng bị huỷ **giữ nguyên** với `voidedAt/voidedById/voidReason` (không xoá, không trừ số lượng) để đối soát, hoàn kho đúng phần nguyên liệu của món đó, và mọi chỗ tính tiền lọc `voidedAt: null`. Kèm ba chỗ khác vẫn cộng tiền dòng đã huỷ: `redeemPoints` tính lại `subtotal` từ dòng món ⇒ **thu thừa** đúng phần vừa trả khách; `reports.revenueByItem`; `cogs.postOrderCogs` (giá vốn của món đã hoàn kho) | `shared-orders.repo.ts`, `orders.service.ts`, `customer.repo/service.ts`, `reports.repo.ts`, `cogs.service.ts`, `prisma/migrations/20261128140000_order_item_void_deposit_kind_invoice` | `invoice-void-item.e2e-spec.ts` (2 ca — đã chứng minh **đỏ** trên mã cũ: `subtotal` nhảy về 90.000) |
| 33 | Cấp **phiếu tính tiền** (không phải hoá đơn điện tử): số phiếu `{mã chi nhánh}-{năm}-{000001}` cấp một lần cho mỗi đơn, header lấy từ chi nhánh (logo/tên/địa chỉ/ĐT/MST), FE in + tải HTML. Kèm hai lỗi hiển thị: cờ huỷ món bị Zod **cắt** ở response schema nên FE và trang khách không bao giờ thấy, và trang khách tự xem đơn vẫn cộng món đã huỷ vào tổng tiền | `src/routes/invoice/*`, `orders.model.ts`, `guest.model.ts`, `prisma/migrations/20261128141000_audit_order_item_void_invoice`, FE `order-list.tsx`, `order-statics.tsx`, `order-invoice-dialog.tsx`, `receipt-html.ts` | `item-void-schema.spec.ts` + e2e; nội dung tờ phiếu chạy thật 10/10 (thoát ký tự, giờ VN, VAT, tổng) |
| 34 | `/audit-logs` trả **500**: `AuditLogResSchema.action` là enum zod **đóng** nhưng được chép tay song song với union TS ở `audit-log.service.ts`; hai danh sách lệch nhau **8 action đã có trong DB** (`POINTS_REDEEMED`, `CONSENT_RECORDED`, `CUSTOMER_ANONYMIZED`, `CUSTOMER_NOTE_UPDATED`, `TWO_FACTOR_ENABLED/DISABLED/RESET`, `LOGIN_LOCKED`) ⇒ chỉ một dòng như vậy là cả endpoint ném lỗi serialize, đúng lúc cần xem ai đã huỷ món. Nay `AUDIT_ACTIONS`/`AUDIT_ENTITY_TYPES` là nguồn duy nhất, model suy ra bằng `z.enum(...)` | `audit-log.service.ts`, `audit-log.model.ts`, FE `audit-log.schema.ts`, `audit-log-table.tsx` | `invoice-void-item.e2e-spec.ts` (`GET /audit-logs` — đỏ trước, xanh sau) |
| 35 | FE **không gửi một header bảo vệ nào**: site khác nhúng iframe được, thiếu `nosniff`/HSTS/`Referrer-Policy`, không CSP. Nay `next.config.mjs` có `headers()` cho mọi route + `poweredByHeader: false`. `script-src` vẫn phải giữ `'unsafe-inline'` (Next 14 chèn script inline cho hydration — bỏ được chỉ khi chuyển nonce + middleware, mà nonce ép **mọi** trang thành dynamic render), nên CSP này chặn script ngoài/`eval`/`<object>`/đổi `<base>`/form ra ngoài/nhúng iframe, **không** chặn inline script. `connect-src`/`img-src` siết theo `NEXT_PUBLIC_URL` để không tự bắn chân khi deployment còn chạy http | FE `next.config.mjs`, FE `docs/deploy.md` | chạy thật `node server.js` (đúng đường production) rồi `curl -D -`: đủ 7 header, không còn `X-Powered-By`; ba nhánh `prod+https` / `prod+http` / `dev` cho CSP đúng như thiết kế |
| 36 | Throttler khoá **theo IP**: nhiều người chung một IP (phòng kế toán, NAT nhà mạng) ăn chung xô 40 request/phút — quán đông là 429 hàng loạt, còn kẻ tấn công chỉ cần đổi IP là có xô mới. Nay đã đăng nhập thì khoá `user:<userId>` (guard chạy sau `AuthenticationGuard` nên `request.user` là người thật, không phải giá trị client tự khai); chỉ rơi về `ip:<IP client sau proxy>` khi chưa đăng nhập | `src/shared/guard/throttler-behind-proxy.guard.ts` | `throttler-behind-proxy.guard.spec.ts` (6 ca: chung IP vẫn khác xô, `userId=0` không rơi về IP, lấy IP client qua `X-Forwarded-For`) |
| 37 | BE `npm audit --omit=dev`: **34 lỗ hổng / 21 high**; `bull` (kéo theo bởi `@nestjs/bull`) là gói **không có bản vá**, mà `reminder-cron.service.ts` là chỗ duy nhất còn dùng nó trong khi queue thật là bullmq. Nay: gỡ `@nestjs/bull` + `bull`, nâng `zod`/`axios`/`lodash`/`moment`, thêm `overrides` cho `express`/`body-parser`/`qs`/`path-to-regexp`/`multer`/`ws`/`jws`/… → **14 lỗ hổng / 7 high / 0 critical**, phần còn lại ghi rõ vì sao chưa chạm được (Nest 12, Prisma 7, pattern không đến từ request) | `package.json`, `src/job/reminder-cron.service.ts`, `docs/dependency-audit.md` | `tsc` · `eslint src` · 429 unit · 142 e2e `--runInBand` · `nest build`; riêng `multer` 1→2 phải probe tay 5 ca vì e2e **không có** test upload — 5/5 pass |
| 38 | Không có đường **chuyển bàn**: khách xin đổi bàn thì phải "huỷ đơn + tạo lại", mất phần đã báo bếp và hoá đơn cũ vẫn nằm trong sổ. Nay `POST /orders/:id/transfer-table` chỉ đổi **chỗ ngồi**, tiền của đơn không đổi. Bất biến: bàn đích phải **cùng chi nhánh**, đang trống, chưa đặt trước; bị chiếm bằng `updateMany` có điều kiện trong WHERE nên hai thu ngân chuyển cùng lúc về một bàn thì **đúng một người thắng**; phiên QR của khách **đi theo đơn**; bàn cũ chỉ trả về trống khi không còn đơn sống (kể cả `COMPLETED` chưa thu — nếu không, chuyển bàn thành đường vòng qua `closeTable`) và không còn khách nào; đơn đã thu tiền/đã huỷ/không gắn bàn thì không chuyển. Audit `ORDER_TABLE_TRANSFERRED` (bàn cũ → bàn mới, có lý do) ghi trong cùng transaction | `src/shared/shared-repository/shared-orders.repo.ts`, `src/routes/orders/*`, migration `20261129020000_audit_order_table_transferred` | `test/order-transfer-table.e2e-spec.ts` (14 ca: happy path + tiền/bàn cũ/khách/audit, bàn cũ còn đơn hoặc còn khách ⇒ không đóng, bàn đích bận 409 · đặt trước · hỏng · cùng bàn, đơn PAID/CANCELLED/không bàn, bàn chi nhánh khác, thu ngân chi nhánh khác, 2 thu ngân song song ⇒ `[201, 409]`, `/audit-logs` vẫn đọc được) |
| 39 | Không có đường **gộp đơn**: hai bàn nhập chung thì phải "huỷ cả hai + gọi lại từ đầu", mất phần đã báo bếp và mất dấu vết. Nay `POST /orders/:id/merge-into` dồn **dòng còn sống** sang đơn đích, huỷ đơn nguồn, và **tính lại tiền đơn đích từ món** (`computeOrderMoney`, cùng hàm với tạo/sửa đơn) — `Payment.amount` cập nhật nếu khách chưa trả, nên con số trên phiếu không lệch số phải thu. Chặn khi tiền đã chốt: đơn đã thu (kể cả thu một phần qua `settlingPayments`), đơn **đã cấp phiếu** (một trong hai phía), đơn nguồn đang có giảm giá/voucher/điểm; đơn đích phải còn MỞ. Dòng đã huỷ món **ở lại** đơn nguồn (dồn đi thì phiếu khách kia có món họ không gọi). Đơn nguồn bị huỷ bằng `updateMany` có điều kiện `status` đã đọc ⇒ hai thu ngân cùng gộp một đơn thì đúng một người thắng. Nguyên liệu đã trừ và bút toán giá vốn **không** hoàn/đảo: món vẫn được nấu và bán, chỉ là bán trên đơn đích; audit ghi cả hai mã đơn để đối soát. Tách helper `releaseTableIfEmpty` dùng chung với chuyển bàn | `src/shared/shared-repository/shared-orders.repo.ts`, `src/routes/orders/*`, `src/shared/models/shared-order.model.ts`, migration `20261129030000_audit_order_merged` | `test/order-merge.e2e-spec.ts` (15 ca: happy path + tiền/`Payment.amount`/bàn/audit, dòng đã huỷ ở lại & không tính tiền, bàn nguồn còn đơn hoặc còn khách ⇒ không đóng, 2 thu ngân song song ⇒ một thắng và món **không** nhân đôi, gộp vào chính nó, đơn nguồn/đích đã thu, đơn đã huỷ, phiếu ở nguồn/đích, giảm giá ở nguồn, đích `COMPLETED`, thu ngân chi nhánh khác, `/audit-logs` vẫn đọc được) |
| 40 | Chưa ai mở **trình duyệt thật** để kiểm UI — các cổng trước chỉ có `tsc`/`build`/e2e API, nên lỗi chỉ hiện lúc render vẫn lọt. Nay chạy app thật (BE `main` + `next dev`) và điều khiển **Chrome thật** qua `playwright-core` (không tải browser, dùng Chrome của máy): chụp ảnh từng bước, ghi `console`/`pageerror`/mọi response ≥ 400. Luồng gộp đơn chạy đúng đầu-cuối: toast "Đã gộp 1 dòng món — đơn nhận giờ là 76.000 ₫", hộp thoại tự đóng, dòng đơn nguồn đổi sang "Từ chối" sau khi bảng tự làm mới, DB đúng (nguồn `CANCELLED` còn 0 dòng, đích 76.000 ở cả `Payment.amount`, bàn nguồn trả về trống, audit `ORDER_MERGED` có lý do gõ trên màn hình). Sáu lỗi thật phát hiện **và đã sửa**: (1) ô "Món ăn" đọc thẳng `items[0].product.images[0]` ⇒ **một dòng dữ liệu xấu làm trắng cả trang đơn**; (2) `GET /orders/:id` bị `OrderDetailSchema` **cắt sạch trường tiền** (Prisma `include` vẫn đọc đủ cột) ⇒ phiếu tính tiền in `NaN đ`; (3) `fallbackSrc` trỏ `/placeholder-food.jpg` trong khi file thật là `.svg` ⇒ mọi món chưa có ảnh hiện icon ảnh vỡ + một 400 mỗi ảnh; (4) CSP thiếu `fonts.googleapis.com`/`fonts.gstatic.com` ⇒ chặn stylesheet font; (5) `SafeImage` (function component, không ref) làm con của `PopoverTrigger asChild`; (6) `order-statics` gọi `getOrdersList(undefined)` ⇒ `GET /orders` 404 mỗi lần mở trang, và bảng đơn (fetch tay, không phải React Query) **không** tự làm mới sau gộp/chuyển bàn/huỷ món | FE `order-table-columns.tsx`, `order-invoice-dialog.tsx`, `order-table.tsx`, `order-statics.tsx`, `SafeImage.tsx`, `next.config.mjs`; BE `orders.model.ts` | Chrome thật (`playwright-core`) 9 ảnh: gộp đầu-cuối + toast + bảng tự làm mới + console sạch (chỉ còn `404 /invoices/order/:id` khi đơn chưa cấp phiếu, đúng nghĩa); `test/order-detail-money.e2e-spec.ts` chặn hồi quy trường tiền; `tsc` · `eslint src` · `nest build` · unit · e2e BE; FE `tsc` · `next build` |
| 41 | **VAT không đi theo đơn**: đơn đã snapshot `taxRate`/`serviceChargeRate`, nhưng công tắc `pricesIncludeTax` (giá menu đã gồm VAT chưa) lại được đọc **trực tiếp từ chi nhánh** ở cả bốn chỗ tính lại tiền. Chủ quán bật/tắt công tắc đó — hoặc đổi VAT 8% → 10% đầu năm — trong lúc còn đơn chưa thu tiền thì **cùng một đơn được hiểu hai cách**: trích thuế ra khỏi tổng hay cộng thuế lên trên (đơn 100.000 đ, VAT 8% + phí 5%: 105.000 đ vs 115.500 đ), và khách đã được báo giá một đằng. Nay `Order.pricesIncludeTax` là cột snapshot (migration `20261129120000`), ghi lúc tạo đơn; huỷ món / đổi số lượng-giảm giá / gộp đơn / đổi điểm đọc từ đơn; phiếu tính tiền chụp đúng công tắc **của đơn** thay vì của chi nhánh lúc in. Kèm một lỗi cùng họ với #40: `VoidOrderItemResSchema` cắt `taxRate`/`serviceChargeRate`/`pricesIncludeTax` ⇒ FE nhận số tiền nhưng không biết VAT mấy % để in dòng "VAT đã gồm trong giá" | `prisma/schema.prisma` + migration `20261129120000_order_prices_include_tax_snapshot`, `shared-orders.repo.ts`, `customer.repo.ts`, `customer.service.ts`, `invoice.repo.ts`, `orders.model.ts` | `test/order-tax-snapshot.e2e-spec.ts` (3 ca: đổi chi nhánh giữa chừng rồi huỷ món / gộp đơn / cấp phiếu — số tiền phải giữ cách tính cũ) + `tsc` · `eslint src` · `nest build` · 429 unit · 175 e2e / 17 suite |
| 42 | **VAT trích sai nguồn**: giá menu đã gồm VAT mà có phí phục vụ thì toàn bộ thuế bị trừ vào doanh thu **món** — `REVENUE_FOOD` hụt đúng phần VAT của phí, `SERVICE_CHARGE` ghi khống phần đó (1.000 đ + phí 10% + VAT 8%: sổ ghi doanh thu món 919 đ thay vì 926 đ, phí 100 đ thay vì 93 đ). Nay `splitTaxByBase` chia thuế theo tỉ lệ **nguồn** và dồn phần dư làm tròn về phí, nên `goodsVat + serviceVat` luôn bằng `taxTotal` — báo cáo đọc lại từ sổ cái nên sổ và báo cáo cùng đúng. Bút toán cũ không có cờ `pricesIncludeTax` thì suy ra từ `grandTotal` (đã gồm thuế hay cộng thêm) nên dữ liệu backfill vẫn ghi đúng | `order-money.ts` (`splitTaxByBase`), `order-ledger-lines.ts`, `orders.repo.ts`, `vnpay.service.ts` | `order-money.spec` + `order-ledger-lines.spec` (gồm thuế / cộng thêm / đơn cũ suy ra), `finance.e2e-spec` ca số dư sổ cái; 433 unit · 175 e2e / 17 suite |
| 43 | **Cột "Giảm giá"/"Tip" của báo cáo luôn 0 và `gross` hụt đúng phần VAT**: sổ cái không ghi dòng `DISCOUNT`, tip cũng không có dòng nào nên chui vào `ROUNDING_ADJUSTMENT` (tài khoản chỉ được lệch ≤ 1đ). Nay giảm giá đọc từ `Order.discountTotal` snapshot và quy về doanh thu **thuần** (100 đ giảm, VAT 8% đã gồm trong giá ⇒ cột ghi 93 đ), `gross` = doanh thu món + giảm giá, tip ghi Có `TIP_PAYABLE`, bút toán hoàn tiền trả lại cả phần giảm giá. Chọn đọc từ đơn thay vì ghi dòng `DISCOUNT` vì bút toán là append-only: ghi vào sổ thì báo cáo quá khứ sai vĩnh viễn, còn đọc từ đơn thì `recompute` sửa được cả ngày cũ (ADR 0002) | `src/routes/reports/revenue-summary.ts`, `reports.repo.ts`, `reports.service.ts`, `src/shared/service/order-ledger-lines.ts`, `docs/adr/0002-giam-gia-tip-tren-bao-cao.md` | `revenue-summary.spec` (4 ca: thuần, chưa gồm VAT, hoàn tiền, không cộng trùng), `order-ledger-lines.spec` (tip), `finance.e2e-spec` (đơn có voucher → báo cáo); 438 unit · 176 e2e / 17 suite |
| 44 | **`ROUNDING_ADJUSTMENT` nuốt lệch lớn**: đơn có tổng không khớp phần cấu thành vẫn ghi sổ "cân" bằng cách đẩy toàn bộ chênh lệch vào tài khoản làm tròn — doanh thu bị bịa/giấu mà không ai thấy. Nay chỉ cho lệch ≤ 1đ (đúng sai số đồng của VND); lớn hơn ném `Error.LedgerRoundingTooLarge`, transaction cuộn lại, đơn vẫn `PENDING`, **không** bút toán nào được ghi. Dòng `amount = 0` cũng không sinh (DB cấm `amount > 0`). Hai lớp chặn khác vẫn giữ: đối chiếu số tiền payment trước, rồi mới tới sổ. | `order-ledger-lines.ts` | `order-ledger-lines.spec` (lệch 1đ ghi / lệch 19.000đ ném), `finance.e2e-spec` (sửa `discountTotal` của đơn rồi thu tiền → 400 + không có bút toán); 438 unit · 177 e2e / 17 suite |
| 45 | **Rào append-only ở DB có thật, nhưng đường dọn test đi xuyên qua nó — và đi xuyên thất bại trong im lặng**: trigger từ migration `20261127000000` chặn UPDATE/DELETE trên `LedgerEntry`/`LedgerLine`/`AuditLog`, còn `finance.e2e-spec` vẫn xoá thẳng bằng `deleteMany`; `attempt()` chỉ `console.warn` nên **11 chỗ dọn dẹp hỏng mỗi lượt chạy** và DB dùng chung tích bút toán + nhật ký (bảng cân sổ toàn cục đỏ dần: 2 bút toán nháp lệch còn lại từ chính các lần chạy trước). Nay `test/helpers/purge-append-only.ts` mở cờ `app.allow_ledger_delete` **trong đúng transaction** (`SET LOCAL` chỉ có tác dụng trên connection đang mở, mà Prisma dùng pool) và 11 chỗ đó đi qua helper. Kèm theo: `ledger_entry_guard` khoá luôn **nội dung** bút toán (chi nhánh, `refType`/`refId`, khoá idempotency, `requestHash`, `currency`, `occurredAt`, `reversalOfId`) — trước đó một bút toán DRAFT vẫn sửa được `refId` rồi POSTED, tức bút toán của sự kiện này có thể trỏ sang đơn khác mà vẫn "hợp lệ" ở tầng DB | `test/helpers/purge-append-only.ts`, `test/finance.e2e-spec.ts`, migration `20261129150000_ledger_entry_content_lock` | `test/ledger-append-only.e2e-spec.ts` (6 ca: POSTED không sửa/xoá được cả bút toán lẫn dòng, DRAFT không đổi nội dung rồi POSTED, thu tiền thật vẫn qua rào, `AuditLog` không sửa được, cờ chỉ mở trong transaction tự nguyện) + `finance.e2e-spec` sạch cảnh báo dọn dẹp |
| 46 | **`PrismaService` không trả connection khi app đóng**: thiếu `onModuleDestroy` nên `app.close()` chỉ đóng HTTP server, pool Prisma (mặc định `số_core × 2 + 1`, máy 8 core = 17) nằm lại tới khi tiến trình chết. Chạy e2e tuần tự — đúng cách CI chạy (`--runInBand`) — thì 19 suite × 17 connection vượt `max_connections` = 100 và cả lượt chạy chết với "too many clients already", một lỗi không nói gì về code đang sai ở đâu (nó giết cả `order-detail-money` lẫn `customer-anonymize` khi vừa thêm 2 spec) | `src/shared/service/prisma.service.ts` | e2e tuần tự 19 suite / 188 test xanh liên tục sau khi sửa; trước đó tái hiện được bằng 2 suite đỏ vì hết connection |
| 47 | **Hoàn tiền khi huỷ đơn đã thu: không có đường gọi tới được, và đơn có cọc thì đảo sổ hỏng trong im lặng.** Ba lỗi chồng lên nhau: (1) `UpdateOrderSchema` bắt buộc `skuId`+`quantity`, mà gửi `quantity` trên đơn đã thu thì chặn ở `Error.OrderAlreadyPaidCannotChangeMoney` (guard so theo *sự có mặt* của `quantity`, không so số) ⇒ API **không có** cách nào huỷ một đơn đã thu, tức nhánh hoàn tiền là code chết; FE cũng ẩn nút huỷ khi `paid`; (2) `refundPaidOrder` tìm bút toán theo `Order.paymentId`, nhưng đơn có cọc thu phần còn lại bằng **Payment mới** (`collected`) và bút toán mang `refId` của payment đó ⇒ không tìm ra, `if (original)` bỏ qua, **doanh thu của đơn đã huỷ ở lại sổ** mà không lỗi nào nổi lên (sổ vẫn "cân"); (3) cùng lúc đó nó đánh `Payment` cọc là `REFUNDED` dù tiền cọc chưa về tay khách. Nay `quantity`/`skuId` tuỳ chọn, và **huỷ đơn thì bỏ qua sửa món** (`quantityChanged = … && !cancelled`) — huỷ là đơn chết, mọi con số đã chốt và được đảo bằng bút toán, nên không phụ thuộc việc client gửi `skuId` nào; bút toán đảo tìm theo **đơn** (`LedgerLine.orderId`, fallback `refId` cho dữ liệu cũ) nên đảo được **mọi** lần thu; chỉ `Payment` thực sự được trả tiền mới thành `REFUNDED` (cọc giữ `SUCCESS` vì bút toán đảo trả nó về `DEPOSIT_LIABILITY` — tiền còn nợ khách, trả cọc là thao tác riêng); mỗi bút toán gốc có đúng một bút toán đảo (`refund:entry:<id>` + `reversalOfId UNIQUE`) | `shared-orders.repo.ts`, `src/shared/models/shared-order.model.ts` | `test/refund-reversal.e2e-spec.ts` (3 ca: huỷ đơn đã thu → đảo bù **từng dòng** ngược chiều, doanh thu và tiền mặt của đơn về 0, `Payment` `REFUNDED`, audit có lý do, `Σ Nợ = Σ Có` = 0; huỷ lần hai không sinh bút toán đảo thứ hai; đơn có cọc — hình dạng thật của `orders.repo` khi `settled > 0`) |
| 48 | **Dọn dữ liệu test lại đẻ ra "bút toán lệch"**: khi viết test cho #47, teardown xoá **dòng** sổ trước rồi mới xoá **bút toán**, nên bút toán không khớp điều kiện bị bỏ lại với **0 dòng** — vừa là rác vĩnh viễn (append-only, không xoá được bằng tay), vừa làm bảng cân sổ toàn cục đỏ dần (17 → 21 sau hai lượt). Nay gom `entryIds` **trước** khi xoá bất cứ thứ gì, và giới hạn `refType` khi gom (`refId` chỉ là số, trùng nhau giữa các loại sự kiện là bình thường — gom rộng là xoá nhầm bút toán thật). Đã dọn 25 bút toán rỗng + 6 payment rác còn lại từ các lượt chạy nháp | `test/refund-reversal.e2e-spec.ts` | e2e tuần tự 20 suite / 191 test xanh, `unbalancedEntries` = 0 sau mỗi lượt |
| 49 | **FE: đường huỷ đơn là code chết, và sau khi BE sửa thì nó nói dối về tiền.** `setCancelRequest` được gọi nhưng **không hộp thoại nào render `cancelRequest`** (`confirmCancel` không nằm trong JSX) ⇒ chọn "Từ chối" ở cột trạng thái không có gì xảy ra; đây chính là lý do nhánh hoàn tiền của BE chưa từng được gọi tới. Kèm hai lỗi cùng họ: `PaymentStatus` của FE thiếu `REFUNDED`/`PARTIALLY_REFUNDED` nên `GET /orders` trả trạng thái lạ là zod chặn **cả danh sách đơn** ngay lần hoàn tiền đầu tiên; và `changeStatus` nuốt lỗi BE nên nơi gọi báo "Đã huỷ đơn và hoàn tiền" kể cả khi request 400. Nay có hộp thoại thật (lý do bắt buộc, cảnh báo **"Đơn đã thu tiền — huỷ sẽ hoàn tiền cho khách"** kèm `Số tiền hoàn`), `changeStatus` trả `boolean` và chỉ báo thành công khi BE nhận, danh sách đơn được tải lại sau khi huỷ | FE `order-table.tsx`, `constants/type.ts`, `ValidationSchemas/{payment,guest}.schema.ts` | Chrome thật (`playwright-core`, dùng Chrome của máy): đơn 33.600 đ đã thu → chọn "Từ chối" → hộp thoại hiện cảnh báo + "Số tiền hoàn: 33.600 ₫" → nhập lý do → "Huỷ và hoàn tiền" → toast xanh, **0 response ≥ 400**; DB: đơn `CANCELLED`, payment `REFUNDED` 33.600/33.600, `REFUND` đảo `ORDER_PAID_CASH` (memo = lý do gõ trên màn hình), `REVERSAL` đảo giá vốn, doanh thu + tiền mặt của đơn = 0, audit `PAYMENT_REFUNDED`. Ảnh: `.scratch/ui-cancel-dialog.png`, `.scratch/ui-cancel-done.png`. FE `tsc` · `next build` |
| 50 | **VAT là MỘT mức cho cả đơn, trong khi luật đánh thuế theo LOẠI HÀNG.** `Branch.taxRate` là mức duy nhất, chụp vào `Order.taxRate`; quán có bia thì hoặc khai 8% cho bia (**thiếu thuế**, sai khi quyết toán) hoặc khai 10% cho cơm (**thu thừa của khách**), và hoá đơn không thể hiện được mức của từng dòng — thứ cơ quan thuế đối chiếu. Nay mức thuế khai theo MÓN (`Product.taxRate`, NULL = theo chi nhánh), snapshot lên dòng món (`ProductSKUSnapshot.taxRate`) để đổi mức về sau không làm sai hoá đơn đã in. `computeOrderMoney` tính thuế theo **nhóm mức**: giảm giá chia về nhóm theo tỉ lệ doanh số (phần dư dồn nhóm cuối để Σ base = `taxableBase` đúng từng đồng), phí phục vụ chịu mức mặc định của đơn, và trả `taxLines: [{rate, base, tax}]`. Đơn MỘT mức (kể cả mọi đơn đang có) đi đúng công thức cũ nên **không đổi một đồng nào**; `revenue`/`serviceNet` vẫn chia thuế về nguồn theo tỉ lệ trong **cả hai** trường hợp — vì `buildOrderLedgerLines` chia đúng như vậy khi ghi sổ, chia khác là đơn trộn mức lệch sổ vài đồng. Phiếu chụp `Invoice.taxLines` (JSON) + mức của từng dòng trong `itemsSnapshot`; nếu Σ các mức không khớp `taxTotal` thì in MỘT dòng theo mức của đơn thay vì in bảng sai. FE: ô "VAT riêng của món (%)" ở form thêm/sửa món (trống = theo chi nhánh), phiếu in ghi mức cạnh từng món và một dòng VAT cho mỗi mức, màn chi tiết đơn không ghi một mức cụ thể khi đơn trộn mức | `prisma/schema.prisma` + migration `20261129160000_product_tax_rate` (`Product.taxRate`, `ProductSKUSnapshot.taxRate`, `Invoice.taxLines`), `src/shared/service/order-money.ts`, `shared-orders.repo.ts` (snapshot lúc tạo đơn + 4 chỗ tính lại), `customer.repo.ts`/`customer.service.ts`, `routes/products/product.model.ts`, `invoice.{model,repo}.ts`, `shared/models/{shared-product,shared-order}.model.ts`, `routes/orders/orders.model.ts`, FE `products/{add,edit}-product.tsx`, `receipt-html.ts`, `OrderMoneyBreakdown.tsx`, `ValidationSchemas/{product,invoice,order}.schema.ts` | `order-money.spec` 8 ca mới (cơm 8% + bia 10% đã gồm/chưa gồm VAT, giảm giá chia nhóm, phí phục vụ theo mức đơn, mọi dòng cùng một mức lạ, dòng khai đúng mức mặc định ≡ đơn cũ, dòng huỷ giá 0) + bất biến Σ thuế nhóm = `taxTotal` và `revenue + serviceNet + tax + tip = grandTotal`; `test/product-tax-rate.e2e-spec.ts` 4 ca: đơn gọi cả hai món lưu đúng mức từng dòng và tổng thuế tính tay khớp, `TAX_PAYABLE` trong sổ = `taxTotal` của đơn (bút toán cân), phiếu in ra hai mức `[10, 8]` với Σ = `taxTotal`, huỷ món bia thì phần còn lại về đúng công thức một mức; Chrome thật: phiếu `CN-Q1-2026-000001` in đúng "Cà phê sữa đá · VAT 10%", "Chè ba màu · VAT 8%", "VAT 10% (đã gồm trong giá) 2.273đ", "VAT 8% (đã gồm trong giá) 3.982đ", tổng 78.750đ (ảnh `.scratch/ui-vat-receipt.png`), form món hiện ô VAT; 454 unit · 195 e2e / 21 suite · FE `tsc` · `next build`. **Giới hạn đã biết**: cột "Giảm giá" của báo cáo quy về doanh thu thuần vẫn dùng `Order.taxRate` (mức mặc định) nên đơn trộn mức **có giảm giá** lệch ≤ giảm giá × chênh mức — VAT trên sổ vẫn chính xác vì đọc từ `TAX_PAYABLE`; giỏ món của khách vẫn hiện một mức |
| 51 | **Teardown e2e để lại chi nhánh VẪN active, và test "ADMIN là cấp tổng" so độ dài nên đỏ oan.** `branch.deleteMany` hỏng là hỏng **cả** câu lệnh khi còn khoá ngoại `NoAction` trỏ tới (`AuditLog`/`LedgerEntry`/`ReconciliationRun`, trong khi audit và bút toán POSTED là append-only ở tầng DB), nên chi nhánh test nằm lại với `isActive: true` — DB dev tích **216 chi nhánh active** sau nhiều lần chạy (mỗi lượt thêm 4) và chúng lọt vào báo cáo/tổng quan của admin. Test `finance` "ADMIN là cấp tổng" so `recompute.body.branches.length` với danh sách chụp từ trước ⇒ suite khác tạo/tắt chi nhánh xen giữa là đỏ dù không có gì sai. Nay: helper `removeBranches` (xoá từng cái, vướng khoá ngoại thì **tắt hoạt động** — tắt là đủ để nó biến khỏi mọi con số tổng) dùng chung cho 7 spec; assertion so **tập** chi nhánh còn active thay vì độ dài; `test/jest-e2e.json` đặt `maxWorkers: 1` để **local chạy đúng như CI**, không còn cờ `--runInBand` nào phải nhớ. Dòng đã tắt vẫn tích lại (vô hại, không vào con số nào) | `test/helpers/remove-branches.ts`, `test/jest-e2e.json`, `test/finance.e2e-spec.ts` + 6 spec khác | hai lượt e2e liên tiếp: 21 suite / 195 test xanh, chi nhánh active **5 → 5** (trước đó +4 mỗi lượt); 454 unit · `tsc` · `nest build` |

### 0.2 Còn lại, xếp theo mức chặn production

| # | Lỗi | Mức | Module xử lý |
|---|---|---|---|
| 1 | **Hoá đơn điện tử** vẫn chưa có: chưa có MST/tên pháp nhân trên chứng từ, chưa tích hợp nhà cung cấp, VAT một mức cho toàn chi nhánh thay vì theo món. Phiếu tính tiền (đợt 3, §0.1 #33) **không thay thế** hoá đơn — nó là phiếu thanh toán nội bộ theo mẫu của nhà hàng, không có mã của cơ quan thuế. Nếu đợt này phải xuất hoá đơn cho khách doanh nghiệp thì đây vẫn là BLOCKER | BLOCKER (pháp lý) — schema + tích hợp nhà cung cấp | M10 |
| 2 | Media chứng từ lưu ra nước ngoài; **bắt buộc** bật 2FA cho ADMIN/KE_TOAN (rào chắn `enrolmentRequired` + hai lệnh vận hành đã xong — M9 mục 5; còn màn hình enrolment ở FE và **quyết định bật** `TWO_FACTOR_ENFORCEMENT`); PII & consent (M9 mục 2/3 đã xong; refresh token — mục 23; khoá đăng nhập tạm — mục 30; OTP — mục 31; dọn nhật ký đã có cơ chế `logs:prune` **và đã đặt lịch** — M9 mục 2, còn con số §3 phải được ký) | HIGH (pháp lý) | M1, M9 |

**Cọc reservation — đã làm (mục 24–27), mức cọc do BE chốt đã xong (mục 29).** Quyết định schema đã phác
lúc lập kế hoạch (thêm bảng `OrderPayment`) **không dùng**: chỉ thêm `Payment.orderId` (nullable,
`onDelete: SetNull`), nên mọi đường đọc `Order.paymentId` giữ nguyên và báo cáo không phải sửa. Luồng thu nốt
nằm trong `payOrdersByGuest` thay vì route `settle-reservation` riêng, vì đơn có cọc và đơn thường chỉ khác nhau
ở chỗ "phần còn lại phải thu"; tách route sẽ nhân đôi toàn bộ đường thu tiền. Bút toán chỉ **một** dòng cho cả
hoá đơn: `Nợ CASH = grandTotal − cọc`, `Nợ DEPOSIT_LIABILITY = cọc` (plan phác thêm một bút toán tất toán cọc
riêng — ghi hai lần là đếm doanh thu hai lần). Chứng minh: 6 test mới xanh, và phá nhánh tạo `Payment` riêng thì
2 test đỏ.

**Khoá đăng nhập tạm — đã làm (mục 30).** 5 lần sai liên tiếp ⇒ khoá 15 phút, đếm trên chính tài khoản
(`User.failedAttempts`, `User.lockedUntil`) chứ không theo IP: ba chi nhánh dùng chung một IP văn phòng là
chuyện bình thường, nên đếm theo IP vừa khoá nhầm người thật vừa không chặn được kẻ đổi IP. Bộ đếm về 0
ngay khi khoá — để nguyên ở ngưỡng thì lần gõ sai đầu tiên sau khi mở khoá lại khoá tiếp, tài khoản thành
khoá vĩnh viễn. Đăng nhập đúng thì xoá dấu vết sai; mỗi lần khoá ghi `AuditLog` với action `LOGIN_LOCKED`;
trả **423** kèm `minutes` còn lại để FE phân biệt "gõ sai, thử lại được" với "đang bị khoá".

**OTP — đã làm (mục 31).** Mã chỉ 6 số và sống 5 phút, nên ba lỗ cũ cộng lại là dò được: không đếm
lượt sai, mã cũ vẫn sống sau khi phát mã mới, và mã nằm plaintext trong bảng. Nay DB chỉ giữ
`sha256(code)`; tra theo `(email, type)` để lấy mã đang sống rồi so hash bằng `timingSafeEqual` —
đổi khoá tra cứu là cái giá phải trả để gắn được bộ đếm vào đúng dòng mã, vì trước đây mỗi mã là một
dòng vô danh không có chỗ ghi "đã bị nhập sai bao nhiêu lần". Nhập sai 5 lần ⇒ mã bị vô hiệu và trả
**429**, khác 422 "gõ lại mã này" — FE phải phân biệt được hai tình huống. Phát mã mới thì mã cũ cùng
`(email, type)` bị vô hiệu trong cùng transaction; claim lượt dùng nằm ngay trong bước kiểm nên hai
request song song không cùng đi qua một mã. Gửi quá 5 lượt/15 phút cho một email ⇒ **429**, và gửi
email hỏng thì dòng vừa tạo bị xoá để trả lại lượt — nếu không, khách tự khoá mình khỏi luồng đăng ký
chỉ vì nhà cung cấp email trục trặc. Backfill migration đổi mã đang bay sang hash (thử trên DB có sẵn
một mã sống: `sha256('123456') = 8d969eef…`), nên deploy giữa lúc khách đang chờ mã không làm hỏng gì.

**PII & consent — đã làm phần code (mục 32), còn chính sách có chữ ký + script ẩn danh hoá.** Nhật ký
đồng ý nằm ở `ConsentLog` — append-only (trigger chặn `UPDATE`), đồng ý **theo từng mục đích**
(`SERVICE` khác `MARKETING`: cho SĐT để quán gọi về đơn không phải là đồng ý nhận quảng cáo), "đang
đồng ý" = dòng mới nhất của `(customerId, purpose)`, thiếu dòng ⇒ **chưa** đồng ý, và đổi nội dung
chính sách (tăng `CONSENT_POLICY_VERSION`) thì mọi đồng ý cũ thành `stale` — hết hiệu lực cho tới khi
hỏi lại. Đặt bàn nhận `marketingConsent?`: **không gửi = chưa hỏi khách ⇒ không ghi gì**, không tự ghi
"đồng ý" thay khách; ghi tại quầy qua `POST /customers/:id/consent` (STAFF được phép — người hỏi là
nhân viên), mỗi lần ghi đều có `AuditLog` `CONSENT_RECORDED`. Bản nháp chính sách lưu trữ:
`docs/pii-retention-policy.md` — trong đó nêu rõ **quyền xoá dữ liệu không xoá được chứng từ kế toán**
(hoá đơn giữ số tiền, danh tính chỉ còn `customerId` trỏ tới hồ sơ đã ẩn danh). **Chưa làm**: script
ẩn danh hoá và job định kỳ (chưa có code nào chạy việc này), `AccessLog`, audit cho việc sửa ghi chú.

**Refresh token nhân viên — đã làm (mục 23); phần còn lại của nhóm (2) là media chứng từ** (2FA đã
xong ở M9 mục 5). Thiết kế đã chốt lúc lập kế hoạch giữ nguyên: `tokenHash @unique` (sha256), `familyId`,
`usedAt`, `revokedAt`; refresh = claim nguyên tử, `count = 0` thì revoke cả family; login tạo family mới;
logout/đổi mật khẩu/xoá user revoke toàn bộ family của user. Migration backfill bằng
`encode(sha256(convert_to(token,'UTF8')),'hex')` (hàm có sẵn từ Postgres 11, không cần pgcrypto); `familyId`
backfill bằng `md5(random()::text || clock_timestamp()::text)` để không phụ thuộc `gen_random_uuid()`.

Ba điều chỉnh so với bản phác, ghi lại để khỏi bàn lại:

- Claim và bước mint token kế nhiệm nằm ở hai transaction khác nhau. Mint lỗi thì token vừa trình ra ở trạng
  thái "đã dùng" mà không có token thay thế, nên lần thử lại của client bị coi là dùng lại token cũ và revoke
  cả family. Đã thêm `unclaimRefreshToken` trả token về chưa dùng ở nhánh lỗi đó (có test riêng) thay vì gộp
  mint vào cùng transaction.
- Access token vẫn dùng được tới khi hết hạn sau khi đã revoke: guard chỉ kiểm chữ ký và trạng thái user trong
  DB. Chấp nhận được vì TTL production là 1h; muốn thu hồi tức thời phải kiểm thêm `revokedAt` trong guard,
  đổi lại mỗi request thành một truy vấn DB.
- `findRefreshTokenIncludingRole` không còn caller nào (đường refresh đi qua claim). Để nguyên, chưa xoá.

Ngoài ra: backup không offsite, không metric/alert, chưa tag image để rollback, cron không khoá
phân tán (M12); `npm audit` 35/18 lỗ hổng (M13). Tất cả nằm trong các module dưới đây.

---

### 0.3 Đo lại (29/11/2026, sau đợt huỷ món + phiếu tính tiền)

| Hạng mục | Kết quả | Cách đo |
|---|---|---|
| Unit test BE | **454 passed / 59 suite** | `npm run test` |
| E2E BE | **195 passed / 21 suite** trên Postgres + Redis thật | `npm run test:e2e` — đã tuần tự sẵn (`test/jest-e2e.json` đặt `maxWorkers: 1`): chạy song song trên cùng một DB thì suite này dọn dữ liệu của suite kia, đỏ ngẫu nhiên (đã gặp `finance` đỏ vì FK `LedgerEntry_branchId_fkey` lúc dọn chi nhánh, `customer` đỏ vì `count()` tụt 9→6, và "ADMIN là cấp tổng" lệch 1 chi nhánh — §0.1 #51). Tuần tự: 195/195 |
| `tsc --noEmit` BE · `eslint "src/**/*.ts"` | PASS · PASS (0 lỗi) | |
| `tsc --noEmit` FE · `next build` | PASS · PASS | |
| Header bảo vệ FE (§0.1 #35) | đủ 7 header trên `node server.js`, không còn `X-Powered-By` | `curl -s -D - http://localhost:PORT/` |
| Migration trên DB trắng | `prisma migrate deploy` áp hết migration, không cần reset | DB mới tinh |
| `npm audit --omit=dev` | BE 14 (0 critical · **7 high**, đều không có đường khai thác — xem `docs/dependency-audit.md`) · FE 18 (**1 critical** · 14 high) | |
| `next 14.2.30` — 3 advisory RCE của Image Optimization | **Đã có biện pháp bù**, không nâng cấp vội: `next.config.mjs` chỉ bật `webp` (không avif), không đặt `dangerouslyAllowSVG`; advisory RCE thứ ba chỉ áp dụng khi chạy server **Windows**, còn image deploy là `node:20-bookworm-slim` (Linux). Bản vá đầy đủ là next ≥ 15.5.28, kéo theo React 19 — việc riêng, không gộp vào đợt tính năng | `next.config.mjs`, `Dockerfile` |
| `npm run lint` BE | **HỎNG có sẵn**: 13 lỗi parse của `test/**` (tsconfig của eslint không gom thư mục test — đúng bằng 13 file e2e). Cổng thật dùng cho mã nguồn là `npx eslint "src/**/*.ts"` | |

---

## 1. Cách làm việc (áp dụng cho mọi module)

### 1.1 Sáu cổng chặn, không module nào được bỏ qua

| Cổng | Lệnh / cách đo | Ngưỡng đạt |
|---|---|---|
| G1 Typecheck | `npx tsc --noEmit` + `npm run test:types` (BE), `next build` (FE) | 0 lỗi |
| G2 Unit + contract | `npx jest --silent` | 100% pass, mỗi lỗi fix phải có test tái hiện |
| G3 E2E thật | `npm run test:e2e` với Postgres+Redis | 100% pass |
| G4 Bất biến dữ liệu | `GET /ledger-entry/integrity` sau mỗi kịch bản E2E | `difference = 0`, `unbalancedEntries = 0`, `paymentsWithoutEntry = 0` |
| G5 Bảo mật | `npm audit --omit=dev --audit-level=high` + checklist quyền | 0 critical/high có đường khai thác |
| G6 Vận hành | `/health` 200, log có `requestId`, backup mới < 24h | đạt trên staging |

### 1.2 Định nghĩa "xong" (Definition of Done) cho mỗi lỗi

Một lỗi chỉ được đóng khi có **đủ 4 thứ** trong PR:

1. Test **đỏ trước, xanh sau** (unit hoặc e2e) — dán output vào PR.
2. Ghi chú "vì sao lỗi này nguy hiểm" ngay trên code (1–3 dòng), không viết lại lịch sử.
3. Nếu chạm tiền/tồn kho: một dòng trong `docs/` hoặc ADR nói rõ bất biến được bảo vệ.
4. Không nới lỏng cổng nào (không `skip`, không `--force`, không tắt rule ESLint).

### 1.3 Nhịp làm việc

- **1 nhánh / 1 module**, tên `review/<module>`, PR nhỏ ≤ 400 dòng diff thực (không tính format).
- Mỗi module có **2 người**: 1 sửa, 1 review chéo (người review phải tự chạy lại G1–G4).
- Cuối mỗi module: cập nhật bảng §0.2 + chạy lại `scripts/audit-gates.sh` (xem M0).
- Mọi thay đổi schema: **1 migration chỉ làm 1 việc**, có `--create-only` review SQL, chạy được trên
  schema cũ (expand → migrate data → contract ở release sau).

---

## 2. Thứ tự module và thời lượng

> Các mục đã đóng ở §0.1 vẫn giữ trong từng module như **checklist hồi quy**: khi sửa module đó
> phải chạy lại đúng những test đã bảo vệ lỗi cũ.

| Thứ tự | Module | Vì sao thứ tự này | Ước lượng |
|---|---|---|---|
| M0 | Nền tảng kiểm thử & cổng chặn | Không có cổng thì mọi fix sau không chứng minh được | 1,5 ngày |
| M1 | Xác thực, phân quyền, cách ly chi nhánh | Mọi module khác dựa vào "ai được làm gì, trên dữ liệu nào" | 3 ngày |
| M2 | Tiền, VAT, sổ cái | Nguồn sự thật tài chính; sửa muộn = phải backfill | 3 ngày |
| M3 | VNPay & đối soát | Sai ở đây là mất tiền thật của khách | 2,5 ngày |
| M4 | Vòng đời đơn (sửa/huỷ/hoàn) | Chặn "sửa tiền sau khi thu" | 3 ngày |
| M5 | Bàn, QR, đặt bàn, ca tiền | Luồng bán hàng tại quán | 3 ngày |
| M6 | Kho & giá vốn | Sai tồn kho ⇒ sai COGS ⇒ sai lãi gộp | 2,5 ngày |
| M7 | Báo cáo & dashboard | Phải khớp sổ cái và không "đóng băng" | 2 ngày |
| M8 | Voucher / khuyến mại | Rò rỉ tiền + nghĩa vụ khuyến mại | 1,5 ngày |
| M9 | Nhân sự, PII, audit log | NĐ 13/2023 + kiểm soát nội bộ | 2 ngày |
| M10 | Hoá đơn điện tử & tuân thủ thuế/kế toán | Điều kiện pháp lý để bán hàng | 5–8 ngày (có bên thứ ba) |
| M11 | Frontend | Nơi tiền bị hiển thị/ bấm sai | 4 ngày |
| M12 | Hạ tầng, backup, quan sát, rollback | Không rollback được thì không được deploy | 3 ngày |
| M13 | Bảo mật & dependency | Giảm bề mặt tấn công trước khi mở Internet | 2 ngày |
| M14 | UAT + go-live + hypercare | Chứng minh bằng kịch bản thật | 4 ngày |
| | **Tổng** | 1 người full-time + 1 review chéo | **~6 tuần** |

Nếu chỉ có **2 tuần**, cắt theo thứ tự: M10 (dùng hoá đơn điện tử của đơn vị cung cấp ngoài, tích
hợp sau), M8 (tắt voucher trên prod), M12 (thuê hạ tầng managed), M13 (chỉ xử lý critical).

---

## 3. Chi tiết từng module

### M0 — Nền tảng kiểm thử & cổng chặn (1,5 ngày)

**Phạm vi**: `test/`, `.github/workflows/`, `package.json`, `scripts/`.

**Việc phải làm**

1. Thêm script `scripts/audit-gates.sh` chạy đúng G1–G5, dùng được cả local và CI.
2. Bổ sung **bộ dữ liệu E2E tất định**: mỗi suite tự tạo dữ liệu + tự dọn (đã có nguyên tắc này,
   giữ nguyên), thêm 1 chi nhánh thứ 2 để test cách ly.
3. Thêm `jest --coverage` và **ngưỡng coverage cho 6 file tiền** (không đặt ngưỡng toàn repo):
   `order-money.ts`, `ledger-posting.service.ts`, `order-ledger-lines.ts`, `cash-shift-math.ts`,
   `deposit-settlement.ts`, `voucher.service.ts` — mỗi file ≥ 90% dòng.
4. Test chống "trôi tài liệu": parse các khối ```bash trong `docs/*.md`, mọi `npm run <x>` phải tồn
   tại trong `package.json` (hiện `reconcile-inventory` trong docs **không có** trong package.json
   → thêm script thật, không xoá docs).
5. Job CI `e2e` phải chặn merge (required check), không chỉ chạy báo cáo.

**Đo lường**: CI xanh trên 3 PR liên tiếp; thời gian CI < 12 phút; coverage 6 file tiền đạt ngưỡng.

**Điều kiện thoát**: một lệnh duy nhất `npm run audit:gates` tái hiện được toàn bộ kết luận
"đủ điều kiện merge".

---

### M1 — Xác thực, phân quyền, cách ly chi nhánh (3 ngày)

**Phạm vi**: `src/routes/auth`, `users`, `role`, `permission`, `profile`, `src/shared/guard`,
`src/shared/service/branch.resolver.ts`, `src/webSockets/*`.

**Lỗi phải đóng**

| Lỗi | Cách sửa (code) |
|---|---|
| Ghi chéo chi nhánh ở `table-node`, `orders.updateOrder`, `users` CRUD | Mọi lệnh ghi nhận `actor` và luôn thêm `branchId` vào `where` với non-ADMIN: `update({ where: { id, ...(branchId ? { branchId } : {}) } })`; `updateBatch` lọc `id IN (SELECT id FROM "TableNode" WHERE "branchId" = $1)` |
| `GET /tables` thiếu `roleName` ⇒ ADMIN 403 | Truyền đủ `@ActiveUser() user` + `@ActiveRole('name')` như `table-node.controller.ts:39`; trong `resolveBranchId` **cấm** fallback "chi nhánh đầu tiên" khi người dùng không có branchId (phải 400) |
| Quyết định "là ADMIN" dựa vào `roleName` trong JWT | Lấy role từ DB (`@ActiveRole('name')`), không từ payload; test: token giả `roleName: 'ADMIN'` nhưng DB là STAFF ⇒ vẫn chỉ thấy chi nhánh mình |
| `Role.name` không UNIQUE, tạo được role trùng tên `ADMIN` | Thêm `@@unique([name])` (sau khi dọn trùng) hoặc cột `key` bất biến cho 4 role hệ thống; cấm `POST/PUT /role` đặt tên trùng role hệ thống |
| `PUT /role/:id/permissions` cho cấp quyền mình không có | `diff = newPerms − actorPerms`; nếu `diff.length > 0` và actor không phải ADMIN hệ thống ⇒ 403; revoke phiên của user thuộc role vừa đổi |
| Refresh token nhân viên: plaintext, không rotate, không thu hồi khi xoá user | Migration: `tokenHash`, `familyId`, `usedAt`, `revokedAt`; refresh = transaction: `update usedAt` (nếu đã có → revoke cả family + 401) → tạo RT mới cùng family; hash = `sha256`. Logout/xoá user: `revoke all` |
| OTP: không đếm lần sai, code cũ còn sống, code plaintext | Thêm `attempts`, `consumedAt`; `<5` lần/15 phút; phát OTP mới ⇒ vô hiệu code cũ cùng `(email,type)`; lưu `sha256(code)` |
| Login không lockout; 2FA khai báo nhưng không kiểm; mật khẩu admin mẫu | `failedAttempts` + `lockedUntil` (5 lần ⇒ khoá 15 phút, ghi audit); hoặc bỏ `totpCode` khỏi schema, hoặc verify bằng `otplib`; `Admin_password` dùng chung `secretSchema` khi `NODE_ENV=production` |
| Guest refresh chưa rotate (đã siết 1 nửa ở vòng này) | Rà lại: RT cũ phải chết sau 1 lần refresh; test gọi refresh 2 lần bằng RT cũ ⇒ 401 |

**Nghiệp vụ VN**: nhân viên nghỉ việc phải mất quyền trong ≤ 1 phút (không phải 1 ngày); mọi thay
đổi quyền phải có vết `AuditLog` để giải trình khi có tranh chấp nội bộ.

**Đo lường**

- Unit: ma trận `(role × endpoint × branch)` — script sinh từ bảng `Permission`, assert non-ADMIN
  không đọc/ghi được dữ liệu chi nhánh khác (404/403, **DB không đổi**).
- E2E: 2 chi nhánh, 4 role; chạy 30 request chéo; assert `GET /ledger` chỉ trả chi nhánh mình.
- Metric vận hành: `login_failed_total{reason}`, `permission_denied_total{role,path}`.

**Pháp lý**: NĐ 13/2023 (kiểm soát truy cập dữ liệu cá nhân), Luật Kế toán (phân quyền sổ sách).

**Điều kiện thoát**: không còn endpoint nào nhận `id` trực tiếp mà thiếu scope; test chéo chi
nhánh xanh; `AuditLog` có bản ghi cho mọi thao tác quyền/nhân sự.

---

### M2 — Tiền, VAT, sổ cái (3 ngày)

**Phạm vi**: `shared/service/order-money.ts`, `order-ledger-lines.ts`, `ledger-posting.service.ts`,
`ledger-balance.ts`, `cogs.ts`, `routes/ledger-entry`, `ledger-account`, DB constraints.

**Lỗi phải đóng**

1. **ĐÃ ĐÓNG (§0.1 #47) — Huỷ/hoàn tiền không đảo sổ**: code đảo sổ có từ trước nhưng **không có
   đường nào gọi tới được**, nên thực tế bằng không — DTO huỷ đơn bắt buộc gửi `quantity`, mà gửi
   `quantity` trên đơn đã thu thì bị `Error.OrderAlreadyPaidCannotChangeMoney` chặn (FE thì ẩn luôn
   nút huỷ khi đơn đã trả tiền). Thêm vào đó, bút toán được tìm theo `Order.paymentId` nên đơn có
   cọc **không tìm ra bút toán nào** và bỏ qua trong im lặng. Nay: `PUT /orders/:id` cho phép
   chỉ-đổi-trạng-thái, "đổi số lượng" chỉ tính khi số thật sự khác dòng đang sống, và bút toán đảo
   được tìm theo **đơn** (`LedgerLine.orderId`) nên đảo được cả đơn thu nhiều lần. Snippet dưới đây
   là bản đặc tả gốc; bản chạy thật key theo **bút toán gốc** (`refund:entry:<id>`) để mỗi bút toán
   thu tiền có đúng một bút toán đảo:

```ts
// refundOrder(orderId, amount, reason, actor) — chạy trong $transaction với đổi trạng thái
const original = await tx.ledgerEntry.findFirst({
  where: { refType: { in: ['ORDER_PAID_CASH', 'ORDER_PAID_VNPAY'] }, refId: payment.id, status: 'POSTED' },
  include: { lines: { include: { account: true } } },
})
if (!original) throw new BadRequestException('Error.PaymentHasNoLedgerEntry')
await ledgerPosting.postEntry({
  branchId, refType: 'REFUND', refId: payment.id,
  idempotencyKey: `refund:payment:${payment.id}`,
  reversalOfId: original.id,
  memo: reason,
  lines: original.lines.map((l) => ({
    accountCode: l.account.code,
    direction: l.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT',
    amount: l.amount,
  })),
}, tx)
await tx.payment.update({ where: { id: payment.id }, data: { status: 'REFUNDED', refundedAmount: amount } })
```

Bất biến kiểm bằng test: `Σ Nợ = Σ Có` toàn sổ không đổi sau hoàn tiền; doanh thu ngày = 0 nếu
hoàn 100%; huỷ 2 lần chỉ sinh 1 bút toán đảo (`idempotencyKey` + `reversalOfId UNIQUE`). → đã có
trong `test/refund-reversal.e2e-spec.ts` (3 ca, gồm ca đơn có cọc).

**Quyết định (cần biết trước khi làm báo cáo tài chính)**: hoàn tiền ở đây là **hoàn toàn phần**.
Hoàn một phần (`PARTIALLY_REFUNDED` + `refundedAmount < amount`) chưa có luồng: nó cần một bút toán
đảo một phần, cộng câu trả lời cho "hoàn một phần thì ai chịu phí/thuế" — việc nghiệp vụ, không tự
chọn.

2. **ĐÃ ĐÓNG (§0.1 #42) — VAT trích sai nguồn khi giá đã gồm thuế + có phí phục vụ**: tách
   `goodsNet` và `serviceNet` để `REVENUE_FOOD` và `SERVICE_CHARGE` mỗi bên chịu VAT của chính nó.
   Test: `subtotal=1.000, phí 10%, VAT 8%` ⇒ `revenue=926`, `service=93`, `tax=81`, `grand=1.100`.
   Cách làm: chia trên chính `taxTotal` **đã làm tròn** theo tỉ lệ nguồn (phần dư về phí), thay vì
   chia từng khoản cho `1 + rate/100` — hai cách ra cùng số ở ví dụ trên, nhưng cách sau có thể
   lệch 1 đồng giữa tổng hai phần và `taxTotal`, đủ để bút toán không cân.
3. **ĐÃ ĐÓNG (§0.1 #43, ADR 0002) — `DISCOUNT`/`TIP_PAYABLE` không bao giờ được ghi** ⇒ cột
   giảm giá/tip của báo cáo luôn 0 và `gross` hụt đúng phần VAT. Cách đã chọn: **không** ghi dòng
   `DISCOUNT` (bút toán append-only, ngày cũ sẽ sai vĩnh viễn) mà đọc `Order.discountTotal`
   snapshot cho cột giảm giá — quy về doanh thu thuần, tức trừ phần VAT nằm trong khoản giảm;
   `gross` giữ công thức cũ nên vẫn là "tiền món trước giảm, chưa VAT". Riêng tip thì ghi thật:
   Có `TIP_PAYABLE` trong bút toán thu tiền, để `ROUNDING_ADJUSTMENT` về đúng vai trò (≤ 1đ).
   Lưu ý vận hành: số mới chỉ hiện sau khi `recompute` (cron 01:05 làm 7 ngày gần nhất, kỳ cũ hơn
   phải bấm "Tính lại").
4. **ĐÃ ĐÓNG (§0.1 #44) — `ROUNDING_ADJUSTMENT` nuốt lệch lớn**: chỉ cho lệch ≤ 1đ; lớn hơn ⇒
   ném `Error.LedgerRoundingTooLarge` (fail-fast, không giấu); không sinh dòng `amount = 0`.
   Chặn ngay trong `buildOrderLedgerLines` — nơi duy nhất sinh dòng làm tròn — nên mọi đường thu
   tiền (tiền mặt, VNPay, tất toán cọc) cùng một luật. Test: lệch 1đ vẫn ghi và bút toán cân, lệch
   19.000đ ném; e2e sửa `discountTotal` của đơn rồi thu tiền ⇒ 400, đơn vẫn `PENDING`, 0 bút toán.
5. **ĐÃ ĐÓNG (§0.1 #45) — Bất biến ở tầng DB** (bắt buộc cho pháp lý). Trigger đã dựng từ trước
   (migration `20261127000000_ledger_append_only`, kèm cờ `app.allow_ledger_delete` cho script dọn
   seed); phần còn hở đã đóng: khoá cả **nội dung** của bút toán DRAFT
   (migration `20261129150000_ledger_entry_content_lock`) và nối lại đường dọn test qua cờ — trước
   đó 11 chỗ dọn dẹp hỏng trong im lặng. SQL dưới đây là bản gốc của đặc tả:

```sql
-- migration: ledger_append_only
CREATE OR REPLACE FUNCTION deny_mutation() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'append-only: % không được UPDATE/DELETE', TG_TABLE_NAME; END $$ LANGUAGE plpgsql;

CREATE TRIGGER "LedgerLine_no_mutation" BEFORE UPDATE OR DELETE ON "LedgerLine"
  FOR EACH ROW EXECUTE FUNCTION deny_mutation();
CREATE TRIGGER "AuditLog_no_mutation" BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION deny_mutation();
-- LedgerEntry: cho phép DUY NHẤT DRAFT -> POSTED
CREATE OR REPLACE FUNCTION ledger_entry_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'append-only: LedgerEntry không được xoá'; END IF;
  IF OLD.status = 'POSTED' THEN RAISE EXCEPTION 'append-only: bút toán đã POSTED không được sửa'; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER "LedgerEntry_guard" BEFORE UPDATE OR DELETE ON "LedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION ledger_entry_guard();

-- runtime user không phải owner, không có quyền DDL
REVOKE UPDATE, DELETE ON "LedgerLine", "AuditLog" FROM app_rw;
```

Test: `UPDATE "LedgerLine" SET amount = 0` phải ném lỗi; posting `DRAFT → POSTED` vẫn chạy.
→ đã có trong `test/ledger-append-only.e2e-spec.ts` (6 ca, gồm cả ca cờ dọn dẹp chỉ mở trong
transaction tự nguyện).

6. **ĐÃ ĐÓNG (§0.1 #45, migration `20261129140000_audit_ledger_account`) — Bất biến tài khoản**:
   đổi `type` của tài khoản đã có bút toán ⇒ 400 (chỉ cho đổi `name`), ghi `AuditLog` mọi thay đổi
   (`LEDGER_ACCOUNT_CREATED/UPDATED/DELETED`; before/after chỉ chứa **trường đã đổi**, PUT không đổi
   gì thì không ghi dòng rỗng). Lý do phải khoá: `type` quyết định chiều số dư và cách lên báo cáo
   của MỌI dòng đã ghi, nên đổi nó là viết lại sổ — trong khi một câu UPDATE không để lại dấu vết
   nào. Test: `ledger-account.service.spec` (9 ca) + `test/ledger-account.e2e-spec.ts` (5 ca, gồm
   `/audit-logs` đọc được action mới).

**Nghiệp vụ VN**: tiền luôn `Decimal`, làm tròn về **đồng**; thuế/phí snapshot vào đơn
(`Order.taxRate`, `serviceChargeRate`) để đổi cấu hình không làm sai đơn cũ; sổ sai thì ghi **bút
toán đảo**, không UPDATE.

**Đo lường**

- Query hằng ngày (đưa vào `/metrics`): `ledger_imbalance` (phải = 0), `payments_without_entry` (= 0),
  `draft_entries_older_than_5m` (= 0).
- E2E `finance.e2e-spec.ts` mở rộng: hoàn tiền, huỷ sau thu, cọc + tất toán, sai số làm tròn biên.

**Pháp lý**: Luật Kế toán 88/2015 (Điều 41: không tẩy xoá, lưu 10 năm), TT 200/2014/TT-BTC hoặc
TT 133/2016 (hộ KD) — sổ chi tiết phải truy vết được từ chứng từ.

**Điều kiện thoát**: `GET /ledger-entry/integrity` = 0 trên staging sau 50 kịch bản; trigger
append-only có test; báo cáo doanh thu khớp `Σ` bút toán từng ngày.

---

### M3 — VNPay & đối soát (2,5 ngày)

**Phạm vi**: `vnpay.service.ts`, `payment/*`, `reconciliation/*`, `PaymentIntent`, `WebhookEvent`.

**Lỗi phải đóng**

1. (Đã sửa) `vnp_TxnRef = intent.reference` — giữ test hồi quy, đừng để ai "ghép thêm timestamp".
2. **Không được fallback khi thiếu intent**: nếu `intent === null` ⇒ từ chối webhook (400) thay vì
   so với `Σ grandTotal` của đơn đang mở. Fallback là chỗ sinh `amount_mismatch` và ghi sai số.
3. **Đối soát bỏ sót `RESERVATION_DEPOSIT`** ⇒ mọi payment cọc báo `MISSING_IN_LEDGER` mỗi ngày.
   Dùng **một hằng dùng chung** cho 3 nơi (`reconciliation.service`, `ledger-entry.repo`,
   `ledger-integrity`):

```ts
export const RECEIVING_REF_TYPES = {
  ORDER_PAID_CASH: 'CASH',
  ORDER_PAID_VNPAY: 'VNPAY_CLEARING',
  RESERVATION_DEPOSIT: 'VNPAY_CLEARING',
} as const
```

4. **`reconcile()` cộng cả `CASH_MOVEMENT`/`CASH_VARIANCE` vào "đã ghi sổ"** ⇒ luôn lệch. Lọc
   `entry.refType IN (keys RECEIVING_REF_TYPES)`; và dùng **cùng trục thời gian** (`occurredAt =
   paidAt` khi post, hoặc so theo kỳ với ghi chú rõ).
5. **Phí cổng thanh toán không vào sổ**: thêm tài khoản `VNPAY_FEE` (EXPENSE), settle theo
   `gross/fee/net`:
   `Nợ BANK (net) + Nợ VNPAY_FEE (fee) / Có VNPAY_CLEARING (gross)`.
6. **Kỳ đối soát lưu UTC, dữ liệu cắt +07:00** ⇒ lưu `periodFrom/To` bằng cùng hàm `resolveRange`
   (hoặc đổi cột sang `date`).

**Đo lường**

- Test replay: cùng 1 IPN gửi 5 lần ⇒ 1 bút toán, 1 `Payment` SUCCESS.
- Test số tiền: sửa `vnp_Amount` lệch 1đ ⇒ 400, không ghi sổ.
- Staging: chạy 20 giao dịch sandbox (thành công/thất bại/huỷ), đối soát `byKind.MISSING_IN_LEDGER = 0`,
  `AMOUNT_MISMATCH = 0`.
- Dashboard vận hành: `reconciliation_items{kinds}` theo ngày; alert nếu `MISSING_IN_LEDGER > 0` 2
  ngày liên tiếp.

**Pháp lý**: NĐ 52/2024/NĐ-CP (thanh toán không dùng tiền mặt) — đối soát, lưu log giao dịch;
hợp đồng với VNPay phải khớp phương thức settle (gross/net).

**Điều kiện thoát**: không còn false-positive đối soát; mọi payment SUCCESS có đúng 1 bút toán thu.

---

### M4 — Vòng đời đơn hàng: sửa, huỷ, hoàn (3 ngày)

**Phạm vi**: `shared-orders.repo.ts` (`updateOrder`, `CreateOrdersByGuest`, `CreateOrdersForUser`),
`orders.controller/service/repo`, `shared-order.model.ts`.

**Lỗi phải đóng**

1. **Sửa số lượng món không tính lại tiền** — tính lại **vô điều kiện** sau khi update snapshot và
   dùng số lượng **mới**:

```ts
const items = await tx.productSKUSnapshot.findMany({ where: { orderId }, select: { skuId: true, price: true, quantity: true } })
// sau khi áp quantity mới:
const money = computeOrderMoney({ lines: items.map((i) => ({ price: i.price, quantity: i.quantity })), ... })
await tx.order.update({ where: { id: orderId }, data: { ...moneySnapshot, ... } })
if (payment.status === 'PENDING') await tx.payment.update({ where: { id: payment.id }, data: { amount: money.grandTotal } })
```

Test: đổi `quantity 2 → 5` ⇒ `grandTotal = 5 × giá + phí + thuế`; đổi cả `quantity` và `discount`
⇒ tổng tính từ số lượng mới (không phải số đọc trước đó).

2. **Ma trận trạng thái tường minh**:

```ts
const ALLOWED: Record<OrderStatus, OrderStatus[]> = {
  PENDING:   ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY:     ['COMPLETED', 'CANCELLED'],
  COMPLETED: ['PAID'],
  PAID:      [],           // huỷ đơn đã trả phải đi qua refund
  CANCELLED: [],           // không "sống lại"
}
if (!ALLOWED[current.status].includes(next)) throw new BadRequestException('Error.InvalidStatusTransition')
```

Test parameterized toàn bộ cặp `(from,to)`: chỉ cặp trong bảng trả 200.

3. **Đơn đã thu tiền: cấm sửa tiền/số lượng** — `payment.status !== 'PENDING'` và `moneyUpdate`
   khác rỗng ⇒ 400 `Error.OrderAlreadyPaidCannotChangeMoney`; muốn đổi thì đi qua `refundOrder`
   (M2) rồi tạo đơn mới.
4. **Huỷ đơn phải: hoàn kho + đảo COGS + (nếu đã thu) hoàn tiền** — một transaction:
   `refundOrder` + `revertStockForOrder(deducted)` + `postReversal(ORDER_COGS)`.
   Cần bảng `OrderStockDeduction{orderId, ingredientId, quantity}` để biết **đã trừ bao nhiêu**
   (hiện chỉ có trên Redis/job payload, mất khi job xong).
5. **Hiệu ứng phụ ra khỏi transaction**: `inventoryQueue.add` và `socket.emit` phải chạy **sau khi
   commit** (outbox hoặc `.then()`), tránh "nhân viên thấy đơn mà khách nhận lỗi" và job chạy
   trước khi đơn tồn tại.

**Nghiệp vụ VN**: thu ngân cần **chuyển bàn / gộp đơn / tách bill**.

- **Chuyển bàn — đã có** (`POST /orders/:id/transfer-table`, §0.1 #38). Trước đây phải "huỷ đơn +
  tạo lại": mất phần đã báo bếp, hoá đơn cũ nằm lại trong sổ. Nay chỉ đổi **chỗ ngồi**, tiền của
  đơn không đổi. Bàn đích phải cùng chi nhánh + đang trống + chưa đặt trước, và bị chiếm bằng
  câu `updateMany` có điều kiện nên hai thu ngân chuyển cùng lúc thì đúng một người thắng. Bàn cũ
  chỉ trả về trống khi không còn đơn sống (kể cả `COMPLETED` chưa thu) và không còn khách nào.
- **Gộp đơn — đã có** (`POST /orders/:id/merge-into`, §0.1 #39). Đơn ở `:id` bị **huỷ**, món dồn
  sang `targetOrderId`, tiền đơn đích tính lại **từ món** (không cộng tay hai `grandTotal`) và
  `Payment.amount` cập nhật nếu khách chưa trả. Không gộp khi tiền đã chốt: đơn đã thu (kể cả
  thu một phần), đơn đã cấp phiếu (phiếu đã in mang số cũ), đơn nguồn đang mang giảm
  giá/voucher/điểm (cấp cho đơn đó, dồn đi là mất phần khách đã hưởng). Dòng đã huỷ món ở lại
  đơn nguồn, không đi theo. Đơn nguồn bị huỷ bằng `updateMany` có điều kiện `status` nên hai
  thu ngân cùng gộp một đơn thì đúng một người thắng. Bàn của đơn nguồn dùng chung quy tắc
  "chỉ trả về trống khi không còn ai" với chuyển bàn.
- **Tách bill — CHƯA có.** Tài liệu đào tạo phải ghi: muốn tách thì tạo đơn riêng ngay từ lúc
  gọi món, hoặc (khi đã lỡ gộp) huỷ đơn rồi gọi lại phần của người trả riêng.

**Đo lường**: E2E kịch bản "đặt 3 món → thêm 2 → bớt 1 → in bill → thu tiền → huỷ 1 món" kiểm
`grandTotal`, `Payment.amount`, bút toán, tồn kho ở từng bước.

**Điều kiện thoát**: không còn đường nào đổi tiền đơn đã PAID mà không có bút toán đảo.

---

### M5 — Bàn, QR, đặt bàn, ca tiền (3 ngày)

**Phạm vi**: `table-node/*`, `table/*`, `area/*`, `reservation/*`, `cash-shift/*`, `guest/*`.

**Lỗi phải đóng**

1. **Đóng bàn không kiểm đơn chưa thu**: chặn nếu còn đơn `PENDING/CONFIRMED/PREPARING/READY`;
   `updateMany({ where: { id, openedAt: { not: null } } })` để không xoá phiên mới; **không** đổi
   `OUT_OF_SERVICE/HIDE` thành `AVAILABLE`.
2. **Đặt bàn trùng giờ / race**: toàn bộ trong 1 transaction, khoá bằng
   `updateMany({ where: { id, status: 'AVAILABLE' } })` + `count === 1`, hoặc `SELECT … FOR UPDATE`;
   kiểm chồng lấn theo `reservationTime ± duration`; cron nhả `RESERVED` khi quá hẹn/cancel.
3. **Cọc reservation (BLOCKER)**: BE tự tính tiền cọc, **bỏ** `depositAmount` từ client; thêm
   luồng "thu nốt":

```ts
// POST /orders/:id/settle-reservation  (STAFF, có kiểm chi nhánh)
const remaining = order.grandTotal.minus(reservation.depositAmount)
postEntry({ refType: 'ORDER_PAID_CASH', refId: newPayment.id, lines: [
  { accountCode: 'CASH', direction: 'DEBIT', amount: remaining },
  { accountCode: 'DEPOSIT_LIABILITY', direction: 'DEBIT', amount: reservation.depositAmount },
  { accountCode: 'REVENUE_FOOD', direction: 'CREDIT', amount: goodsNet },
  { accountCode: 'SERVICE_CHARGE', direction: 'CREDIT', amount: serviceNet },
  { accountCode: 'VAT_PAYABLE', direction: 'CREDIT', amount: tax },
]})
```

Test: cọc 300k cho hoá đơn 1.000k → thu nốt 700k ⇒ `Σ Nợ CASH = 1.000k`,
`DEPOSIT_LIABILITY = 0`, `REVENUE_FOOD` ghi **một lần**.

4. **Ca tiền**: mở ca phải ghi bút toán `Nợ CASH / Có CASH_FLOAT_SOURCE` cho `openingFloat` (hiện
   không ghi ⇒ sổ quỹ lệch đúng bằng tiền lẻ đầu ca); đóng ca giữ nguyên logic variance nhưng test
   `cashBook('CASH').closing === countedCash` khi variance = 0.
5. **Khách quét QR**: yêu cầu bàn `OCCUPIED && openedAt != null` (hiện chỉ chặn HIDE/OUT_OF_SERVICE/
   RESERVED) — nếu không, khách quét mã bàn trống vẫn đặt món vào bàn không có phiên.

**Đo lường**: E2E 2 thu ngân thao tác song song cùng bàn (`Promise.all`): đúng 1 thắng, 1 nhận 409;
kịch bản ca: mở 1.000k → thu 500k → đếm 1.500k ⇒ variance 0, `CASH` khớp.

**Pháp lý**: tiền mặt trong két là đối tượng kiểm soát nội bộ; sổ quỹ phải khớp tiền thật để giải
trình khi kiểm tra thuế.

**Điều kiện thoát**: không còn bàn "kẹt RESERVED"; đóng ca luôn khớp sổ quỹ; đặt bàn không trùng.

---

### M6 — Kho & giá vốn (2,5 ngày)

**Phạm vi**: `ingredients/*`, `recipe/*`, `unitConversion/*`, `processors/inventory.processor.ts`,
`scripts/lua/*`, `cacheLoader.service.ts`, `cogs.ts`.

**Lỗi phải đóng**

1. **Cache công thức/quy đổi không invalidate** ⇒ sửa công thức vẫn trừ theo bản cũ; món mới thêm
   công thức bị "Recipe not found" (không bán được). Thêm
   `CacheLoaderService.refreshRecipe(skuId)` gọi sau create/update/delete recipe; tương tự
   `unit:conv:<from>:<to>` (script Lua đọc key này).
2. **`reconcile-inventory` không có trong `package.json`** ⇒ thêm script prod
   (`node dist/scripts/.../reconcile-inventory.js`) và chạy định kỳ **chỉ báo lệch**, không tự
   `--fix` trong giờ bán.
3. **Job fail bị xoá** (`removeOnFail: true`): đổi `removeOnFail: false` + DLQ, đếm
   `inventory_jobs_failed_total`; `deducted` rỗng phải **fail to**, không im lặng.
4. **Redis là nguồn sự thật tồn kho lúc chạy**: ghi rõ trong ADR; dài hạn chuyển phép trừ vào
   transaction Postgres (`SELECT … FOR UPDATE`) để Redis chỉ còn là cache đọc.
5. **Test bất biến**: `Σ tồn kho Redis` sau N đơn + hoàn tác = ban đầu; nhập hàng đồng thời không
   mất phiếu (đã sửa bằng `increment`, giữ test).

**Đo lường**: E2E `inventory.e2e-spec.ts` thêm case "bán → nhập hàng → restart app → tồn kho không
đổi"; nightly job so `Ingredient.stock` (DB) với Redis, alert nếu lệch > ngưỡng.

**Nghiệp vụ VN**: đơn vị quy đổi (kg/g, lít/ml) phải đúng; định lượng món là dữ liệu giá vốn —
sửa công thức phải có audit để giải trình giá thành.

**Điều kiện thoát**: sửa công thức có hiệu lực ngay; không mất tồn kho khi restart/retry.

---

### M7 — Báo cáo & dashboard (2 ngày)

**Phạm vi**: `routes/reports/*`, `routes/dashboard/*`, `DailyBranchSummary`.

**Việc phải làm**

1. (Đã sửa) kỳ đang mở phải recompute theo TTL 60s — thêm hiển thị "cập nhật lúc …" trên UI.
2. **`revenueByItem` đang đọc `Order.status = PAID` + `createdAt`** thay vì sổ cái ⇒ lệch với báo
   cáo doanh thu (và bỏ sót đơn hoàn tiền). Chuyển sang đọc từ `LedgerLine` + snapshot.
3. Cột `discount`/`tip`/`refund` phải có nguồn: sau M2 chúng có dòng bút toán thật; thêm test dùng
   **dữ liệu sinh từ chính `buildOrderLedgerLines`** (không hand-made) để không "test giả".
4. **Chốt kỳ (khoá sổ)**: thêm khái niệm `AccountingPeriod{branchId, month, closedAt}`; báo cáo kỳ
   đã chốt chỉ đọc projection, không recompute, và chặn bút toán vào kỳ đã chốt (trừ bút toán đảo có
   duyệt).
5. Export CSV/PDF cho kế toán: `GET /reports/export?type=ledger|cash-book|revenue&from&to` kèm
   `sha256` file để đối chiếu.

**Đo lường**: test "báo cáo = sổ cái" cho 30 ngày dữ liệu sinh tự động (property test: tổng theo
ngày từ `LedgerLine` == projection); thời gian phản hồi p95 < 800ms với 100k bút toán.

**Pháp lý**: báo cáo dùng để kê khai/lưu trữ 10 năm ⇒ phải tái lập được từ sổ; export phải có
checksum.

**Điều kiện thoát**: 0 chênh lệch giữa báo cáo và sổ cái trên dữ liệu staging 3 tháng.

---

### M8 — Voucher / khuyến mại (1,5 ngày)

**Phạm vi**: `routes/voucher/*`, `shared/service/voucher.service.ts`.

**Việc phải làm**

1. **Race vượt `usageLimit`**: thêm `Voucher.usedCount` + claim nguyên tử:

```ts
const claimed = await tx.$executeRaw`
  UPDATE "Voucher" SET "usedCount" = "usedCount" + 1
  WHERE id = ${voucher.id} AND ("usageLimit" IS NULL OR "usedCount" < "usageLimit")`
if (claimed !== 1) throw new BadRequestException('Error.VoucherExhausted')
```

Test: `usageLimit = 1`, 10 request song song ⇒ 1 thành công, `usedCount = 1`.
2. **Trần giảm giá & theo khách**: `maxDiscountAmount`, `maxUsesPerCustomer`,
   `perCustomerWindowDays`; `PERCENT` không có trần là lỗ hổng tiền thật.
3. **Nhả lượt khi huỷ đơn**: hoàn `usedCount` trong cùng transaction huỷ.
4. **Phạm vi chi nhánh**: `Voucher.branchId?` — hiện 1 mã dùng cho mọi chi nhánh.
5. **Pháp lý khuyến mại**: thêm `promotionType` (`DISCOUNT` | `PROMOTION`),
   `promotionRegistrationNo?`; nếu là khuyến mại phải đăng ký (NĐ 81/2018/NĐ-CP) thì bắt buộc nhập
   số đăng ký trước khi bật. **Cần luật sư xác nhận** voucher giảm giá của quán thuộc loại nào.

**Đo lường**: test tải song song; test cap; báo cáo "giá trị khuyến mại đã dùng" theo kỳ.

**Điều kiện thoát**: không thể vượt hạn mức bằng request đồng thời; mọi voucher có trần thiệt hại.

---

### M9 — Nhân sự, PII, audit log (2 ngày)

**Phạm vi**: `routes/users/*`, `guest/*`, `reservation/*`, `shared/service/audit-log.service.ts`,
`media/*`.

**Việc phải làm**

1. **`deleteUser(isHard)` bị đảo nghĩa**: `isHard: true` đang soft-delete. Đổi thành
   `mode: 'SOFT' | 'HARD'`, hard = `prisma.user.delete` (sau khi chuyển tham chiếu), soft =
   `deletedAt` + revoke token.
2. **Audit log truy cập** — **đã làm phần ĐỌC PII người** (`AccessLog` + `AccessLogInterceptor` +
   `@LogAccess`), xem ghi chú dưới. Đã phủ: khách (5 route), nhân viên (hồ sơ + danh sách), đặt bàn
   (2 route), đơn hàng (chi tiết + danh sách), khách của bàn. **Chưa làm**: `reports` (chỉ số tổng
   hợp, không có PII từng người — không đáng ghi), `ledger` (bút toán, không có PII). Đăng nhập
   đúng/sai đã ghi ở bảng riêng `LoginAttempt` — xem ghi chú dưới. Dọn theo thời hạn lưu đã có cơ
   chế (`logs:prune`) **và đã đặt lịch** (`LogRetentionCronService`, 03:00 ngày 1 hằng tháng; con số
   ở `LOG_RETENTION_MONTHS`) — xem ghi chú dưới.
3. **PII** — **đã làm (xem ghi chú dưới)**: `ConsentLog` append-only + ẩn danh hoá hồ sơ. Bản phác
   trong kế hoạch (`subjectType/subjectId`, `grantedAt/revokedAt`, job `anonymizeExpiredReservations`)
   đã đổi khi làm, lý do ở dưới.
4. **Media chứng từ**: ảnh biên nhận/hóa đơn tiền mặt đang lên Cloudinary nước ngoài. Chuyển sang
   object storage trong nước (hoặc tách bucket + đánh giá chuyển dữ liệu ra nước ngoài).
5. **2FA cho ADMIN/KE_TOAN** — **đã làm cả cơ chế và phần bắt buộc** (xem ghi chú dưới): TOTP
   verify, ba endpoint setup/enable/disable, đường khôi phục bằng OTP email, và rào chắn
   `enrolmentRequired` trong access token (mặc định **TẮT**, bật bằng `TWO_FACTOR_ENFORCEMENT=on`),
   kèm hai lệnh vận hành `security:2fa-status` (bật thì chặn ai) và `security:2fa-reset` (cứu người
   mất thiết bị). Việc còn lại là **quyết định bật**, không phải code.
6. **Nhập lại mật khẩu cho thao tác nhạy cảm (step-up)** — **đã làm** (xem ghi chú dưới):
   `POST /auth/reauth` cấp vé 5 phút, `@RequireStepUp()` gắn ở 7 route đổi quyền / đổi tài khoản.

**Đồng ý & ẩn danh hoá — đã làm (mục 3).** Ba chỗ khác bản phác, đều vì lý do cụ thể:

- *Đồng ý theo từng mục đích, append-only* (`ConsentLog{customerId, purpose, version, granted, ip,
  note, createdById}`, trigger DB chặn `UPDATE`): "đang đồng ý" = **dòng mới nhất**, không có cột
  `revokedAt` để sửa. Sửa được một dòng đồng ý nghĩa là viết lại được lịch sử, mà thứ duy nhất có giá
  trị pháp lý ở đây là lịch sử. `subjectType/subjectId` bị bỏ: hôm nay chỉ `Customer` giữ PII (khách
  quét QR không để lại SĐT), thêm kiểu chủ thể đa hình lúc này là đoán trước.
- *`DELETE` vẫn cho phép* trên `ConsentLog` (chỉ chặn `UPDATE`): nó chỉ xảy ra qua CASCADE khi xoá hồ
  sơ khách — đúng quyền xoá dữ liệu. Cái phải chặn là viết lại lịch sử, không phải xoá theo yêu cầu.
- *Ẩn danh hoá hồ sơ khách chứ không chỉ `Reservation`*: job `anonymizeExpiredReservations` trong bản
  phác để lại chính hồ sơ khách (SĐT, tên, email, ghi chú) — tức là PII nhiều nhất lại không bị đụng.
  Nay `npm run pii:anonymize -- --months=N [--apply]` quét theo *lần hoạt động cuối*, giữ chứng từ kế
  toán, và có thêm `--customer=ID` cho yêu cầu xoá của từng khách. `--months` không có mặc định.

**Nhật ký truy cập — đã làm phần ĐỌC (mục 2).** `AccessLog` ghi *lượt đọc* PII của một NGƯỜI, bảng
riêng chứ không nhét vào `AuditLog`: `AuditLog` là nhật ký thao tác GHI, còn ở đây đọc 100 lần cũng
không đổi một byte dữ liệu mà vẫn phải giải trình được. Năm chỗ khác bản phác:

- `route` khai tay (`@LogAccess({ route: 'GET /customers/:id' })`) thay cho `method + path +
  statusCode`: mẫu route của express đổi theo phiên bản, còn dòng nhật ký phải đọc lại được sau vài
  năm; và interceptor chạy sau guard nên chỉ có request đã ĐỌC ĐƯỢC mới vào bảng — `statusCode` chỉ
  có một giá trị.
- **Không lưu query string.** Tra khách là gõ SĐT/tên, tức query chính là PII; chép vào nhật ký là
  nhân bản PII sang một bảng append-only nữa. Đổi lại chỉ biết "đã tra, ra N kết quả".
- Chủ thể là cặp `(subjectType, subjectId)` **không có khoá ngoại**: xoá hồ sơ không được làm biến
  mất bằng chứng đã có người đọc hồ sơ đó, và DB có CHECK cấm nửa cặp (có type mà thiếu id). Lượt
  trước tôi bỏ ý tưởng đa hình này vì "hôm nay chỉ Customer giữ PII" — một ngày sau, khi phải ghi
  lượt đọc hồ sơ nhân viên, cách còn lại là thêm một cột nữa cho mỗi module và mọi câu truy vấn phải
  biết đang hỏi bảng nào. Ba cột song song (`customerId`, `userId`, ...) tệ hơn một cặp có ràng buộc.
- Chờ ghi xong mới trả response (không "bắn rồi quên"): đây là bằng chứng, mất một dòng vì tiến trình
  chết đúng lúc đó là mất thật. Lỗi ghi thì vẫn không làm hỏng việc đọc (`recordSafe`).
- Bỏ `userAgent`: không dùng để quyết định gì, và thêm một trường tự do nữa là thêm chỗ giấu PII.

Đọc cả trang danh sách chỉ ghi `route + resultCount`, không gắn cho từng người: muốn trả lời chính
xác "tôi có bị xem không" cho từng khách trong một trang 20 dòng thì phải ghi 20 dòng mỗi lần bấm —
đó là thiết kế khác (nặng hơn nhiều) và chưa ai yêu cầu. Route một người thì ghi đúng người đó.

**Nhật ký thử đăng nhập — đã làm (mục 2, phần login).** Bảng riêng
`LoginAttempt{emailHash, actorId, outcome, ip, createdAt}`, append-only. Không nhét vào `AccessLog`:
đăng nhập không đọc hồ sơ nào, nên `route` của `AccessLog` sẽ phải giả vờ có một route đọc, và câu
"ai đã đọc dữ liệu của tôi" bị pha loãng bởi hàng nghìn dòng đăng nhập. Bốn điểm:

- **Chốt (b): lưu `sha256(email chuẩn hoá)`, không lưu email thô.** Bạn không chọn trong ba lựa chọn
  đã nêu nên tôi đi theo đề xuất của mình; đổi được bất cứ lúc nào (chỉ là ngừng ghi thêm, dòng cũ
  giữ nguyên). Lý do: bảng append-only, để email thô ở đây là một danh sách địa chỉ không xoá được —
  đúng thứ §4 đang dọn. **Hash không phải ẩn danh**: ai có danh sách email ứng viên thì băm từng cái
  là ra. Chặn được cả đường đó thì phải HMAC bằng khoá bí mật, đổi lại xoay khoá là mất khả năng
  tương quan với dòng cũ — chưa làm.
- **Không dùng `AuditLog`**: `entityId` ở đó là `Int` bắt buộc, mà lần thử vào email *không tồn tại*
  thì không có id nào để ghi. Nới `entityId` thành nullable chỉ để chứa một loại sự kiện là làm yếu
  schema của mọi sự kiện khác.
- **Ghi cả bốn nhánh**: sai mật khẩu; email không tồn tại (`actorId` null — đây chính là màn dò xem
  địa chỉ nào có trong hệ thống, thứ mà khoá-theo-tài-khoản không bao giờ thấy); đang bị khoá mà vẫn
  thử (dấu hiệu tiếp tục dò); và đăng nhập đúng — ghi **sau** khi cấp token xong, vì cấp token hỏng
  thì không phiên nào được mở.
- **Best-effort nhưng vẫn `await`**: lỗi ghi nhật ký không biến đăng nhập đúng thành 500, cũng không
  đổi thông báo lỗi mà người dùng đang chờ. Không "bắn rồi quên" vì đây là bằng chứng, không phải số
  liệu thống kê.

**2FA (mục 5) — đã làm cơ chế, CHƯA bắt buộc.** TOTP qua `otpauth` (đã có sẵn trong
`package.json`; bản phác ghi `otplib`), `User.twoFactorEnabled`/`twoFactorEnabledAt`, ba route
`POST /auth/2fa/{setup,enable,disable}`. Sáu chỗ khác bản phác, có lý do:

- **Bí mật được MÃ HOÁ khi lưu** (AES-256-GCM, khoá dẫn xuất HKDF từ `ACCESS_TOKEN_SECRET`):
  `User.totpSecret` để nguyên base32 là ai đọc được DB (dump, backup, một buổi `SELECT` của dev) cũng
  sinh được mã hợp lệ của mọi tài khoản. Hệ quả phải biết: **đổi `ACCESS_TOKEN_SECRET` là mọi bí mật
  2FA đã lưu không giải mã được nữa** — người dùng phải setup lại. Muốn tách rời hai khoá thì thêm
  khoá riêng và dùng tiền tố phiên bản (`v1:` đã có, thêm `v2:` là chuyển được từng bước).
- **Bật 2FA là hai bước, có xác nhận**: `setup` sinh bí mật + URI và lưu ở trạng thái CHỜ; chỉ
  `enable` khi đã nhập được một mã thật mới đặt `twoFactorEnabled = true`. Gộp hai bước là một lần
  quét QR hỏng sẽ tự khoá tài khoản mình ra ngoài, và đường vào duy nhất còn lại là sửa DB.
- **Đã bật thì mật khẩu đúng vẫn không đủ**: thiếu mã ⇒ 401 `Error.TwoFactorRequired` và **không**
  tính vào bộ đếm sai (mật khẩu đã đúng, client chỉ chưa gửi đủ) — nếu tính, người dùng thật tự khoá
  mình bằng một request thiếu trường. Sai mã ⇒ 422 và tính vào **cùng** bộ đếm khoá với mật khẩu:
  mã 6 số chỉ có 10^6 khả năng, để riêng một đường không khoá là dò xong trong vài giờ.
- **Đường khôi phục là OTP qua email** (dùng lại `VerificationCode` type `LOGIN`, đã có sẵn bộ đếm
  lượt sai) — `loginBodySchema` vốn đã có trường `code`. Không có đường này thì mất điện thoại là mất
  tài khoản, và "quên mã" thành "nhờ dev sửa DB".
- **Tắt 2FA đòi mật khẩu VÀ một yếu tố thứ hai**: phiên bị chiếm mà tắt được bằng mật khẩu thì 2FA vô
  nghĩa đúng ở tình huống nó sinh ra để chặn. Sai mật khẩu ở đây **không** đếm vào bộ đếm khoá: người
  gọi đã cầm phiên hợp lệ, khoá tài khoản chỉ trao cho họ nút bấm làm chủ tài khoản tự khoá mình.
- **Không có đường đọc lại bí mật**: chỉ trả về một lần ở `setup`, mọi schema trả về đều `omit`
  `totpSecret`. Đọc lại được nghĩa là một phiên bị chiếm cũng lấy được bí mật, và 2FA chỉ còn chặn
  người không có phiên.

**Bắt buộc 2FA cho ADMIN/KE_TOAN — đã làm cơ chế (mục 5).** Sáu quyết định, cái nào cũng có lý do
ngược lại đáng kể:

- **Chặn ở GUARD, không chặn ở cửa đăng nhập.** Tài khoản chưa bật 2FA mà không đăng nhập được thì
  cũng không gọi được `/auth/2fa/setup` để bật — tự khoá mình ra ngoài, và đường còn lại duy nhất là
  sửa DB bằng tay. Nên phiên vẫn mở, nhưng chỉ mở đúng ba cửa: `setup`, `enable`, `logout`.
- **Cờ nằm trong access token, KHÔNG hỏi DB mỗi request**, và được **tính lại mỗi lần cấp token**
  (login và refresh). Giá phải trả: phiên cũ mang cờ tới lần cấp token kế tiếp — nên FE gọi
  `/auth/refresh-token` ngay sau khi bật xong, không phải đăng nhập lại giữa ca làm việc.
- **Mặc định TẮT** (`TWO_FACTOR_ENFORCEMENT` không đặt = không ai bị chặn). Bật một rào chắn trên hệ
  thống đang chạy là quyết định của người vận hành, không phải hệ quả của một lần deploy — và hôm nay
  bật là chặn 4 tài khoản ADMIN/KE_TOAN đang có trong dữ liệu.
- **403 chứ không 401**: đã biết bạn là ai, chỉ chưa đủ điều kiện đi tiếp. FE dùng đúng mã đó để hiện
  màn hình enrolment thay vì màn hình đăng nhập.
- **Danh sách vai trò theo TÊN** (`['ADMIN','KE_TOAN']`), không theo `roleId`: id đổi mỗi lần dựng lại
  DB, và hệ thống cho tạo vai trò mới — vai trò mới tạo không tự thành diện bắt buộc.
- **Có đường cứu, và nó để lại dấu.** `security:2fa-reset` (mặc định chỉ in ra, `--apply` mới làm) xoá
  bí mật, **thu hồi mọi refresh token** của tài khoản, và ghi `AuditLog TWO_FACTOR_RESET` **trong cùng
  transaction** với bước sửa user. `--actor` và `--reason` bắt buộc: dòng nhật ký thiếu một trong hai
  thì không trả lời được câu hỏi duy nhất nó tồn tại để trả lời. Không có đường này thì "mất điện
  thoại" = "mất tài khoản", và lời giải duy nhất còn lại là `UPDATE` tay vào DB — không dấu vết, đúng
  thứ module này đang chống. Access token đã cấp vẫn sống tới khi hết hạn: hệ thống này không có cơ
  chế thu hồi access token, và đó là giới hạn đã biết chứ không phải sơ suất.

**Lỗi có sẵn phát hiện khi làm 2FA**: `createRefreshToken` không có `uuid` trong payload, nên hai lần
đăng nhập của cùng một người trong cùng một GIÂY sinh ra chuỗi token y hệt nhau (payload chỉ có
`userId/roleId/roleName` + `iat/exp`) và lần thứ hai chết ở unique constraint
`RefreshToken.tokenHash` — 500 ngay giữa luồng đăng nhập, gặp bằng cách bấm đăng nhập hai lần. Access
token đã có `uuid` từ trước, refresh token (và guest refresh token) thì không. Đã thêm, có test gọi
hai lần đăng nhập song song.

Chi tiết và các ⚠ cần kế toán/luật sư: `docs/pii-retention-policy.md`.

**Nhập lại mật khẩu cho thao tác nhạy cảm — đã làm (mục 6).** `POST /auth/reauth` (đúng mật khẩu,
cộng yếu tố thứ hai nếu tài khoản đã bật 2FA) đổi lấy một **vé** sống 5 phút; request thao tác nhạy
cảm phải mang vé ở header `x-step-up-token`. Năm quyết định:

- **Vé, không phải mật khẩu trong từng request.** Gửi mật khẩu kèm mỗi thao tác là để nó nằm trong
  log proxy/history ở mọi lần, và không có cách nào hết hạn nó sau một lần gõ. Vé gắn với đúng
  `userId` và tự chết sau 5 phút.
- **Khoá ký TÁCH RIÊNG** (`deriveKey` — HKDF từ `ACCESS_TOKEN_SECRET`, salt/info riêng): dùng chung
  khoá thì một lỗi ở phía verify (quên kiểm `typ`) là đủ biến vé 5 phút thành access token. Vé cũng
  không có `roleId`/`roleName`, nên đem đi làm Bearer thì `AccessTokenGuard` từ chối — hai lớp chắn
  độc lập, không phải một.
- **401 chứ không 403.** 403 là "không có quyền"; ở đây quyền đủ, thiếu là *xác thực lại*. FE dựa
  vào đúng mã đó để hiện hộp thoại mật khẩu thay vì báo "bạn không có quyền".
- **Sai mật khẩu KHÔNG cộng vào bộ đếm khoá đăng nhập** (khác `login`): người gọi đã có phiên hợp
  lệ, nên khoá tài khoản từ đây là tặng kẻ chiếm phiên một nút DoS. Bù lại hai thứ: `@Throttle` 10
  lần/phút (ngưỡng toàn cục là 40), và mỗi lần sai để lại `LoginAttempt` FAILED.
- **Chỉ gắn ở 7 route**: tạo/sửa/xoá vai trò, ghi đè quyền của vai trò, tạo/sửa/xoá tài khoản.
  **Không** gắn cho việc hằng ngày (sửa giá, huỷ đơn, ghi chú khách, tạo tài khoản khách ngồi bàn):
  hỏi mật khẩu ở mọi màn là cách nhanh nhất để người dùng gõ theo phản xạ mà không đọc hộp thoại —
  lúc đó lớp bảo vệ chỉ còn là thao tác, còn chi phí thì thật.

**Hợp đồng với FE** (repo này chỉ có BE, nên phần này là việc còn lại): gọi thao tác nhạy cảm → nhận
401 `Error.StepUpRequired` → hiện hộp thoại mật khẩu → `POST /auth/reauth` → gắn `x-step-up-token`
và **gọi lại request vừa hỏng**; các request nhạy cảm tiếp theo dùng chung vé tới khi hết hạn. Quên
bước "gọi lại" là người dùng phải gõ mật khẩu hai lần cho một việc.

**Dọn nhật ký — đã có cơ chế VÀ đã đặt lịch.** Hai đường: script
`npm run logs:prune -- --months=N [--apply]` (chạy thử là mặc định, `--months` bắt buộc, không có
mặc định), và job `LogRetentionCronService` chạy **03:00 ngày 1 mỗi tháng** với con số lấy từ
`LOG_RETENTION_MONTHS`. Năm điểm:

- **Xoá bằng SQL có `LIMIT`, không dùng `deleteMany`**: `deleteMany` không có giới hạn, nên một lần
  gõ sai `--months` (1 thay vì 12) là một lệnh xoá toàn bảng không có điểm dừng. Trần mặc định 5000
  dòng/bảng mỗi lần, cận trên 50 nghìn; chạm trần thì in ra còn bao nhiêu để người chạy tự quyết.
- **Thêm index `AccessLog(createdAt)`** (migration `20261128110000`): trước đó bảng chỉ có index
  `(subjectType, subjectId)`, `(actorId)`, `(route)` — đều có `createdAt` ở **cuối** dãy nên không
  dùng được cho điều kiện `createdAt < mốc`, tức mỗi lần dọn là một lần quét toàn bảng, trên đúng
  bảng đông nhất hệ thống (mỗi lượt ĐỌC PII là một dòng).
- **Không ghi `AuditLog` cho lần dọn**: `AuditLog.entityId` bắt buộc là một thực thể nghiệp vụ và
  khoá tra cứu là `(entityType, entityId)`; "đã xoá 4.120 dòng nhật ký" không trỏ tới thực thể nào,
  nhét id giả vào là làm hỏng đúng khoá đó. Dấu vết là log của cron. ⚠ **Chỗ hở đã biết**: ai chạy
  lệnh dọn không để lại dấu trong DB — muốn bịt cần một bảng nhật ký thao tác vận hành riêng, chưa làm.
- Dọn cả hai bảng trong một lần chạy và báo `quá hạn` **tách khỏi** `đã xoá`: hai con số lệch nhau là
  dấu hiệu duy nhất cho biết lần chạy này chưa dọn hết.
- **Job tự động không tự chọn con số**: `LOG_RETENTION_MONTHS` để trống ⇒ job bỏ qua và ghi log lý do
  (app vẫn lên); đổi con số là sửa `.env.production` + `restart be`, không phải build lại. Job có cờ
  chống chạy chồng, nuốt lỗi DB (cron không được làm sập app) và **tự bỏ qua khi `NODE_ENV=test`** —
  cron thật trong e2e sẽ xoá dòng của chính suite đang chạy.

**Đo lường**: test ẩn danh (`test/customer-anonymize.e2e-spec.ts`) ⇒ hồ sơ hết hạn mất SĐT/tên/email/
ghi chú + lượt đặt bàn cũng mất, khách **còn đơn chưa thu tiền thì không bị đụng**, chạy lại không làm
gì, và `AuditLog` của lần ẩn danh **không chứa** PII cũ. Nhật ký truy cập
(`test/customer-access-log.e2e-spec.ts`) ⇒ đọc một hồ sơ sinh **đúng một** dòng với đúng
`(subjectType, subjectId)`, `actorId`, `resultCount`, IP; đọc cả trang danh sách **không** gắn cho
người nào; 404 không sinh dòng; sửa ghi chú **không** bị tính là một lần truy cập; audit sửa ghi chú
**không chứa** nội dung/SĐT trong ghi chú; `UPDATE` trên `AccessLog` bị trigger DB chặn và nửa cặp chủ
thể bị CHECK chặn; đọc hồ sơ **nhân viên** ghi `USER` chứ không lẫn sang `CUSTOMER`; danh sách nhân
viên / đặt bàn / khách của bàn đều để lại dòng; **đọc bằng `POST /orders/lists` vẫn được ghi** (đọc
không đồng nghĩa với GET).

Nhật ký đăng nhập (`test/login-attempt.e2e-spec.ts`) ⇒ đăng nhập đúng, sai mật khẩu, email không tồn
tại, và đang bị khoá đều để lại dòng với `outcome` đúng; email không tồn tại thì `actorId` null; toàn
bộ bảng chỉ chứa hash 64 hex (**không** có email thô); `UPDATE` bị trigger DB chặn.

2FA (`test/two-factor.e2e-spec.ts`) ⇒ `setup` trả bí mật đúng một lần và cột DB chỉ chứa bản mã
hoá `v1:...` (không chứa bí mật); chưa xác nhận mã thì `twoFactorEnabled` **vẫn** false; đã bật thì
đăng nhập thiếu mã là 401 và **không** tăng `failedAttempts`, mã sai là 422 và **có** tăng, mã đúng
mới có token; OTP qua email vẫn đăng nhập được khi mất điện thoại; tắt cần cả mật khẩu và mã, để lại
`TWO_FACTOR_DISABLED`; ba route 2FA không phải route công khai (401 khi không có token); hai lần đăng
nhập trong cùng một giây đều 201 và ra hai refresh token khác nhau.

Bắt buộc bật 2FA (`test/two-factor-enrolment.e2e-spec.ts`) ⇒ chưa đặt biến thì ADMIN chưa có 2FA vẫn
dùng được hệ thống (mặc định không chặn ai); đặt `on` thì token mang `enrolmentRequired` và mọi route —
kể cả route nhạy cảm — trả 403 `Error.TwoFactorEnrolmentRequired`, **chặn trước** bước nhập lại mật
khẩu; `/auth/2fa/setup` và `/auth/logout` vẫn mở (đường tự mở, không phải tự khoá); bật 2FA xong một
lần `/auth/refresh-token` là hết bị chặn, **không** phải đăng nhập lại; STAFF ngoài diện không đổi gì.
`security:2fa-status` chạy thật trên dữ liệu hiện tại: **4 tài khoản ADMIN/KE_TOAN thuộc diện, 4 thiếu
2FA** — bật `on` hôm nay là chặn 4 người, và con số đó chính là lý do biến này mặc định tắt.
Đường phục hồi cũng có phép đo (cùng file): `--apply` thiếu thì bí mật và `twoFactorEnabled` **giữ
nguyên**; thiếu `--reason` hoặc `--actor` thì **từ chối trước khi đụng DB**; áp dụng thật thì
`totpSecret` null, `twoFactorEnabled` false, **0 refresh token còn sống**, một dòng `AuditLog`
`TWO_FACTOR_RESET` có đủ `actorId` + `reason` + before/after, và tài khoản trở lại đúng trạng thái
"đăng nhập được nhưng chỉ còn ba cửa". `security:2fa-reset` chạy thật ngoài đời (không `--apply`) in
đúng tài khoản, trạng thái 2FA, người làm, lý do và danh sách việc sẽ làm — **không** sửa gì.

Step-up (`test/step-up.e2e-spec.ts`) ⇒ tạo vai trò chỉ với access token là **401
`Error.StepUpRequired`** (không phải 403) và **không** có vai trò nào được tạo; route thường vẫn 200;
`/auth/reauth` sai mật khẩu là 422 và không cấp vé; đúng thì vé có hạn ≤ 5 phút; vé mở khoá được đúng
thao tác đó; vé rác là 401 `StepUpInvalid`; **vé của người khác** là 401; vé step-up đem làm Bearer
token là 401; tài khoản bật 2FA thì reauth thiếu mã là 401 `TwoFactorRequired`, mã sai là 422, đủ mã
mới cấp vé.

Dọn nhật ký (`test/log-retention-prune.e2e-spec.ts`) ⇒ chạy thử chỉ đếm và **không** xoá dòng nào;
`--apply` xoá đúng số dòng đã đếm (bằng `overdue` của lần chạy thử) và **giữ nguyên** dòng còn hạn;
trần mỗi lần chạy xoá đúng `limit` dòng rồi để phần dư cho lần sau (hai lần chạy hết 4 dòng); chạy
lại khi đã sạch thì không xoá gì; `--months=0` **ném lỗi** và không xoá dòng nào; trigger chặn
`UPDATE` vẫn còn sau khi dọn (dọn xong không làm lỏng append-only).

**Chưa có phép đo** (vì code chưa có, đừng đọc như đã xong): media chứng từ ra nước ngoài (mục 4).
Bắt buộc 2FA thì **đã có phép đo** (xem trên), nhưng chưa bật: nó đang chờ màn hình enrolment ở FE và
một quyết định — bật là chặn 4 tài khoản ADMIN/KE_TOAN hiện có. Dọn nhật ký thì **đã có
phép đo và đã đặt lịch** (xem trên), nhưng còn hai việc phải do người làm: một là **con số ở §3 phải
được ký** (hiện `.env.production.example` để 12 tháng — con số chủ hệ thống chấp nhận, chưa phải kết
luận của kế toán/luật sư), hai là **không ai nhận việc đọc log mỗi lượt cron** — log container bị
rotate nên lịch sử các lần dọn sẽ mất nếu không đẩy log ra ngoài.

**Pháp lý**: NĐ 13/2023/NĐ-CP (đồng ý, quyền xoá, hồ sơ đánh giá tác động, log truy cập), NĐ
53/2022/NĐ-CP (lưu log, dữ liệu tại VN — **cần luật sư xác định phạm vi**), Luật Kế toán (giữ chứng
từ 10 năm, xung đột với quyền xoá ⇒ phải có chính sách bằng văn bản).

**Điều kiện thoát**: có chính sách lưu trữ bằng văn bản (kế toán + luật sư ký), code thực thi đúng
chính sách đó.

---

### M10 — Hoá đơn điện tử & tuân thủ thuế/kế toán (5–8 ngày, có bên thứ ba)

Đây là module **duy nhất chưa có trong code** và là điều kiện pháp lý để bán hàng có hoá đơn.

**Phạm vi**: schema mới, `routes/invoice/*`, tích hợp nhà cung cấp HĐĐT (MISA/Viettel/VNPT/VNPT eInvoice).

**Việc phải làm**

1. **Dữ liệu pháp nhân trên `Branch`**: `taxCode` (MST), `legalName`, `address`, `invoiceTemplateCode`,
   `invoiceSerial`, `invoiceProvider`, `providerCredentialRef`.
2. **Model hoá đơn**:

```prisma
model Invoice {
  id           Int      @id @default(autoincrement())
  branchId     Int
  orderId      Int?     @unique
  serial       String   @db.VarChar(20)      // ký hiệu
  number       String   @db.VarChar(20)      // số hoá đơn
  issuedAt     DateTime
  buyerName    String?  @db.VarChar(255)
  buyerTaxCode String?  @db.VarChar(20)
  totalBeforeTax Decimal @db.Decimal(14,2)
  taxAmount    Decimal  @db.Decimal(14,2)
  total        Decimal  @db.Decimal(14,2)
  status       InvoiceStatus @default(PENDING)  // PENDING|SIGNED|CANCELLED|REPLACED
  providerRef  String?  @db.VarChar(100)
  signedXmlHash String? @db.Char(64)
  replacedById Int?     @unique
  @@unique([branchId, serial, number])
}

model InvoiceLine {
  id        Int    @id @default(autoincrement())
  invoiceId Int
  name      String @db.VarChar(255)
  unit      String? @db.VarChar(20)
  quantity  Decimal @db.Decimal(12,3)
  unitPrice Decimal @db.Decimal(14,2)
  vatRate   Decimal @db.Decimal(5,2)   // 0/5/8/10
  amount    Decimal @db.Decimal(14,2)
}
```

3. **VAT theo dòng hàng — ĐÃ LÀM PHẦN DOMAIN (§0.1 #50)**: `Product.taxRate` (NULL = theo chi
   nhánh) + snapshot `ProductSKUSnapshot.taxRate`; `computeOrderMoney` trả `taxLines: [{rate, base,
   tax}]` và `Invoice.taxLines` giữ bảng đó trên phiếu. Phần còn lại thuộc về hoá đơn điện tử: mẫu
   số/ký hiệu, `InvoiceLine.vatRate` theo từng dòng hàng của nhà cung cấp, mã CQT, ký số, lưu trữ.
4. **Phát hành trong cùng transaction thu tiền** (hoặc outbox): bán xong phải có số hoá đơn, không
   để "mồ côi". Huỷ/điều chỉnh = bản ghi mới `REPLACED`, không UPDATE bản cũ.
5. **Lưu trữ 10 năm + export định kỳ**: snapshot XML/PDF + hash, đẩy storage chỉ-ghi; kèm job kiểm
   tra tính toàn vẹn hằng tháng.

**Đo lường**: test tạo hoá đơn từ đơn đã thu ⇒ `invoiceNo` unique, `Σ InvoiceLine.amount + tax =
Invoice.total`; test huỷ ⇒ bản ghi `CANCELLED` + bản thay thế, không sửa bản cũ; test VAT 2 mức.

**Pháp lý**: NĐ 123/2020/NĐ-CP + TT 78/2021/TT-BTC (hoá đơn điện tử khởi tạo từ máy tính tiền, thời
điểm lập, mã CQT, ký số, huỷ/điều chỉnh); Thông tư 200/2014/TT-BTC hoặc 133/2016/TT-BTC (chế độ kế
toán); Luật Kế toán 88/2015 (lưu 10 năm). **Bắt buộc** làm việc với kế toán trưởng để chốt: mẫu số,
ký hiệu, thời điểm lập, xử lý hoá đơn sai, và mức thuế từng nhóm hàng.

**Điều kiện thoát**: xuất được hoá đơn cho 1 đơn thật trên môi trường sandbox của nhà cung cấp;
kế toán trưởng ký xác nhận mẫu hoá đơn và quy trình huỷ/điều chỉnh.

---

### M11 — Frontend (4 ngày)

**Phạm vi**: `restaurant-management-system-FE/src`.

**Lỗi phải đóng**

1. **Token trong `localStorage`**: route `/api/auth/*` chỉ set cookie `httpOnly` và trả
   `{ user }` (không trả token); mọi fetch dùng `credentials: 'include'`; xoá
   `console.log('resuft', …)`. Test: sau login, `localStorage` không chứa `accessToken`.
2. **OAuth token trong URL**: đổi sang one-time code rồi `POST /api/auth/oauth-exchange`.
3. **"Thanh toán tất cả" bằng `GET`, 1 click, không chọn phương thức**: BE đổi `POST
   /orders/pay-guest/:guestId` body `{ method, clientRequestId }`; FE mở `AlertDialog` có breakdown
   tiền + chọn CASH/VNPAY + bắt buộc ca đang mở; `onSuccess` invalidate đủ 6 query key
   (`cash-shifts`, `cash-book`, `ledger-entries`, `ledger-integrity`, `revenue-report`,
   `dashboardIndicator`).
4. **Double submit** đặt món/tạo đơn: `disabled={isPending}` + `if (isPending) return` +
   `clientRequestId` (BE chống trùng).
5. **Tổng tiền của khách sai** (bỏ VAT/phí/giảm giá): BE trả `subtotal/discountTotal/
   serviceChargeAmount/taxTotal/grandTotal` trong `guestOrderSchema`; FE hiển thị đúng số BE sẽ thu,
   disable nút thanh toán nếu thiếu.
6. **`/payment-success` 404**: thêm route redirect; chuẩn hoá `FRONTEND_URL` không kèm `/guest`.
7. **Trang kết quả thanh toán tin query param**: phải gọi `GET /guest/orders` xác nhận
   `payment.status === SUCCESS` rồi mới hiện "thành công".
8. **401/403/429**: tách nhánh 429 (retry + toast), chỉ logout khi refresh thất bại thật; refresh
   theo `exp` (setTimeout) thay vì poll 1s.
9. **Badge "Đã thanh toán" chỉ cộng `items[0]`**: dùng `grandTotal`.

**Đo lường**: Playwright cho 5 luồng tiền (login, đặt món, thu tiền, đóng ca, thanh toán VNPay
sandbox); test double-click; axe/a11y cho form nhập tiền; bundle budget (`next build` không tăng quá
10%).

**Điều kiện thoát**: không token trong `localStorage`/URL; không mutation tiền nào thiếu xác nhận +
idempotency; Playwright xanh trên staging.

---

### M12 — Hạ tầng, backup, quan sát, rollback (3 ngày)

**Phạm vi**: `Dockerfile`, `docker-compose.yml`, `deploy/`, `docs/deploy.md`, `docs/backup.md`,
`src/routes/health`, `.github/workflows`.

**Việc phải làm**

1. **Rollback được**: tag image theo `${GIT_SHA}`, giữ 3 bản; compose dùng `IMAGE_TAG` bắt buộc;
   `scripts/deploy.sh` fail nếu thiếu. Diễn tập: deploy sha B → `IMAGE_TAG=A docker compose up -d be`
   trong < 60s, `GET /ledger-entry/integrity` = 0.
2. **Backup offsite + alert**: đẩy dump lên object storage, mã hoá; alert khi fail hoặc bản mới nhất
   > 26h; test restore tự động hằng tuần vào DB tạm + so `count(*)` các bảng chính.
3. **Restore an toàn**: `docker compose stop be` → `psql --single-transaction --no-owner` → bản dump
   an toàn lưu vào `BACKUP_DIR` (không `/tmp`).
4. **Không boot app khi deploy**: `create-permissions` đã bỏ khỏi `deploy:prepare:prod` (vòng này);
   vẫn phải tách script khỏi `AppModule` (dùng `createApplicationContext` hoặc export route list ra
   JSON lúc build) để không tạo instance thứ hai chạy cron/BullMQ.
5. **Múi giờ DB**: container Postgres đặt `TZ=UTC`/`PGTZ=UTC` (app giữ `Asia/Ho_Chi_Minh`) hoặc
   chuyển cột sang `TIMESTAMPTZ`; mọi `createdAt` do app set, không dựa `DEFAULT CURRENT_TIMESTAMP`.
6. **Metric/alert tối thiểu**: `prom-client` + `/metrics` (chặn ở Caddy):
   `http_request_duration_seconds`, `http_5xx_total`, `bullmq_jobs_failed_total`,
   `ledger_imbalance`, `payments_without_entry`, `reconciliation_issues`; log JSON có `requestId`
   (`x-request-id` trả về client); tách `/health/live` và `/health/ready`, không trả `errors` ra
   public ở production.
7. **Cron/BullMQ chống trùng**: `SET lock:<name> NX PX` hoặc `pg_advisory_xact_lock`; hoặc tách
   worker 1 replica, `be` N replica với `DISABLE_CRON=true`.
8. **Giới hạn tài nguyên**: `logging.max-size`, `deploy.resources`, `stop_grace_period: 30s`,
   `init: true`, bỏ `container_name`; Redis `--requirepass` + `maxmemory`; Postgres runtime user
   `app_rw` (không phải owner), `migrator` riêng cho DDL.

**Đo lường**: `docker compose config` có logging/limits/healthcheck; test sập Postgres ⇒
`/health/ready` 503, `/health/live` 200; diễn tập rollback + restore có biên bản.

**Pháp lý**: lưu log & dữ liệu theo NĐ 53/2022 (nếu thuộc phạm vi); backup là bằng chứng "không mất
dữ liệu kế toán" khi bị kiểm tra.

**Điều kiện thoát**: rollback và restore đã diễn tập thật trên staging, có biên bản + thời gian.

---

### M13 — Bảo mật & dependency (2 ngày)

**Phạm vi**: toàn repo, `package.json`, cấu hình CORS/CSP.

**Việc phải làm**

1. **`npm audit`** — **đã xong phần làm được ngay** (§0.1 #37; chi tiết + lý do từng cái còn lại ở
   `docs/dependency-audit.md`): BE production từ 34 lỗ hổng / 21 high xuống **14 / 7 high / 0
   critical**, trong đó có `axios`, `express`, `path-to-regexp`, `multer`, `ws`, `zod`, `jws`, và gỡ
   hẳn `bull`. Còn lại: 4 high của Prisma 7 + 5 moderate của Nest 12 (đợt nâng major riêng, không
   phải bản vá), 3 high `glob`/`minimatch`/`brace-expansion` không có request nào chạm tới. FE (18
   lỗ hổng, 1 critical) phụ thuộc `next` ≥ 15.5.28 — xem ghi chú ở §0.3.
2. **CSP + security headers** ở FE — **đã xong** (§0.1 #35): CSP, HSTS, `nosniff`,
   `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `COOP`, `poweredByHeader: false`.
   Việc còn lại không nằm ở CSP: XSS thật sự phải chặn ở React + server, CSP chỉ giới hạn thiệt hại.
3. **Rate limit theo tài khoản** cho OTP/gửi lại mã — đã xong (§0.1 mục 31: 5 lượt gửi/15 phút cho
   một email, 5 lượt nhập sai cho một mã); đăng nhập đã có khoá tạm theo tài khoản (§0.1 mục 30).
   Throttler toàn cục đã chuyển từ khoá IP sang khoá user — **đã xong** (§0.1 #36).
4. **Rà `dangerouslySetInnerHTML`, log lộ token/PII**, `console.log` chứa payload thanh toán.
5. **Quét bí mật**: `git log -p -- .env`; rotate toàn bộ key từng nằm trên máy dev
   (`ACCESS_TOKEN_SECRET`, `VNPAY_SECRET_KEY`, `RESEND_API_KEY`, Cloudinary).
6. **Checklist OWASP ASVS L1** cho 8 luồng chính (auth, thanh toán, upload, báo cáo, export).

**Đo lường**: `npm audit --audit-level=high` = 0; CSP header present; 0 secret trong lịch sử git
(hoặc đã rotate).

**Điều kiện thoát**: không còn lỗ hổng critical/high chưa có biện pháp bù được ghi nhận.

---

### M14 — UAT, go-live, hypercare (4 ngày)

**Việc phải làm**

1. **UAT theo vai**: chủ quán, quản lý chi nhánh, thu ngân, bếp, kế toán — mỗi vai 5 kịch bản, ghi
   biên bản có chữ ký.
2. **Kịch bản tiền cuối**: 1 ngày bán giả lập 200 đơn (tiền mặt + VNPay + cọc + huỷ + hoàn + voucher)
   ⇒ đối chiếu: doanh thu báo cáo = sổ cái = tiền két + sao kê VNPay.
3. **Diễn tập sự cố**: mất Redis, mất Postgres, job fail, deploy lỗi migration, khôi phục backup.
4. **Cutover**: chạy song song 3–5 ngày với hệ thống cũ (nếu có) hoặc sổ tay; chốt số đầu kỳ.
5. **Hypercare 2 tuần**: mỗi ngày kiểm 6 chỉ số (dưới), họp 15 phút, ngưỡng dừng khẩn cấp.

**Bảng chỉ số hypercare (đo hằng ngày)**

| Chỉ số | Ngưỡng | Hành động nếu vượt |
|---|---|---|
| `ledger_imbalance` | 0 | dừng bán, kiểm bút toán |
| `payments_without_entry` | 0 | đối soát ngay trong ngày |
| `reconciliation_issues{MISSING_IN_LEDGER}` | 0 | kiểm webhook/intent |
| tỷ lệ 5xx | < 0,5% | rollback nếu > 2% trong 10 phút |
| p95 `/orders`, `/reports` | < 500ms / 800ms | kiểm index/queue |
| chênh lệch két cuối ca | 0 (có giải trình nếu khác) | huấn luyện lại thu ngân |

**Điều kiện thoát**: 14 ngày hypercare không có sự cố tiền mức 1; biên bản bàn giao + tài liệu vận
hành (runbook) đã cập nhật theo thực tế.

---

## 4. Việc cần chốt với người ngoài kỹ thuật (chặn M10 và một phần M9)

| Câu hỏi | Ai trả lời | Ảnh hưởng |
|---|---|---|
| Doanh nghiệp hay hộ kinh doanh? Chế độ kế toán nào (TT 200 hay TT 133)? | Kế toán trưởng | Mẫu sổ, tài khoản, báo cáo |
| Mức thuế GTGT từng nhóm hàng (đồ ăn 8%, bia/rượu 10%) và thời điểm áp dụng | Kế toán trưởng | `SKU.taxRate`, hoá đơn |
| Nhà cung cấp hoá đơn điện tử + mẫu số/ký hiệu | Kế toán + chủ dự án | M10 |
| Thời hạn lưu PII khách (SĐT đặt bàn) và phần nào phải giữ trên hoá đơn | Kế toán + luật sư | M9 |
| Hệ thống có thuộc phạm vi NĐ 53/2022 (lưu dữ liệu tại VN) không | Luật sư | M9, M12 |
| Voucher của quán là "giảm giá" hay "khuyến mại phải đăng ký" (NĐ 81/2018) | Luật sư | M8 |
| Có bán cho khách nước ngoài / xuất hoá đơn ngoại tệ không | Kế toán | `currency` trong sổ |

---

## 5. Rủi ro còn lại nếu không làm đủ (chấp nhận có ý thức)

1. **Tách bill chưa có** (chuyển bàn và gộp đơn đã có — §0.1 #38, #39, đã bấm thử trên Chrome
   thật ở #40) — muốn tách thì tạo đơn riêng ngay từ lúc gọi; nếu làm sau go-live phải đào tạo lại.
2. **Redis là nguồn sự thật tồn kho** — mất Redis giữa giờ bán ⇒ cần dừng bán, khôi phục, đối chiếu
   tay (đã có runbook).
3. **Sổ cái append-only bằng trigger DB** chỉ bảo vệ khi app dùng user không có quyền DDL; nếu vẫn
   dùng `postgres` superuser thì trigger vẫn chặn được nhưng có thể bị `DISABLE TRIGGER` — cần role
   riêng (M12).
4. **Hoá đơn điện tử** là điều kiện pháp lý; nếu go-live trước khi có, phải có văn bản của kế toán
   về phương án hoá đơn giấy/bên ngoài trong giai đoạn chuyển tiếp.
5. **UAT mỏng** (chỉ chủ quán test) ⇒ rủi ro cao nhất là ca đêm/cuối tuần, khi không có hỗ trợ.

---

## 6. Tệp tham chiếu trong repo

- ADR sổ cái: `docs/adr/0001-ledger-doi-soat-multi-branch.md`
- Deploy: `docs/deploy.md` · Backup: `docs/backup.md` · Runbook dữ liệu: `docs/runbook-data-infra.md`
- CI: `.github/workflows/ci.yml`, `.github/workflows/e2e.yml`
- Test tài chính: `test/finance.e2e-spec.ts` (2.032 dòng) — nơi bổ sung kịch bản hoàn tiền/cọc
