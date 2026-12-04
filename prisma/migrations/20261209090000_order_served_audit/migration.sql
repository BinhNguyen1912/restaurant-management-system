-- "Đã lên món": phục vụ bưng món ra bàn, đơn chuyển COMPLETED.
--
-- Tách khỏi `KITCHEN_ITEM_STATUS_CHANGED`: bếp nói "món xong" và phục vụ nói "món đã tới bàn" là
-- hai mốc khác nhau, cách nhau vài phút. Gộp lại thì không truy được ai đã chốt đơn — đúng thứ cần
-- biết khi khách khiếu nại món chưa ra mà đơn đã hoàn tất.
ALTER TYPE "public"."AuditAction" ADD VALUE 'ORDER_SERVED';
