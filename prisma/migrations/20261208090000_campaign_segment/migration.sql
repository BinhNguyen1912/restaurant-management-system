-- CreateEnum
CREATE TYPE "public"."CampaignSegment" AS ENUM ('NEW', 'RETURNING', 'HIGH_SPENDER', 'DORMANT');

-- CreateEnum
CREATE TYPE "public"."CampaignChannel" AS ENUM ('SMS', 'ZALO', 'OTHER');

-- AlterEnum
ALTER TYPE "public"."AuditAction" ADD VALUE 'CAMPAIGN_SENT';

-- CreateTable
CREATE TABLE "public"."Campaign" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "message" TEXT NOT NULL,
    "segment" "public"."CampaignSegment" NOT NULL,
    "segmentDays" INTEGER,
    "segmentAmount" DECIMAL(14,2),
    "channel" "public"."CampaignChannel" NOT NULL,
    "previewCount" INTEGER NOT NULL,
    "recipientCount" INTEGER NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."CampaignRecipient" (
    "id" SERIAL NOT NULL,
    "campaignId" INTEGER NOT NULL,
    "customerId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CampaignRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Campaign_sentAt_idx" ON "public"."Campaign"("sentAt");

-- CreateIndex
CREATE INDEX "CampaignRecipient_customerId_idx" ON "public"."CampaignRecipient"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignRecipient_campaignId_customerId_key" ON "public"."CampaignRecipient"("campaignId", "customerId");

-- AddForeignKey
ALTER TABLE "public"."CampaignRecipient" ADD CONSTRAINT "CampaignRecipient_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "public"."Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CampaignRecipient" ADD CONSTRAINT "CampaignRecipient_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "public"."Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
