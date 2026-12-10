# ADR 0004 — Thuế và phí phục vụ theo kênh bán (tại quán / mang về / giao hàng)

- **Trạng thái**: Đề xuất — chờ kế toán xác nhận (vé #12)
- **Ngày**: 2026-12-02
- **Phạm vi**: `restaurant-management-system` (BE NestJS + Prisma/Postgres)
- **Kế hoạch liên quan**: `docs/feature-plan.md` §F7, vé #12 và #13

## Bối cảnh

F7 thêm hai kênh mới: mang về (`TAKEAWAY`) và giao hàng (`DELIVERY`). Hàm tính tiền hiện tại
(`src/shared/service/order-money.ts`) áp dụng **một** công thức cho mọi đơn:

- `serviceChargeAmount = billBeforeTax × serviceChargeRate` (dòng ~188–191), tức phí phục vụ tính
  trên tổng tiền món và cũng nằm trong cơ sở tính VAT.
- VAT tính theo từng mức thuế dòng món (`taxLines`), làm tròn VND ở mỗi mức, và khi đơn chỉ có một
  mức thuế thì làm tròn **một lần** (dòng ~209–247).

Thêm kênh mới mà không chốt quy tắc thì công thức này phải viết lại giữa đường, đúng lúc đang có
hoá đơn thật.

## Quyết định đề xuất (chưa phê duyệt)

D1–D5 dưới đây là phương án thảo luận, chưa phải quy tắc kế toán được chấp thuận hay tính năng
đã triển khai. Vé #12/#13 vẫn bị chặn; không được dùng tài liệu này để tự chốt VAT phí giao.

### D1 — Kênh tại quán (`AT_TABLE`) giữ nguyên công thức

Không đổi một dòng nào trong `computeOrderMoney` cho `AT_TABLE`. Mọi thay đổi của F7 phải nằm sau
một nhánh theo `OrderType`; test hiện có của đơn tại quán là hàng rào chống hồi quy.

### D2 — Phí phục vụ chỉ áp cho `AT_TABLE`

| Kênh | Phí phục vụ |
| --- | --- |
| `AT_TABLE` | Theo `serviceChargeRate` của chi nhánh (như hiện nay) |
| `TAKEAWAY` | 0 |
| `DELIVERY` | 0 |
| `RESERVATION` | Theo chi nhánh (đơn đặt trước vẫn phục vụ tại quán) |

Lý do: phí phục vụ trả cho việc phục vụ tại bàn; khách mang về/giao hàng không dùng dịch vụ đó.

### D3 — Phí giao hàng chịu VAT cùng mức với hàng hoá

- Phương án đang xét: phí giao là một dòng chịu thuế riêng, dùng mức VAT mặc định của chi
  nhánh (không cố định 8%). **Chưa chốt** cách xử lý đơn có nhiều mức VAT hàng hoá; kế toán phải
  xác nhận mức áp cho phí giao trước khi triển khai.
- Phí giao **không** nằm trong cơ sở phí phục vụ (D2 đã đặt phí phục vụ = 0 cho `DELIVERY`).
- Phí giao không chịu giảm giá voucher trừ khi voucher khai rõ áp cho phí giao (mặc định: không).
- Doanh thu phí giao ghi vào tài khoản riêng `REVENUE_DELIVERY_FEE` (không gộp `REVENUE_FOOD`), và
  VAT của phí giao ghi cùng dòng `TAX_PAYABLE` của đơn.

### D4 — Làm tròn: một lần, ở cuối, trên toàn đơn

Đề xuất cho đơn một mức thuế: gộp cơ sở tính thuế (món + phí giao) rồi làm tròn VND **một lần**.
Cách phân bổ phí giao ở đơn nhiều mức thuế và cách xử lý giá đã gồm/chưa gồm VAT còn cần được
chốt bằng ví dụ tính tay; không thay đổi hành vi hiện tại của kênh cũ.

### D5 — Bất biến tiền của đơn không đổi

Tổng thanh toán phải khớp tổng các thành phần theo chế độ giá đã gồm/chưa gồm VAT, không cộng
VAT lần hai khi giá đã gồm thuế. Công thức cho phí giao cần được kế toán xác nhận; với
`deliveryFee = 0`, kết quả kênh cũ phải giữ nguyên. Sổ cái phải cân (`Σ Nợ = Σ Có`).

## Phương án đã loại

| Phương án | Vì sao không chọn |
| --- | --- |
| Phí giao không chịu thuế | Dễ gây sai lệch với hoá đơn GTGT của bên giao vận; nếu kế toán chọn phương án này thì chỉ đổi `rate` của dòng phí giao về 0, không đổi cấu trúc. |
| Áp phí phục vụ cho mọi kênh | Khách mang về bị thu thêm phí không có dịch vụ tương ứng — sai nghiệp vụ và dễ bị khiếu nại. |
| Gộp phí giao vào `REVENUE_FOOD` | Báo cáo tách doanh thu theo kênh (yêu cầu nghiệm thu của F7) không còn đọc được. |
| Tính phí giao như một dòng món trong `items` | Trộn tiền dịch vụ vào tiền món làm sai COGS, số lượng món và báo cáo món bán chạy. |

## Hệ quả

- F7 (`#13`) vẫn chờ xác nhận vé #12; khi được duyệt, nhánh `DELIVERY` phải có test từng kênh và test
  đối chiếu `Σ` các phần bằng `grandTotal` từng đồng.
- **Cần kế toán xác nhận trước khi code** D2–D5, đặc biệt mức VAT của phí giao, đơn nhiều mức
  thuế và giá đã gồm VAT. Không cam kết rằng quyết định khác chỉ cần đổi cấu hình.
- Báo cáo doanh thu phải thêm cột/hàng "Phí giao" và tách theo `OrderType`; `docs/capability-map.md`
  phải cập nhật khi F7 xong.
