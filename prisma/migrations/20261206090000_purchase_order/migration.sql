-- Đơn mua hàng & nhận hàng một phần (ticket #08, F2 đợt 2).
--
-- Cố ý KHÔNG kèm câu `ALTER TABLE "CashShift" ALTER COLUMN "updatedAt" DROP DEFAULT` mà
-- `prisma migrate diff` vẫn đề xuất: đó là drift cũ giữa migration history và schema, không thuộc
-- vé này, và đụng vào bảng tiền của vé khác thì phải có vé riêng.

-- CreateEnum
CREATE TYPE "public"."PurchaseOrderStatus" AS ENUM ('DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "public"."AuditAction" ADD VALUE 'PURCHASE_ORDER_CREATED';
ALTER TYPE "public"."AuditAction" ADD VALUE 'PURCHASE_ORDER_UPDATED';
ALTER TYPE "public"."AuditAction" ADD VALUE 'PURCHASE_ORDER_CONFIRMED';
ALTER TYPE "public"."AuditAction" ADD VALUE 'PURCHASE_ORDER_RECEIVED';
ALTER TYPE "public"."AuditAction" ADD VALUE 'PURCHASE_ORDER_CANCELLED';
ALTER TYPE "public"."AuditAction" ADD VALUE 'PURCHASE_ORDER_CLOSED';

-- AlterEnum
ALTER TYPE "public"."AuditEntityType" ADD VALUE 'PURCHASE_ORDER';

-- AlterTable
ALTER TABLE "public"."StockReceipt" ADD COLUMN     "purchaseOrderLineId" INTEGER;

-- CreateTable
CREATE TABLE "public"."PurchaseOrder" (
    "id" SERIAL NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "supplierId" INTEGER NOT NULL,
    "status" "public"."PurchaseOrderStatus" NOT NULL DEFAULT 'DRAFT',
    "expectedAt" TIMESTAMP(3),
    "note" VARCHAR(500),
    "totalAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "closedReason" VARCHAR(500),
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."PurchaseOrderLine" (
    "id" SERIAL NOT NULL,
    "purchaseOrderId" INTEGER NOT NULL,
    "ingredientId" INTEGER NOT NULL,
    "orderedQty" DOUBLE PRECISION NOT NULL,
    "receivedQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "unitCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "note" VARCHAR(255),

    CONSTRAINT "PurchaseOrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_code_key" ON "public"."PurchaseOrder"("code");

-- CreateIndex
CREATE INDEX "PurchaseOrder_supplierId_status_idx" ON "public"."PurchaseOrder"("supplierId", "status");

-- CreateIndex
CREATE INDEX "PurchaseOrder_status_expectedAt_idx" ON "public"."PurchaseOrder"("status", "expectedAt");

-- CreateIndex
CREATE INDEX "PurchaseOrderLine_purchaseOrderId_idx" ON "public"."PurchaseOrderLine"("purchaseOrderId");

-- CreateIndex
CREATE INDEX "PurchaseOrderLine_ingredientId_idx" ON "public"."PurchaseOrderLine"("ingredientId");

-- CreateIndex
CREATE INDEX "StockReceipt_purchaseOrderLineId_receivedAt_idx" ON "public"."StockReceipt"("purchaseOrderLineId", "receivedAt");

-- AddForeignKey
ALTER TABLE "public"."PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "public"."Supplier"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "public"."PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "public"."User"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "public"."PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "public"."PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "public"."PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "public"."Ingredient"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "public"."StockReceipt" ADD CONSTRAINT "StockReceipt_purchaseOrderLineId_fkey" FOREIGN KEY ("purchaseOrderLineId") REFERENCES "public"."PurchaseOrderLine"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
