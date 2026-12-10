-- AlterTable
ALTER TABLE "FollowupOrder" ADD COLUMN     "brand" TEXT;

-- CreateTable
CREATE TABLE "ReplibeeConfig" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "apiKey" TEXT,
    "brands" JSONB NOT NULL DEFAULT '[]',
    "webhookSecrets" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lastSyncAt" TIMESTAMP(3),
    "lastSyncResult" JSONB,
    "syncStartedAt" TIMESTAMP(3),
    "connectedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReplibeeConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReplibeeEvent" (
    "id" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "brand" TEXT,
    "orderNumber" TEXT,
    "result" TEXT NOT NULL,
    "detail" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReplibeeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReplibeeEvent_receivedAt_idx" ON "ReplibeeEvent"("receivedAt");

