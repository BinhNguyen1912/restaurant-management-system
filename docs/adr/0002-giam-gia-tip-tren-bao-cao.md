# ADR 0002 — Giảm giá và tip trên báo cáo: đọc từ snapshot của đơn

- **Trạng thái**: Đã áp dụng (`§0.1 #43`)
- **Ngày**: 2026-11-29
- **Phạm vi**: `restaurant-management-system` (BE NestJS + Prisma/Postgres)
- **Kế hoạch liên quan**: `docs/prod-readiness-plan.md` mục M2 #3, M2 #4

## Bối cảnh

Báo cáo doanh thu dựng từ **dòng sổ cái** (`revenue-summary.ts`), và công thức mỗi cột là:

```ts
cell.gross = cell.net.minus(cell.serviceCharge).add(cell.discount)   // revenue-summary.ts:154
cell.grandTotal = cell.net.add(cell.tip).add(cell.tax).add(cell.rounding)
```

Nhưng sổ cái **chưa bao giờ có dòng `DISCOUNT` và `TIP_PAYABLE`** — `buildOrderLedgerLines`
ghi Có doanh thu món đã trừ giảm giá, và tip thì không ghi dòng nào. Hệ quả đo được:

| Triệu chứng | Nguyên nhân | Bằng chứng |
| --- | --- | --- |
| Cột "Giảm giá" luôn 0 dù đơn có voucher | không có dòng `DISCOUNT` nào được ghi | `order-ledger-lines.ts` (chỉ Có `REVENUE_FOOD`/`SERVICE_CHARGE`/`TAX_PAYABLE`/`ROUNDING_ADJUSTMENT`) |
| "Tiền món" của đơn giảm giá thấp hơn thực tế | `gross = net + discount`, mà `discount = 0` ⇒ `gross` = doanh thu **sau** giảm và **sau** VAT | cùng công thức trên |
| Tip chui vào `ROUNDING_ADJUSTMENT` | tip không có tài khoản nhận, phần chênh dồn vào dòng làm tròn | `order-ledger-lines.ts:97-102` |
| Bất biến "lệch làm tròn ≤ 1đ" (M2 #4) không kiểm được | đơn có tip làm `ROUNDING_ADJUSTMENT` phình to | như trên |

## Quyết định

### D1 — Giảm giá đọc từ `Order`, không từ sổ
Cột `discount` của projection lấy từ `Order.discountTotal` của **đơn đã thu tiền**, khoá theo
`Payment.id` — chính là `refId` của bút toán thu tiền. Mỗi đơn cộng đúng một lần, và bút toán
hoàn tiền (`refType = REFUND`, `refId = paymentId`) **trả lại** phần giảm giá đó.

### D2 — Giảm giá quy về doanh thu THUẦN
`discount = discountTotal − VAT(discountTotal)` khi giá menu đã gồm VAT, ngược lại giữ nguyên.
100.000đ giảm giá chứa 7.407đ VAT thì chỉ 92.593đ là doanh thu mất đi. Nhờ vậy bất biến của
báo cáo luôn đúng: `gross − discount + serviceCharge = net`.

### D3 — `gross` giữ nguyên định nghĩa
`gross` tiếp tục là *tiền món trước giảm giá, chưa VAT*. Công thức không đổi; chỉ đầu vào
`discount` có thật. Cột này khớp với `REVENUE_FOOD` của sổ cái: `gross = REVENUE_FOOD + discount`.

### D4 — Tip ghi Có `TIP_PAYABLE` trong bút toán thu tiền
Tip là **nợ phải trả nhân viên**, không phải doanh thu của quán. Ghi thành dòng riêng thì
`ROUNDING_ADJUSTMENT` trở lại đúng vai trò "chênh lệch làm tròn ≤ 1đ" và cột "Tip" của báo cáo
(đã có sẵn nhánh `TIP_PAYABLE` trong `aggregateSummaries`) có số thật.

## Phương án đã loại

| Phương án | Vì sao không chọn |
| --- | --- |
| Ghi `Nợ DISCOUNT / Có REVENUE_FOOD (gross)` vào sổ | **Bút toán là append-only**: không thể thêm dòng giảm giá vào các ngày đã ghi, nên báo cáo quá khứ sai vĩnh viễn. Đọc từ đơn thì `recompute` sửa được cả ngày cũ vì đơn vẫn còn. |
| Như trên + ghi doanh thu **gộp** rồi treo công nợ giảm giá | Đổi nghĩa toàn bộ bút toán thu tiền (2 dòng nữa cho mỗi đơn) chỉ để dựng lại một con số mà đơn đã có sẵn; và phần VAT trong khoản giảm vẫn phải chia thêm một nguồn thứ ba ⇒ thêm một quyết định kế toán nữa. |
| Bỏ hẳn cột "Giảm giá" khỏi báo cáo | Mất thông tin người quản lý đang dùng (biểu đồ cơ cấu doanh thu và bảng báo cáo đều có cột này). |
| Tính `gross` bằng cách "hoàn ngược" VAT từ `REVENUE_FOOD` | Số đã làm tròn, hoàn ngược ra sai số ±1đ mỗi đơn và không kiểm chứng được với chứng từ. |

## Hệ quả

- Projection **phải tính lại** để thấy số mới: cron 01:05 chỉ làm 7 ngày gần nhất, kỳ cũ hơn
  phải bấm "Tính lại" (`POST /reports/revenue/recompute`) — không có migration, không đụng sổ.
- Mỗi lần recompute thêm **một** query: `order.findMany({ where: { paymentId: { in: [...] } } })`
  theo đúng tập payment gặp trong kỳ (không quét cả bảng).
- `gross` và `discount` là số **chưa VAT**; VAT vẫn nằm riêng ở `tax`. Cộng dồn ba cột này ra
  tiền khách trả là sai — phải dùng `grandTotal`.
- Đơn tạo trước khi có cột `pricesIncludeTax` mà giá chưa gồm thuế: `discount` giữ nguyên số
  trên đơn (đúng, vì thuế cộng lên trên chứ không nằm trong khoản giảm).

## Kiểm chứng

| Tầng | Test |
| --- | --- |
| Đơn vị | `revenue-summary.spec.ts`: giảm giá quy về thuần (100đ → 93đ, `gross` 926), giá chưa gồm VAT giữ nguyên, hoàn tiền trả lại giảm giá, mỗi đơn cộng một lần |
| Đơn vị | `order-ledger-lines.spec.ts`: tip ghi `TIP_PAYABLE`, không có `ROUNDING_ADJUSTMENT`, bút toán vẫn cân |
| E2E | `finance.e2e-spec.ts` "báo cáo: cột giảm giá lấy từ snapshot của đơn": đơn có voucher 10% → thu tiền → `discount` nhích đúng phần thuần, `gross` = doanh thu món của sổ + giảm giá, và chứng minh sổ **không** có dòng `DISCOUNT` |
