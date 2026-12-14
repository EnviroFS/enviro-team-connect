-- CreateEnum
CREATE TYPE "PortalItemKind" AS ENUM ('REPORT', 'DOCUMENT');

-- CreateEnum
CREATE TYPE "EmailStatus" AS ENUM ('SENT', 'FAILED', 'NOT_SET_UP');

-- AlterEnum
ALTER TYPE "FormKind" ADD VALUE 'MAJOR_CLEAN';

-- CreateTable
CREATE TABLE "PortalItem" (
    "id" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "siteId" UUID,
    "kind" "PortalItemKind" NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT,
    "submissionId" UUID,
    "fileId" UUID NOT NULL,
    "publishedById" UUID,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clientViewedAt" TIMESTAMP(3),
    "withdrawnAt" TIMESTAMP(3),
    "withdrawnById" UUID,

    CONSTRAINT "PortalItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalMessage" (
    "id" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "fromClient" BOOLEAN NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PortalMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalFile" (
    "id" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "uploadedById" UUID,
    "messageId" UUID,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PortalFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalRead" (
    "groupId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "lastReadAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PortalRead_pkey" PRIMARY KEY ("groupId","userId")
);

-- CreateTable
CREATE TABLE "EmailLog" (
    "id" UUID NOT NULL,
    "toEmail" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "status" "EmailStatus" NOT NULL,
    "error" TEXT,
    "portalItemId" UUID,
    "sentById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PortalItem_fileId_key" ON "PortalItem"("fileId");

-- CreateIndex
CREATE INDEX "PortalItem_groupId_publishedAt_idx" ON "PortalItem"("groupId", "publishedAt");

-- CreateIndex
CREATE INDEX "PortalItem_submissionId_idx" ON "PortalItem"("submissionId");

-- CreateIndex
CREATE INDEX "PortalMessage_groupId_createdAt_idx" ON "PortalMessage"("groupId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PortalFile_storageKey_key" ON "PortalFile"("storageKey");

-- CreateIndex
CREATE INDEX "PortalFile_groupId_idx" ON "PortalFile"("groupId");

-- CreateIndex
CREATE INDEX "PortalFile_messageId_idx" ON "PortalFile"("messageId");

-- CreateIndex
CREATE INDEX "EmailLog_portalItemId_idx" ON "EmailLog"("portalItemId");

-- CreateIndex
CREATE INDEX "EmailLog_createdAt_idx" ON "EmailLog"("createdAt");

-- AddForeignKey
ALTER TABLE "PortalItem" ADD CONSTRAINT "PortalItem_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ContractGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalItem" ADD CONSTRAINT "PortalItem_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalItem" ADD CONSTRAINT "PortalItem_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "FormSubmission"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalItem" ADD CONSTRAINT "PortalItem_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "PortalFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalItem" ADD CONSTRAINT "PortalItem_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalMessage" ADD CONSTRAINT "PortalMessage_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ContractGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalMessage" ADD CONSTRAINT "PortalMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalFile" ADD CONSTRAINT "PortalFile_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ContractGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalFile" ADD CONSTRAINT "PortalFile_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalFile" ADD CONSTRAINT "PortalFile_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "PortalMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalRead" ADD CONSTRAINT "PortalRead_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ContractGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalRead" ADD CONSTRAINT "PortalRead_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailLog" ADD CONSTRAINT "EmailLog_portalItemId_fkey" FOREIGN KEY ("portalItemId") REFERENCES "PortalItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailLog" ADD CONSTRAINT "EmailLog_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
