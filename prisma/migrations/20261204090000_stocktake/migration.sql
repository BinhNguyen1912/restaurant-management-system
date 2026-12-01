-- CreateEnum
CREATE TYPE "public"."StocktakeStatus" AS ENUM ('OPEN', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "public"."StockVarianceReason" AS ENUM ('LOST', 'DAMAGED', 'BROKEN', 'WRONG_ENTRY');

-- AlterEnum
ALTER TYPE "public"."LedgerRefType" ADD VALUE 'STOCK_ADJUSTMENT';

-- CreateTable
CREATE TABLE "public"."StocktakeSession" (
    "id" SERIAL NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "branchId" INTEGER NOT NULL,
    "status" "public"."StocktakeStatus" NOT NULL DEFAULT 'OPEN',
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "note" VARCHAR(500),
    "ledgerEntryId" INTEGER,
    "createdById" INTEGER,
    "closedById" INTEGER,

    CONSTRAINT "StocktakeSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."StocktakeLine" (
    "id" SERIAL NOT NULL,
    "sessionId" INTEGER NOT NULL,
    "ingredientId" INTEGER NOT NULL,
    "bookQtyAtOpen" DOUBLE PRECISION NOT NULL,
    "countedQty" DOUBLE PRECISION,
    "bookQtyAtClose" DOUBLE PRECISION,
    "variance" DOUBLE PRECISION,
    "reason" "public"."StockVarianceReason",
    "unitCost" DECIMAL(14,2),
    "adjustmentValue" DECIMAL(14,2),
    "note" VARCHAR(500),

    CONSTRAINT "StocktakeLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."StockWaste" (
    "id" SERIAL NOT NULL,
    "branchId" INTEGER NOT NULL,
    "ingredientId" INTEGER NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "reason" "public"."StockVarianceReason" NOT NULL,
    "note" VARCHAR(500),
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unitCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "value" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "stockAfter" DOUBLE PRECISION NOT NULL,
    "ledgerEntryId" INTEGER,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockWaste_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StocktakeSession_code_key" ON "public"."StocktakeSession"("code");

-- CreateIndex
CREATE INDEX "StocktakeSession_branchId_status_idx" ON "public"."StocktakeSession"("branchId", "status");

-- CreateIndex
CREATE INDEX "StocktakeSession_openedAt_idx" ON "public"."StocktakeSession"("openedAt");

-- CreateIndex
CREATE INDEX "StocktakeLine_ingredientId_idx" ON "public"."StocktakeLine"("ingredientId");

-- CreateIndex
CREATE UNIQUE INDEX "StocktakeLine_sessionId_ingredientId_key" ON "public"."StocktakeLine"("sessionId", "ingredientId");

-- CreateIndex
CREATE INDEX "StockWaste_ingredientId_occurredAt_idx" ON "public"."StockWaste"("ingredientId", "occurredAt");

-- CreateIndex
CREATE INDEX "StockWaste_branchId_occurredAt_idx" ON "public"."StockWaste"("branchId", "occurredAt");

-- AddForeignKey
ALTER TABLE "public"."StocktakeSession" ADD CONSTRAINT "StocktakeSession_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "public"."User"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "public"."StocktakeSession" ADD CONSTRAINT "StocktakeSession_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "public"."User"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "public"."StocktakeLine" ADD CONSTRAINT "StocktakeLine_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "public"."StocktakeSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."StocktakeLine" ADD CONSTRAINT "StocktakeLine_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "public"."Ingredient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."StockWaste" ADD CONSTRAINT "StockWaste_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "public"."Ingredient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."StockWaste" ADD CONSTRAINT "StockWaste_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "public"."User"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

