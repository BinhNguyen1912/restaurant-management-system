-- CreateEnum
CREATE TYPE "public"."DepositKind" AS ENUM ('SECURITY', 'PREPAYMENT');

-- AlterTable
ALTER TABLE "public"."Branch" ADD COLUMN     "logo" VARCHAR(1000),
ADD COLUMN     "phone" VARCHAR(32),
ADD COLUMN     "taxCode" VARCHAR(20);

-- AlterTable

-- AlterTable
ALTER TABLE "public"."ProductSKUSnapshot" ADD COLUMN     "voidReason" VARCHAR(255),
ADD COLUMN     "voidedAt" TIMESTAMP(3),
ADD COLUMN     "voidedById" INTEGER;

-- AlterTable
ALTER TABLE "public"."Reservation" ADD COLUMN     "depositKind" "public"."DepositKind" NOT NULL DEFAULT 'SECURITY';

-- CreateTable
CREATE TABLE "public"."Invoice" (
    "id" SERIAL NOT NULL,
    "branchId" INTEGER NOT NULL,
    "orderId" INTEGER NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "customerName" VARCHAR(255) NOT NULL,
    "customerPhone" VARCHAR(32),
    "subtotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "discountTotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "serviceChargeAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "taxRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "taxTotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "tipAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "grandTotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'VND',
    "branchSnapshot" JSONB NOT NULL,
    "itemsSnapshot" JSONB NOT NULL,
    "note" VARCHAR(255),
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "issuedById" INTEGER,

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."InvoiceSequence" (
    "branchId" INTEGER NOT NULL,
    "year" INTEGER NOT NULL,
    "lastNumber" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "InvoiceSequence_pkey" PRIMARY KEY ("branchId","year")
);

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_orderId_key" ON "public"."Invoice"("orderId");

-- CreateIndex
CREATE INDEX "Invoice_branchId_issuedAt_idx" ON "public"."Invoice"("branchId", "issuedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_branchId_code_key" ON "public"."Invoice"("branchId", "code");

-- CreateIndex
CREATE INDEX "ProductSKUSnapshot_orderId_voidedAt_idx" ON "public"."ProductSKUSnapshot"("orderId", "voidedAt");

-- AddForeignKey
ALTER TABLE "public"."ProductSKUSnapshot" ADD CONSTRAINT "ProductSKUSnapshot_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "public"."User"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "public"."Invoice" ADD CONSTRAINT "Invoice_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "public"."Branch"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "public"."Invoice" ADD CONSTRAINT "Invoice_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "public"."Order"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "public"."Invoice" ADD CONSTRAINT "Invoice_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "public"."User"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "public"."InvoiceSequence" ADD CONSTRAINT "InvoiceSequence_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "public"."Branch"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- RenameIndex
ALTER INDEX "public"."LedgerAccount_isSystem_idx" RENAME TO "LedgerAccount_isSystem_code_idx";

