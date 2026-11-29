-- Snapshot "giá menu đã gồm VAT hay chưa" vào từng đơn.
--
-- `Order` đã snapshot `taxRate` và `serviceChargeRate` từ trước, nhưng công tắc `pricesIncludeTax`
-- thì mọi chỗ tính lại tiền (huỷ món, đổi số lượng/giảm giá, gộp đơn, đổi điểm) vẫn đọc TRỰC TIẾP
-- từ chi nhánh. Chủ quán bật/tắt công tắc đó trong lúc còn đơn chưa thu tiền ⇒ cùng một đơn được
-- hiểu hai cách: hoặc trích VAT ra khỏi tổng, hoặc cộng VAT lên trên. Cả hai đều "hợp lệ" với code
-- cũ, và cả hai đều sai với đơn đã báo giá cho khách.
ALTER TABLE "Order" ADD COLUMN "pricesIncludeTax" BOOLEAN NOT NULL DEFAULT true;

-- Đơn cũ: lấy theo chi nhánh tại thời điểm này. Lịch sử của công tắc không được lưu ở đâu, nên
-- đây là giá trị đúng nhất còn suy ra được — và nó khớp với cách các đơn đó đã được tính.
UPDATE "Order" o
SET "pricesIncludeTax" = b."pricesIncludeTax"
FROM "Branch" b
WHERE o."branchId" = b."id";
