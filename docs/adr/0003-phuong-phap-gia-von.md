# ADR 0003 — Phương pháp giá vốn: bình quân gia quyền

- **Trạng thái**: Đề xuất — chờ kế toán xác nhận (vé #09)
- **Ngày**: 2026-12-02
- **Phạm vi**: `restaurant-management-system` (BE NestJS + Prisma/Postgres)
- **Kế hoạch liên quan**: `docs/feature-plan.md` §F2 đợt 3, vé #09 và #10

## Bối cảnh

F2 đợt 3 (công nợ phải trả) cần định giá hàng xuất kho để ghi `Nợ INVENTORY / Có AP` và để COGS
khớp với giá trị nhập thực tế. Có hai phương pháp thông dụng: bình quân gia quyền và FIFO.

Mã nguồn **đã** dùng bình quân gia quyền:

- `prisma/schema.prisma:1426` ghi rõ `unitCost` của nguyên liệu "được tính lại theo bình quân
  gia quyền để COGS sát thực tế".
- `Ingredient.unitCost` (`schema.prisma:1434`) là giá trị duy nhất được dùng khi trừ kho, tính
  COGS (`src/shared/service/cogs.service.ts`) và khi chốt phiên kiểm kê
  (`src/shared/service/stocktake-ledger.ts`, cột `unitCost`/`varianceValue` ở `schema.prisma:2111`
  và `:2131`).

FIFO sẽ cần một lớp lô hàng (lot) mới: mỗi phiếu nhập một lô, mỗi lần xuất phải trừ dần theo lô,
cộng bảng tồn theo lô và bút toán theo từng lô. Đó là thay đổi mô hình dữ liệu, không phải một
tuỳ chọn cấu hình.

## Quyết định đề xuất (chưa phê duyệt)

Việc lưu ADR này không mở khoá vé #09/#10. D1–D4 là phương án cần kế toán duyệt, không phải
cam kết rằng các bút toán nhập kho, trả hàng hay khoá kỳ đã được triển khai.

### D1 — Dùng bình quân gia quyền (weighted average)

`Ingredient.unitCost` là giá vốn trên một đơn vị nguyên liệu. Mỗi lần nhận hàng:

```
unitCost_mới = (tồnQty × unitCost_cũ + nhậpQty × giáNhập) / (tồnQty + nhậpQty)
```

- `tồnQty` là tồn kho tại thời điểm nhận (đọc trong cùng transaction với bút toán nhập kho).
- Làm tròn `unitCost` về 2 chữ số thập phân (cột `Decimal(14,2)`), phần dư dồn vào **giá trị** của
  bút toán trong kỳ, không dồn vào `unitCost` (tránh sai số tích luỹ).
- `tồnQty = 0` thì `unitCost_mới = giáNhập`.
- Hiện trạng tại `src/shared/service/stock-receipt-posting.ts` còn coi `unitCost_cũ = 0` là chưa
  khai giá: dùng giá nhập thay vì bình quân tồn cũ. Phải xác nhận riêng ngoại lệ này với kế toán.

### D2 — Giá vốn của món ăn là cuộn theo công thức

Món ăn không có `unitCost` riêng: giá vốn món = Σ (số lượng nguyên liệu trong `Recipe` ×
`unitCost` của nguyên liệu tại thời điểm bán), đúng như `cogs.service.ts` đang làm. Bán thành phẩm
không được định giá lần hai.

### D3 — Hàng trả lại nhà cung cấp

Trả lại theo **giá vốn hiện hành** của nguyên liệu tại thời điểm trả (không phải giá của lô đã
nhập). Bút toán: `Nợ AP / Có INVENTORY` với `số lượng trả × unitCost hiện hành`; nếu chênh với giá
trên hoá đơn mua (ví dụ nhà cung cấp đồng ý giá khác), phần chênh ghi vào tài khoản điều chỉnh
giá mua (`PURCHASE_PRICE_VARIANCE`) để `Σ AP` vẫn khớp hoá đơn.

### D4 — Đổi giá giữa kỳ

Không hồi tố. `unitCost` chỉ đổi theo các lần nhận hàng **sau** thời điểm thay đổi; báo cáo kỳ đã
chốt không tính lại. Muốn đánh giá lại toàn bộ tồn kho thì dùng phiên kiểm kê (F3): chênh lệch đã
có bút toán điều chỉnh riêng.

## Phương án đã loại

| Phương án | Vì sao không chọn |
| --- | --- |
| FIFO | Cần bảng lô hàng + tồn theo lô + bút toán theo lô; đổi toàn bộ đường trừ kho, kiểm kê và COGS. Chưa có nhu cầu nghiệp vụ nào nêu lý do cần FIFO (quán ăn nguyên liệu tươi, vòng quay ngắn). |
| Giá nhập của lần gần nhất (last cost) | Bỏ qua tồn cũ, giá vốn nhảy theo lần mua cuối; COGS sai rõ khi mua giá cao/lô lớn. |
| Không định giá, chỉ ghi số lượng | `Nợ INVENTORY / Có AP` không có cơ sở, công nợ phải trả không đối chiếu được với tồn kho. |

## Hệ quả

- F2 đợt 3 (`#10`) vẫn chờ kế toán xác nhận phương pháp giá vốn; ADR này chưa mở khoá triển khai.
- Khi triển khai bút toán nhập kho, phải ghi `unitCost` đã dùng (hiện đã có ở dòng đơn mua/phiếu nhập) để sau
  này đối chiếu lại được.
- **Cần kế toán xác nhận** (D1 và D3) trước khi dùng số liệu cho báo cáo thuế; nếu kế toán chọn
  FIFO, ADR này bị thay thế và phần định giá của #10 phải làm lại (đây là lý do quyết định được
  đặt trước).
