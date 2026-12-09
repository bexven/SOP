-- AlterTable
ALTER TABLE "FollowupContact" ADD COLUMN     "stepId" TEXT,
ADD COLUMN     "stepKey" TEXT;

-- AlterTable
ALTER TABLE "FollowupCustomer" ADD COLUMN     "nextDueOn" DATE,
ADD COLUMN     "nextStepKey" TEXT,
ADD COLUMN     "optedOutAt" TIMESTAMP(3),
ADD COLUMN     "optedOutReason" TEXT;

-- AlterTable
ALTER TABLE "FollowupCycle" ADD COLUMN     "deliveredOn" DATE;

-- AlterTable
ALTER TABLE "FollowupImport" ADD COLUMN     "notDelivered" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'CSV';

-- CreateTable
CREATE TABLE "FollowupStepConfig" (
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "offsetDays" INTEGER NOT NULL,
    "order" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "templateId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FollowupStepConfig_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "FollowupStep" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "dueOn" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "doneAt" TIMESTAMP(3),
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FollowupStep_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FollowupStep_status_dueOn_idx" ON "FollowupStep"("status", "dueOn");

-- CreateIndex
CREATE INDEX "FollowupStep_customerId_status_idx" ON "FollowupStep"("customerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "FollowupStep_cycleId_key_key" ON "FollowupStep"("cycleId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "FollowupContact_stepId_key" ON "FollowupContact"("stepId");

-- CreateIndex
CREATE INDEX "FollowupCustomer_nextDueOn_idx" ON "FollowupCustomer"("nextDueOn");

-- AddForeignKey
ALTER TABLE "FollowupContact" ADD CONSTRAINT "FollowupContact_stepId_fkey" FOREIGN KEY ("stepId") REFERENCES "FollowupStep"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowupStepConfig" ADD CONSTRAINT "FollowupStepConfig_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "MessageTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowupStep" ADD CONSTRAINT "FollowupStep_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "FollowupCustomer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowupStep" ADD CONSTRAINT "FollowupStep_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "FollowupCycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Delivery day each existing follow-up counts from: its newest order line.
UPDATE "FollowupCycle" y SET "deliveredOn" = o.latest
FROM (SELECT "cycleId", MAX("deliveredOn") AS latest FROM "FollowupOrder" WHERE "cycleId" IS NOT NULL GROUP BY "cycleId") o
WHERE o."cycleId" = y."id" AND y."deliveredOn" IS NULL;

-- Starter messages for the later steps (Admins edit them on Message templates). The thank-you step uses the
-- existing default template.
INSERT INTO "MessageTemplate" ("id", "name", "body", "active", "isDefault", "createdAt", "updatedAt") VALUES
('tpl-step-day1', 'Day 1 check-in', E'Hello {firstname},\n\nJust checking in — is everything okay with your {productnames}? If you need any help using it, reply here and we''ll help right away.', true, false, NOW(), NOW()),
('tpl-step-day5', 'Day 5 feedback', E'Hello {firstname},\n\nIt''s been a few days with your {productnames}. How are you liking it? We''d love to hear your feedback.', true, false, NOW(), NOW()),
('tpl-step-month1', 'Month 1 follow-up', E'Hello {firstname},\n\nIt''s been a month since your {productnames} arrived. Hope it''s serving you well! Let us know if there''s anything you need.', true, false, NOW(), NOW()),
('tpl-step-month6', 'Month 6 follow-up', E'Hello {firstname},\n\nIt''s been a while since your {productnames} order — thank you for being our customer. If you need anything else, we''re here for you.', true, false, NOW(), NOW())
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "FollowupStepConfig" ("key", "label", "offsetDays", "order", "active", "templateId", "updatedAt") VALUES
('THANKS', 'Thank you', 0, 1, true, (SELECT "id" FROM "MessageTemplate" WHERE "isDefault" = true LIMIT 1), NOW()),
('DAY1', 'Day 1', 1, 2, true, 'tpl-step-day1', NOW()),
('DAY5', 'Day 5', 5, 3, true, 'tpl-step-day5', NOW()),
('MONTH1', 'Month 1', 30, 4, true, 'tpl-step-month1', NOW()),
('MONTH6', 'Month 6', 180, 5, true, 'tpl-step-month6', NOW())
ON CONFLICT ("key") DO NOTHING;
