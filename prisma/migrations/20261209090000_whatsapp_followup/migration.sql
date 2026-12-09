-- CreateTable
CREATE TABLE "FollowupCustomer" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "phoneRaw" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "fullName" TEXT,
    "email" TEXT,
    "firstPurchaseOn" DATE,
    "latestPurchaseOn" DATE,
    "orderCount" INTEGER NOT NULL DEFAULT 0,
    "productCount" INTEGER NOT NULL DEFAULT 0,
    "pendingSince" TIMESTAMP(3),
    "lastContactAt" TIMESTAMP(3),
    "lastContactById" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FollowupCustomer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FollowupOrder" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "orderRef" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "variation" TEXT,
    "deliveredOn" DATE NOT NULL,
    "status" TEXT,
    "importId" TEXT,
    "cycleId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FollowupOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FollowupCycle" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "FollowupCycle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FollowupContact" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "templateId" TEXT,
    "templateName" TEXT,
    "message" TEXT,
    "contactedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cycleId" TEXT,
    "orderIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "products" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "note" TEXT,

    CONSTRAINT "FollowupContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MessageTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FollowupImport" (
    "id" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "headers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "totalRows" INTEGER NOT NULL DEFAULT 0,
    "imported" INTEGER NOT NULL DEFAULT 0,
    "newCustomers" INTEGER NOT NULL DEFAULT 0,
    "updatedCustomers" INTEGER NOT NULL DEFAULT 0,
    "duplicates" INTEGER NOT NULL DEFAULT 0,
    "invalidPhones" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "newFollowups" INTEGER NOT NULL DEFAULT 0,
    "failedRows" JSONB NOT NULL DEFAULT '[]',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "FollowupImport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FollowupCustomer_phone_key" ON "FollowupCustomer"("phone");

-- CreateIndex
CREATE INDEX "FollowupCustomer_latestPurchaseOn_idx" ON "FollowupCustomer"("latestPurchaseOn");

-- CreateIndex
CREATE INDEX "FollowupCustomer_pendingSince_idx" ON "FollowupCustomer"("pendingSince");

-- CreateIndex
CREATE INDEX "FollowupCustomer_lastContactAt_idx" ON "FollowupCustomer"("lastContactAt");

-- CreateIndex
CREATE INDEX "FollowupCustomer_orderCount_idx" ON "FollowupCustomer"("orderCount");

-- CreateIndex
CREATE UNIQUE INDEX "FollowupOrder_dedupeKey_key" ON "FollowupOrder"("dedupeKey");

-- CreateIndex
CREATE INDEX "FollowupOrder_customerId_deliveredOn_idx" ON "FollowupOrder"("customerId", "deliveredOn");

-- CreateIndex
CREATE INDEX "FollowupOrder_orderRef_idx" ON "FollowupOrder"("orderRef");

-- CreateIndex
CREATE INDEX "FollowupOrder_cycleId_idx" ON "FollowupOrder"("cycleId");

-- CreateIndex
CREATE INDEX "FollowupCycle_customerId_closedAt_idx" ON "FollowupCycle"("customerId", "closedAt");

-- CreateIndex
CREATE INDEX "FollowupContact_customerId_contactedAt_idx" ON "FollowupContact"("customerId", "contactedAt");

-- CreateIndex
CREATE INDEX "FollowupContact_employeeId_contactedAt_idx" ON "FollowupContact"("employeeId", "contactedAt");

-- CreateIndex
CREATE INDEX "FollowupContact_contactedAt_idx" ON "FollowupContact"("contactedAt");

-- CreateIndex
CREATE INDEX "FollowupImport_startedAt_idx" ON "FollowupImport"("startedAt");

-- AddForeignKey
ALTER TABLE "FollowupCustomer" ADD CONSTRAINT "FollowupCustomer_lastContactById_fkey" FOREIGN KEY ("lastContactById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowupOrder" ADD CONSTRAINT "FollowupOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "FollowupCustomer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowupOrder" ADD CONSTRAINT "FollowupOrder_importId_fkey" FOREIGN KEY ("importId") REFERENCES "FollowupImport"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowupOrder" ADD CONSTRAINT "FollowupOrder_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "FollowupCycle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowupCycle" ADD CONSTRAINT "FollowupCycle_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "FollowupCustomer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowupContact" ADD CONSTRAINT "FollowupContact_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "FollowupCustomer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowupContact" ADD CONSTRAINT "FollowupContact_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowupContact" ADD CONSTRAINT "FollowupContact_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "MessageTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowupContact" ADD CONSTRAINT "FollowupContact_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "FollowupCycle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageTemplate" ADD CONSTRAINT "MessageTemplate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowupImport" ADD CONSTRAINT "FollowupImport_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Customer Support uses WhatsApp follow-up by default: see/message customers and import delivered-order CSVs.
UPDATE "PermissionRole" r
SET "permissions" = ARRAY(
  SELECT DISTINCT p FROM unnest(r."permissions" || ARRAY['followup.view', 'followup.import']::TEXT[]) AS p
), "updatedAt" = NOW()
WHERE r."name" = 'Customer Support';

UPDATE "User" u
SET "permissions" = ARRAY(SELECT DISTINCT p FROM unnest(r."permissions" || COALESCE(u."extraPermissions", ARRAY[]::TEXT[])) AS p)
FROM "PermissionRole" r
WHERE r."id" = u."permissionRoleId" AND r."name" = 'Customer Support';

-- The owner's post-delivery template, as the starting default (editable / deletable on Message templates).
INSERT INTO "MessageTemplate" ("id", "name", "body", "active", "isDefault", "createdAt", "updatedAt")
SELECT 'tpl-post-delivery', 'Post-delivery follow-up',
E'Hello {firstname},\n\nHope you received your product "{productnames}" and liked it!\n\nThank you so much for purchasing from us. We hope you are enjoying your purchase.\n\nIf you have any questions or need assistance, feel free to let us know.\n\nHave a wonderful day!',
true, true, NOW(), NOW()
WHERE NOT EXISTS (SELECT 1 FROM "MessageTemplate");
