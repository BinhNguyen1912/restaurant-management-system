-- Nhật ký cho vòng đời đặt bàn (ticket #01, plan §F1 lát cắt 1).
--
-- Vì sao: `ReservationStatus` khai 7 trạng thái nhưng mã nguồn chỉ ghi được 2 (`DEPOSITED` khi
-- thu cọc xong, `CANCELLED` khi thanh toán cọc hỏng). Mở bốn trạng thái còn lại mà không ghi nhật
-- ký thì "ai đã cho khách không tới" và "ai đã huỷ lượt có cọc" không trả lời được — mà trạng thái
-- quyết định chuyện gì xảy ra với tiền cọc, nên đây là thao tác phải giải trình được như huỷ đơn.
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'RESERVATION_STATUS_CHANGED';

ALTER TYPE "public"."AuditEntityType" ADD VALUE IF NOT EXISTS 'RESERVATION';
