import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { dhakaDate, splitDuplicates, validateRow, type DateOrder, type ImportLine, type RawImportRow } from "@/lib/domain/followup";
import { MISSED_REASON, planSteps, startsNewSequence, type StepConfig } from "@/lib/domain/followup-sequence";
import { db, type Tx } from "../db";
import { ActionError } from "../action";

/** Rows that weren't imported, kept on the import for the "Download failed rows" file (capped). */
export type FailedRow = { row: number; reason: string; cells: string[] };
const MAX_FAILED_KEPT = 5000;

export type ChunkResult = {
  rows: number;
  imported: number;
  newCustomers: number;
  updatedCustomers: number;
  duplicates: number;
  invalidPhones: number;
  failed: number;
  newFollowups: number;
  notDelivered: number;
};

const asDay = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const ymdOf = (d: Date) => d.toISOString().slice(0, 10);

export async function stepConfigs(tx: Tx | typeof db): Promise<StepConfig[]> {
  return tx.followupStepConfig.findMany({ orderBy: { order: "asc" }, select: { key: true, label: true, offsetDays: true, order: true, active: true } });
}

/** Creates the steps of a new sequence (planned from its delivery day; steps already passed are skipped). */
async function createSteps(tx: Tx, customerId: string, cycleId: string, deliveredOn: string, configs: StepConfig[], today: string) {
  const planned = planSteps(deliveredOn, configs, today);
  if (!planned.length) return;
  await tx.followupStep.createMany({
    skipDuplicates: true,
    data: planned.map((p) => ({
      customerId,
      cycleId,
      key: p.key,
      dueOn: asDay(p.dueOn),
      status: p.status,
      reason: p.reason,
      doneAt: p.status === "SKIPPED" ? new Date() : null,
    })),
  });
}

/**
 * Keeps each customer's "what's next" up to date: next open step (day + key), and closes sequences with nothing left.
 */
export async function refreshCustomers(tx: Tx, customerIds: string[]) {
  if (!customerIds.length) return;
  const ids = Prisma.join(customerIds);
  await tx.$executeRaw`
    UPDATE "FollowupCycle" y SET "closedAt" = NOW()
    WHERE y."customerId" IN (${ids}) AND y."closedAt" IS NULL
      AND EXISTS (SELECT 1 FROM "FollowupStep" s WHERE s."cycleId" = y."id")
      AND NOT EXISTS (SELECT 1 FROM "FollowupStep" s WHERE s."cycleId" = y."id" AND s."status" = 'OPEN')`;
  await tx.$executeRaw`
    UPDATE "FollowupCustomer" c SET
      "nextDueOn" = n.due, "nextStepKey" = n.key,
      "pendingSince" = CASE WHEN n.due IS NULL THEN NULL ELSE COALESCE(c."pendingSince", NOW()) END
    FROM (
      SELECT c2."id", s.due, s.key FROM "FollowupCustomer" c2
      LEFT JOIN LATERAL (
        SELECT "dueOn" AS due, "key" AS key FROM "FollowupStep"
        WHERE "customerId" = c2."id" AND "status" = 'OPEN' ORDER BY "dueOn" ASC LIMIT 1
      ) s ON true
      WHERE c2."id" IN (${ids})
    ) n
    WHERE c."id" = n."id"`;
}

/**
 * Daily housekeeping (cheap, safe to run often): gives sequences to follow-ups created before sequences existed, skips
 * steps that were missed because the next one is already due, and refreshes what's next for those customers.
 */
