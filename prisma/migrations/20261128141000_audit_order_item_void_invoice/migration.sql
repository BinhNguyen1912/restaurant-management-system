-- AlterEnum: huỷ món + cấp phiếu tính tiền là thao tác có dấu vết
ALTER TYPE "AuditAction" ADD VALUE 'ORDER_ITEM_VOIDED';
ALTER TYPE "AuditAction" ADD VALUE 'INVOICE_ISSUED';

-- AlterEnum
ALTER TYPE "AuditEntityType" ADD VALUE 'INVOICE';
