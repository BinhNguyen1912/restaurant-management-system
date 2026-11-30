-- Nhật ký cho màn hình bếp (ticket #11, F5).
--
-- Hai hành động tách khỏi `ORDER_ITEM_VOIDED` chứ không gộp vào nó: gửi bếp và đổi trạng thái bếp
-- xảy ra nhiều lần trên cùng một đơn, lọc nhật ký theo `ORDER_ITEM_VOIDED` không được lẫn chúng.
ALTER TYPE "public"."AuditAction" ADD VALUE 'KITCHEN_ITEM_SENT';
ALTER TYPE "public"."AuditAction" ADD VALUE 'KITCHEN_ITEM_STATUS_CHANGED';