export async function refreshFollowups(now = new Date()) {
  const today = dhakaDate(now);
  await db.$transaction(
    async (tx) => {
      const configs = await stepConfigs(tx);
      // 1. Follow-ups from before the sequence existed: only each customer's newest one gets steps.
      const bare = await tx.followupCycle.findMany({
        where: { steps: { none: {} }, deliveredOn: { not: null }, customer: { optedOutAt: null } },
        orderBy: [{ deliveredOn: "desc" }, { openedAt: "desc" }],
        take: 2000,
        select: { id: true, customerId: true, deliveredOn: true, closedAt: true, contacts: { orderBy: { contactedAt: "desc" }, take: 1, select: { id: true, contactedAt: true } } },
      });
      const seen = new Set<string>();
      const touched = new Set<string>();
      for (const y of bare) {
        if (seen.has(y.customerId)) continue;
        seen.add(y.customerId);
        const newer = await tx.followupCycle.count({ where: { customerId: y.customerId, deliveredOn: { gt: y.deliveredOn! } } });
        if (newer) continue;
        await createSteps(tx, y.customerId, y.id, ymdOf(y.deliveredOn!), configs, today);
        const contact = y.contacts[0];
        // Already messaged (the old single follow-up) = the thank-you was sent.
        if (contact) {
          const thanks = await tx.followupStep.findUnique({ where: { cycleId_key: { cycleId: y.id, key: "THANKS" } }, select: { id: true } });
          if (thanks) {
            await tx.followupStep.update({ where: { id: thanks.id }, data: { status: "DONE", doneAt: contact.contactedAt, reason: null } });
            await tx.followupContact.update({ where: { id: contact.id }, data: { stepId: thanks.id, stepKey: "THANKS" } });
          }
        }
        if (y.closedAt) await tx.followupCycle.update({ where: { id: y.id }, data: { closedAt: null } });
        touched.add(y.customerId);
      }
      // 2. One message at a time: a step is missed once the next one in its sequence is due.
      const missed = await tx.$queryRaw<{ customerId: string }[]>`
        UPDATE "FollowupStep" s SET "status" = 'SKIPPED', "reason" = ${MISSED_REASON}, "doneAt" = NOW()
        WHERE s."status" = 'OPEN' AND EXISTS (
          SELECT 1 FROM "FollowupStep" n
          WHERE n."cycleId" = s."cycleId" AND n."status" <> 'CANCELLED' AND n."dueOn" > s."dueOn" AND n."dueOn" <= ${asDay(today)}
        )
        RETURNING s."customerId"`;
      for (const m of missed) touched.add(m.customerId);
      await refreshCustomers(tx, [...touched]);
    },
    { timeout: 60_000, maxWait: 15_000 },
  );
}

type LockedCustomer = { id: string; phone: string; optedOutAt: Date | null; fullName: string | null; email: string | null };

/**
 * Imports one batch of rows in the caller's transaction:
 * validate (delivered only) → skip orders already imported (unique dedupe key) → create missing customers (unique
 * phone) → lock the batch's customers (an employee recording a contact at the same moment is serialised with us) →
 * newer purchases start ONE new sequence per customer (cancelling the old one's remaining steps) → insert the order
 * lines → refresh totals and what's next.
 */
