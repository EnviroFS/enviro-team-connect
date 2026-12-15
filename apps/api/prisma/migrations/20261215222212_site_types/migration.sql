-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SiteType" ADD VALUE 'HOUSE';
ALTER TYPE "SiteType" ADD VALUE 'WAREHOUSE';
ALTER TYPE "SiteType" ADD VALUE 'SHOPPING_CENTRE';
ALTER TYPE "SiteType" ADD VALUE 'HOTEL';
ALTER TYPE "SiteType" ADD VALUE 'MEDICAL';
ALTER TYPE "SiteType" ADD VALUE 'GYM';
ALTER TYPE "SiteType" ADD VALUE 'RETAIL';
ALTER TYPE "SiteType" ADD VALUE 'INDUSTRIAL';
ALTER TYPE "SiteType" ADD VALUE 'COMMUNITY';
ALTER TYPE "SiteType" ADD VALUE 'CUSTOM';

-- AlterTable
ALTER TABLE "Site" ADD COLUMN     "customType" TEXT;

-- CreateIndex
CREATE INDEX "Site_type_idx" ON "Site"("type");
