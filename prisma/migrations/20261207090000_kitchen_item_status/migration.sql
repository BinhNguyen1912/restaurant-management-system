-- Trạng thái bếp cho dòng món (ticket #11, F5).
--
-- Thêm hai cột chứ không một: `sentToKitchenAt` là CỔNG (món chưa gửi bếp thì bếp không thấy),
-- `kitchenStatus` là vòng đời sau khi đã gửi. Dòng cũ có `sentToKitchenAt` NULL nên màn hình bếp
-- không tràn toàn bộ đơn lịch sử.
CREATE TYPE "public"."KitchenItemStatus" AS ENUM ('PENDING', 'COOKING', 'READY');

ALTER TABLE "public"."ProductSKUSnapshot"
ADD COLUMN     "kitchenStatus" "public"."KitchenItemStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "sentToKitchenAt" TIMESTAMP(3);

CREATE INDEX "ProductSKUSnapshot_sentToKitchenAt_kitchenStatus_idx" ON "public"."ProductSKUSnapshot"("sentToKitchenAt", "kitchenStatus");