export async function importRows(tx: Tx, importId: string, rows: (RawImportRow & { cells: string[] })[], dateOrder: DateOrder, now: Date): Promise<ChunkResult> {
  const today = dhakaDate(now);
  const failed: FailedRow[] = [];
  let invalidPhones = 0;
  let notDelivered = 0;
  const lines: ImportLine[] = [];
  for (const r of rows) {
    const res = validateRow(r, dateOrder);
    if (res.ok) lines.push(res.line);
    else if (res.notDelivered) notDelivered++;
    else {
      if (res.invalidPhone) invalidPhones++;
      failed.push({ row: r.row, reason: res.reason, cells: r.cells });
    }
  }

  const keys = [...new Set(lines.map((l) => l.dedupeKey))];
  const already = keys.length ? await tx.followupOrder.findMany({ where: { dedupeKey: { in: keys } }, select: { dedupeKey: true } }) : [];
  const { fresh, duplicates } = splitDuplicates(lines, new Set(already.map((o) => o.dedupeKey)));

  const result: ChunkResult = {
    rows: rows.length,
    imported: 0,
    newCustomers: 0,
    updatedCustomers: 0,
    duplicates: duplicates.length,
    invalidPhones,
    failed: failed.length,
    newFollowups: 0,
    notDelivered,
  };

  if (fresh.length) {
    const configs = await stepConfigs(tx);
    const byPhone = new Map<string, ImportLine[]>();
    for (const l of fresh) byPhone.set(l.phone, [...(byPhone.get(l.phone) ?? []), l]);
    for (const group of byPhone.values()) group.sort((a, b) => b.deliveredOn.localeCompare(a.deliveredOn));
    const phones = [...byPhone.keys()].sort();

    const before = new Set((await tx.followupCustomer.findMany({ where: { phone: { in: phones } }, select: { phone: true } })).map((c) => c.phone));
    const toCreate = phones.filter((p) => !before.has(p));
    if (toCreate.length) {
      const created = await tx.followupCustomer.createMany({
        skipDuplicates: true,
        data: toCreate.map((p) => {
          const l = byPhone.get(p)![0]!;
          return { phone: p, phoneRaw: l.phoneRaw, firstName: l.firstName, fullName: l.fullName, email: l.email };
        }),
      });
      result.newCustomers = created.count;
    }

    // Stable lock order (no deadlocks between two imports).
    const locked = await tx.$queryRaw<LockedCustomer[]>`
      SELECT "id", "phone", "optedOutAt", "fullName", "email"
      FROM "FollowupCustomer" WHERE "phone" IN (${Prisma.join(phones)}) ORDER BY "phone" FOR UPDATE`;
    const customers = new Map(locked.map((c) => [c.phone, c]));

    // Each customer's newest sequence.
    const cycles = await tx.followupCycle.findMany({
      where: { customerId: { in: locked.map((c) => c.id) } },
      orderBy: [{ deliveredOn: { sort: "desc", nulls: "last" } }, { openedAt: "desc" }],
      select: { id: true, customerId: true, deliveredOn: true, closedAt: true, steps: { where: { key: "THANKS" }, select: { status: true } } },
    });
    const latest = new Map<string, (typeof cycles)[number]>();
    for (const y of cycles) if (!latest.has(y.customerId)) latest.set(y.customerId, y);

    const orderRows: Prisma.FollowupOrderCreateManyInput[] = [];
    for (const phone of phones) {
      const c = customers.get(phone);
      if (!c) throw new ActionError("A customer could not be saved. Please try the import again.");
      const group = byPhone.get(phone)!;
      if (before.has(phone)) result.updatedCustomers++;
      const last = latest.get(c.id) ?? null;
      const lastDay = last?.deliveredOn ? ymdOf(last.deliveredOn) : null;
      const newer = c.optedOutAt ? [] : group.filter((l) => startsNewSequence(l.deliveredOn, lastDay));
      const sameDay = last && !last.closedAt && !c.optedOutAt ? group.filter((l) => l.deliveredOn === lastDay) : [];

      let cycleId: string | null = null;
      if (newer.length) {
        if (last && !last.closedAt) {
          // A newer purchase replaces the old sequence; if its thank-you wasn't sent, its products move to the new one.
          await tx.followupStep.updateMany({ where: { cycleId: last.id, status: "OPEN" }, data: { status: "CANCELLED", reason: "A newer purchase started a new follow-up", doneAt: now } });
          await tx.followupCycle.update({ where: { id: last.id }, data: { closedAt: now } });
        }
        const deliveredOn = newer[0]!.deliveredOn;
        cycleId = (await tx.followupCycle.create({ data: { customerId: c.id, openedAt: now, deliveredOn: asDay(deliveredOn) }, select: { id: true } })).id;
        if (last && !last.closedAt && last.steps[0]?.status !== "DONE") {
          await tx.followupOrder.updateMany({ where: { cycleId: last.id }, data: { cycleId } });
        }
        await createSteps(tx, c.id, cycleId, deliveredOn, configs, today);
        result.newFollowups++;
      }
      const newest = group[0]!;
      await tx.followupCustomer.update({
        where: { id: c.id },
        data: {
          ...(newer.length || sameDay.length ? { version: { increment: 1 } } : {}),
          ...(!c.fullName && newest.fullName ? { fullName: newest.fullName } : {}),
          ...(!c.email && newest.email ? { email: newest.email } : {}),
        },
      });
      for (const l of group) {
        orderRows.push({
          customerId: c.id,
          orderRef: l.orderRef,
          dedupeKey: l.dedupeKey,
          productName: l.productName,
          variation: l.variation,
          brand: l.brand,
          deliveredOn: asDay(l.deliveredOn),
          status: l.status,
          importId,
          cycleId: newer.includes(l) ? cycleId : sameDay.includes(l) ? last!.id : null,
        });
      }
      if (sameDay.length && !newer.length) result.newFollowups++;
    }

    const inserted = await tx.followupOrder.createMany({ data: orderRows, skipDuplicates: true });
    result.imported = inserted.count;
    result.duplicates += orderRows.length - inserted.count;

    const ids = locked.map((c) => c.id);
    await tx.$executeRaw`
      UPDATE "FollowupCustomer" c SET
        "firstPurchaseOn" = a.first, "latestPurchaseOn" = a.latest, "productCount" = a.lines, "orderCount" = a.orders, "updatedAt" = NOW()
      FROM (
        SELECT "customerId", MIN("deliveredOn") AS first, MAX("deliveredOn") AS latest, COUNT(*)::int AS lines,
          COUNT(DISTINCT COALESCE('ref:' || lower("orderRef"), 'line:' || "id"))::int AS orders
        FROM "FollowupOrder" WHERE "customerId" IN (${Prisma.join(ids)}) GROUP BY "customerId"
      ) a
      WHERE c."id" = a."customerId"`;
    // A sequence opened by lines that lost the race to a parallel import has no orders: cancel it quietly.
    await tx.$executeRaw`
      UPDATE "FollowupStep" s SET "status" = 'CANCELLED', "reason" = 'Duplicate import', "doneAt" = NOW()
      WHERE s."customerId" IN (${Prisma.join(ids)}) AND s."status" = 'OPEN'
        AND NOT EXISTS (SELECT 1 FROM "FollowupOrder" o WHERE o."cycleId" = s."cycleId")`;
    await refreshCustomers(tx, ids);
  }

  const log = await tx.followupImport.findUnique({ where: { id: importId }, select: { failedRows: true } });
  const keptFailed = [...((log?.failedRows as FailedRow[] | null) ?? []), ...failed].slice(0, MAX_FAILED_KEPT);
  await tx.followupImport.update({
    where: { id: importId },
    data: {
      imported: { increment: result.imported },
      newCustomers: { increment: result.newCustomers },
      updatedCustomers: { increment: result.updatedCustomers },
      duplicates: { increment: result.duplicates },
      invalidPhones: { increment: result.invalidPhones },
      failed: { increment: result.failed },
      newFollowups: { increment: result.newFollowups },
      notDelivered: { increment: result.notDelivered },
      failedRows: keptFailed as unknown as Prisma.InputJsonValue,
    },
  });
  return result;
}

