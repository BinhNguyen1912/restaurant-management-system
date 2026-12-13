-- Khách trả qua tài khoản NHÂN VIÊN (chuyển khoản / ví điện tử).
--
-- Trước đây chỉ có hai đường ghi sổ: Nợ CASH (tiền mặt tại quầy) và Nợ VNPAY_CLEARING (tiền VNPay
-- chờ về). Ca phổ biến ngoài đời — khách chuyển khoản vào tài khoản của nhân viên đứng quầy — không
-- có chỗ ghi, nên nó bị thu giả làm tiền mặt: sổ nói "tiền trong két", trong khi két không có đồng
-- nào. Hệ quả: đóng ca thì `expectedCash` cao hơn tiền đếm thật và hệ thống sinh khoản THIẾU QUỸ
-- GIẢ, quy trách nhiệm cho nhân viên về số tiền đang nằm trong tài khoản họ.
--
-- Hai giá trị mới:
--   ORDER_PAID_STAFF_ACCOUNT : Nợ STAFF_RECEIVABLE / Có doanh thu... (khoản phải thu từ nhân viên)
--   STAFF_RECEIVABLE_SETTLE  : Nợ CASH hoặc BANK / Có STAFF_RECEIVABLE (nhân viên nộp lại)
--
-- Tài khoản STAFF_RECEIVABLE được seed bởi `ledger-accounts.seed.ts` (upsert theo `code`), nên
-- migration này chỉ mở enum.
ALTER TYPE "LedgerRefType" ADD VALUE IF NOT EXISTS 'ORDER_PAID_STAFF_ACCOUNT';
ALTER TYPE "LedgerRefType" ADD VALUE IF NOT EXISTS 'STAFF_RECEIVABLE_SETTLE';
