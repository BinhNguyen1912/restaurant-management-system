-- Tách hoá đơn (ticket #05, F4): một bàn trả tiền riêng từng người.
--
-- Hoá đơn của một bàn là TẬP đơn còn mở của khách, nhưng đơn vị ghi sổ / in phiếu vẫn là từng đơn.
-- Nên mỗi phần tách giữ phân bổ tiền theo từng đơn (`allocations` JSON) và khi thu thì mỗi đơn nhận
-- một `Payment` riêng — không có đường thu tiền thứ hai song song với đường cũ.

CREATE TYPE "OrderSplitMode" AS ENUM ('BY_ITEMS', 'BY_GUESTS');
CREATE TYPE "OrderSplitStatus" AS ENUM ('OPEN', 'COMPLETED', 'CANCELLED');
CREATE TYPE "OrderSplitPartStatus" AS ENUM ('PENDING', 'PAID');

CREATE TABLE "OrderSplit" (
    "id" SERIAL NOT NULL,
    "branchId" INTEGER NOT NULL,
    "guestId" INTEGER,
    "mode" "OrderSplitMode" NOT NULL,
    "partCount" INTEGER NOT NULL,
    "totalAmount" DECIMAL(14,2) NOT NULL,
    "status" "OrderSplitStatus" NOT NULL DEFAULT 'OPEN',
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "OrderSplit_pkey" PRIMARY KEY ("id"),
    -- Số phần phải ≥ 2: "tách" một phần là không tách.
    CONSTRAINT "CK_OrderSplit_partCount" CHECK ("partCount" >= 2),
    CONSTRAINT "CK_OrderSplit_totalAmount" CHECK ("totalAmount" > 0)
);

CREATE TABLE "OrderSplitPart" (
    "id" SERIAL NOT NULL,
    "splitId" INTEGER NOT NULL,
    "partIndex" INTEGER NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "status" "OrderSplitPartStatus" NOT NULL DEFAULT 'PENDING',
    "paidAt" TIMESTAMP(3),
    "allocations" JSONB NOT NULL,
    "paymentRefs" JSONB,

    CONSTRAINT "OrderSplitPart_pkey" PRIMARY KEY ("id"),
    -- Phần 0 đồng nghĩa với kế hoạch chia sai (Σ các phần ≠ gốc) — chặn ở tầng DB.
    CONSTRAINT "CK_OrderSplitPart_amount" CHECK ("amount" > 0)
);

CREATE UNIQUE INDEX "OrderSplitPart_splitId_partIndex_key" ON "OrderSplitPart"("splitId", "partIndex");
CREATE INDEX "OrderSplit_branchId_createdAt_idx" ON "OrderSplit"("branchId", "createdAt");
CREATE INDEX "OrderSplit_guestId_status_idx" ON "OrderSplit"("guestId", "status");
CREATE INDEX "OrderSplitPart_status_idx" ON "OrderSplitPart"("status");

ALTER TABLE "OrderSplit" ADD CONSTRAINT "OrderSplit_branchId_fkey"
    FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "OrderSplit" ADD CONSTRAINT "OrderSplit_guestId_fkey"
    FOREIGN KEY ("guestId") REFERENCES "Guest"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "OrderSplit" ADD CONSTRAINT "OrderSplit_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "OrderSplitPart" ADD CONSTRAINT "OrderSplitPart_splitId_fkey"
    FOREIGN KEY ("splitId") REFERENCES "OrderSplit"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
