-- AlterTable
ALTER TABLE "TimeEntry" ADD COLUMN     "breakMinutesOverride" INTEGER,
ADD COLUMN     "editedAt" TIMESTAMP(3),
ADD COLUMN     "editedById" UUID;
