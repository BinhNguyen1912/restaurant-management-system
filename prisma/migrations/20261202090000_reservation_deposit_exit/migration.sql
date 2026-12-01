-- Tiền cọc của lượt đặt bàn khi khách bỏ quán (ticket #03).
--
-- Cọc bảo đảm (SECURITY) thì mất: đó là phạt vi phạm, không phải giá dịch vụ ⇒ không hoá đơn,
-- không GTGT, không vào doanh thu bán hàng. Cọc trả trước (PREPAYMENT) thì hoàn lại.
ALTER TYPE "LedgerRefType" ADD VALUE IF NOT EXISTS 'RESERVATION_DEPOSIT_FORFEIT';
ALTER TYPE "LedgerRefType" ADD VALUE IF NOT EXISTS 'RESERVATION_DEPOSIT_REFUND';

-- Tài khoản nhận khoản phạt cọc. Loại REVENUE vì nó là thu nhập, nhưng KHÔNG phải doanh thu bán
-- hàng: báo cáo doanh thu chỉ cộng REVENUE_FOOD / SERVICE_CHARGE (revenue-summary.ts), nên cột
-- doanh thu không bị đội lên bởi tiền phạt cọc.
INSERT INTO "LedgerAccount" ("code", "name", "type", "isCash", "isSystem", "isActive", "currency", "createdAt", "updatedAt")
VALUES ('DEPOSIT_FORFEIT', 'Thu nhập phạt cọc đặt bàn', 'REVENUE', false, true, true, 'VND', NOW(), NOW())
ON CONFLICT ("code") DO NOTHING;