/**
 * Records an employee-confirmed message. `stepId` = the sequence step it was (else the customer's step that is due
 * now, else an extra message outside the sequence). The customer's `version` must match what the employee saw, so two
 * people confirming at once record it once. History is never changed or deleted.
 */
export async function recordContact(
  tx: Tx,
  employee: { id: string; name: string },
  input: { customerId: string; version: number; stepId?: string | null; templateId?: string | null; message?: string | null; note?: string | null },
  now: Date,
): Promise<{ contactId: string; firstName: string; stepKey: string | null }> {
  const claimed = await tx.followupCustomer.updateMany({
    where: { id: input.customerId, version: input.version },
    data: { version: { increment: 1 }, lastContactAt: now, lastContactById: employee.id },
  });
  if (claimed.count === 0) {
    const current = await tx.followupCustomer.findUnique({
      where: { id: input.customerId },
      select: { firstName: true, lastContactAt: true, lastContactBy: { select: { name: true } } },
    });
    if (!current) throw new ActionError("This customer no longer exists.");
    const recent = current.lastContactAt && now.getTime() - current.lastContactAt.getTime() < 10 * 60 * 1000;
    throw new ActionError(
      recent
        ? `${current.lastContactBy?.name ?? "Someone"} just recorded a message to ${current.firstName}. Nothing was saved — check before messaging again.`
        : `${current.firstName}'s details changed (a new purchase may have arrived). Nothing was saved — reload and check before confirming.`,
    );
  }

  const customer = await tx.followupCustomer.findUniqueOrThrow({ where: { id: input.customerId }, select: { firstName: true, latestPurchaseOn: true } });
  const today = dhakaDate(now);
  const open = await tx.followupStep.findMany({ where: { customerId: input.customerId, status: "OPEN" }, select: { id: true, key: true, cycleId: true, dueOn: true, status: true } });
  let step = input.stepId ? open.find((s) => s.id === input.stepId) ?? null : null;
  if (input.stepId && !step) throw new ActionError("That follow-up step was already done or skipped. Reload to see what's next.");
  if (!step) {
    // Marked from the list: the step that is due now (if any).
    const next = [...open].sort((a, b) => a.dueOn.getTime() - b.dueOn.getTime())[0];
    step = next && ymdOf(next.dueOn) <= today ? next : null;
  }
  if (step) {
    const done = await tx.followupStep.updateMany({ where: { id: step.id, status: "OPEN" }, data: { status: "DONE", doneAt: now, reason: null } });
    if (!done.count) throw new ActionError("That follow-up step was just done by someone else.");
  }

  let lines = step ? await tx.followupOrder.findMany({ where: { cycleId: step.cycleId }, orderBy: [{ deliveredOn: "desc" }, { createdAt: "asc" }], select: { id: true, productName: true } }) : [];
  if (!lines.length && customer.latestPurchaseOn) {
    lines = await tx.followupOrder.findMany({ where: { customerId: input.customerId, deliveredOn: customer.latestPurchaseOn }, select: { id: true, productName: true } });
  }
  const template = input.templateId ? await tx.messageTemplate.findUnique({ where: { id: input.templateId }, select: { id: true, name: true } }) : null;
  const contact = await tx.followupContact.create({
    data: {
      customerId: input.customerId,
      employeeId: employee.id,
      templateId: template?.id ?? null,
      templateName: template?.name ?? null,
      message: input.message?.trim() || null,
      note: input.note?.trim() || null,
      contactedAt: now,
      cycleId: step?.cycleId ?? null,
      stepId: step?.id ?? null,
      stepKey: step?.key ?? null,
      orderIds: lines.map((l) => l.id),
      products: [...new Set(lines.map((l) => l.productName))],
    },
    select: { id: true },
  });
  await refreshCustomers(tx, [input.customerId]);
  return { contactId: contact.id, firstName: customer.firstName, stepKey: step?.key ?? null };
}

