-- Nhật ký thao tác cho danh mục nhà cung cấp (tickets/07 F2.1).
--
-- Thiếu hai giá trị enum này thì `AuditLogService` không ghi được, và service tạo nhà cung cấp sẽ
-- ném lỗi ngay sau khi đã ghi DB — đúng kiểu lỗi nửa đường khó thấy trên dev nhưng nổ trên prod.

-- AlterEnum
ALTER TYPE "public"."AuditAction" ADD VALUE 'SUPPLIER_CREATED';
ALTER TYPE "public"."AuditAction" ADD VALUE 'SUPPLIER_UPDATED';
ALTER TYPE "public"."AuditAction" ADD VALUE 'SUPPLIER_DEACTIVATED';
ALTER TYPE "public"."AuditAction" ADD VALUE 'SUPPLIER_DELETED';

-- AlterEnum
ALTER TYPE "public"."AuditEntityType" ADD VALUE 'SUPPLIER';
