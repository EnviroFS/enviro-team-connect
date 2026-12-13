-- CreateEnum
CREATE TYPE "PolicyCategory" AS ENUM ('POLICY', 'PROCEDURE', 'SAFETY', 'HANDBOOK', 'OTHER');

-- CreateTable
CREATE TABLE "PolicyDocument" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "category" "PolicyCategory" NOT NULL,
    "description" TEXT,
    "status" "ActiveStatus" NOT NULL DEFAULT 'ACTIVE',
    "audience" JSONB NOT NULL DEFAULT '{}',
    "dueDays" INTEGER NOT NULL DEFAULT 7,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PolicyDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicyVersion" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "changeSummary" TEXT,
    "body" TEXT,
    "fileName" TEXT,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "storageKey" TEXT,
    "sentAt" TIMESTAMP(3),
    "sentById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PolicyVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicySignoff" (
    "id" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "viewedAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "signedName" TEXT,
    "acceptIp" TEXT,
    "acceptUserAgent" TEXT,
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "PolicySignoff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PolicyDocument_status_idx" ON "PolicyDocument"("status");

-- CreateIndex
CREATE UNIQUE INDEX "PolicyVersion_storageKey_key" ON "PolicyVersion"("storageKey");

-- CreateIndex
CREATE INDEX "PolicyVersion_documentId_sentAt_idx" ON "PolicyVersion"("documentId", "sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "PolicyVersion_documentId_number_key" ON "PolicyVersion"("documentId", "number");

-- CreateIndex
CREATE INDEX "PolicySignoff_userId_acceptedAt_idx" ON "PolicySignoff"("userId", "acceptedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PolicySignoff_versionId_userId_key" ON "PolicySignoff"("versionId", "userId");

-- AddForeignKey
ALTER TABLE "PolicyVersion" ADD CONSTRAINT "PolicyVersion_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "PolicyDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicySignoff" ADD CONSTRAINT "PolicySignoff_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "PolicyVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicySignoff" ADD CONSTRAINT "PolicySignoff_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