/** An employee skips a step (e.g. no answer to the last one). */
export async function skipStep(tx: Tx, stepId: string, reason: string, now: Date) {
  const step = await tx.followupStep.findUnique({ where: { id: stepId }, select: { customerId: true, status: true } });
  if (!step) throw new ActionError("This step no longer exists.");
  const done = await tx.followupStep.updateMany({ where: { id: stepId, status: "OPEN" }, data: { status: "SKIPPED", reason, doneAt: now } });
  if (!done.count) throw new ActionError("This step was already done or skipped.");
  await tx.followupCustomer.update({ where: { id: step.customerId }, data: { version: { increment: 1 } } });
  await refreshCustomers(tx, [step.customerId]);
}

/** Stop follow-ups: cancel what's waiting and start no new sequences until resumed. */
export async function stopFollowups(tx: Tx, customerId: string, reason: string, now: Date) {
  const done = await tx.followupCustomer.updateMany({ where: { id: customerId, optedOutAt: null }, data: { optedOutAt: now, optedOutReason: reason, version: { increment: 1 } } });
  if (!done.count) throw new ActionError("Follow-ups are already stopped for this customer.");
  await tx.followupStep.updateMany({ where: { customerId, status: "OPEN" }, data: { status: "CANCELLED", reason: `Stopped: ${reason}`, doneAt: now } });
  await refreshCustomers(tx, [customerId]);
}

/** Resume: steps of the current sequence that are still ahead come back; the next purchase starts a new sequence. */
export async function resumeFollowups(tx: Tx, customerId: string, now: Date) {
  const done = await tx.followupCustomer.updateMany({ where: { id: customerId, optedOutAt: { not: null } }, data: { optedOutAt: null, optedOutReason: null, version: { increment: 1 } } });
  if (!done.count) throw new ActionError("Follow-ups are already on for this customer.");
  await tx.followupStep.updateMany({
    where: { customerId, status: "CANCELLED", reason: { startsWith: "Stopped:" }, dueOn: { gte: asDay(dhakaDate(now)) } },
    data: { status: "OPEN", reason: null, doneAt: null },
  });
  const latest = await tx.followupCycle.findFirst({ where: { customerId }, orderBy: [{ deliveredOn: { sort: "desc", nulls: "last" } }], select: { id: true } });
  if (latest) await tx.followupCycle.update({ where: { id: latest.id }, data: { closedAt: null } });
  await refreshCustomers(tx, [customerId]);
}
