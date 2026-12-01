-- Danh mục nhà cung cấp (tickets/07 F2.1).
--
-- Cột chuỗi `StockReceipt.supplier` GIỮ NGUYÊN: bản ghi cũ vẫn đọc được, backfill ghi `supplierId`
-- bên cạnh thay vì xoá dấu vết chuỗi gốc. FK để RESTRICT (không SetNull): xoá nhà cung cấp đã có
-- phiếu nhập là mất lịch sử mua, phải chặn ở cả tầng DB lẫn tầng service.

-- CreateTable
CREATE TABLE "public"."Supplier" (
    "id" SERIAL NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "phone" VARCHAR(30),
    "taxCode" VARCHAR(30),
    "note" VARCHAR(500),
    "openingBalance" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" INTEGER,
    "updatedById" INTEGER,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "public"."StockReceipt" ADD COLUMN     "supplierId" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "Supplier_code_key" ON "public"."Supplier"("code");

-- CreateIndex
CREATE INDEX "Supplier_name_idx" ON "public"."Supplier"("name");

-- CreateIndex
CREATE INDEX "Supplier_isActive_idx" ON "public"."Supplier"("isActive");

-- CreateIndex
CREATE INDEX "StockReceipt_supplierId_receivedAt_idx" ON "public"."StockReceipt"("supplierId", "receivedAt");

-- AddForeignKey
ALTER TABLE "public"."Supplier" ADD CONSTRAINT "Supplier_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "public"."User"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "public"."Supplier" ADD CONSTRAINT "Supplier_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "public"."User"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "public"."StockReceipt" ADD CONSTRAINT "StockReceipt_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "public"."Supplier"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
