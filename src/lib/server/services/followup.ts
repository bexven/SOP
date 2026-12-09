import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { opensFollowUp, splitDuplicates, validateRow, type DateOrder, type ImportLine, type RawImportRow } from "@/lib/domain/followup";
import type { Tx } from "../db";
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
};

type LockedCustomer = { id: string; phone: string; lastContactAt: Date | null; pendingSince: Date | null; fullName: string | null; email: string | null };

/**
 * Imports one batch of CSV rows in the caller's transaction:
 * validate → skip orders already imported (unique dedupe key) → create missing customers (unique phone) → lock the
 * batch's customers (so an employee recording a contact at the same moment is serialised with us) → attach purchases
 * that open a follow-up to the customer's one open follow-up (creating it) → insert order lines → refresh totals.
 */
export async function importRows(tx: Tx, importId: string, rows: (RawImportRow & { cells: string[] })[], dateOrder: DateOrder, now: Date): Promise<ChunkResult> {
  const failed: FailedRow[] = [];
  let invalidPhones = 0;
  const lines: ImportLine[] = [];
  for (const r of rows) {
    const res = validateRow(r, dateOrder);
    if (res.ok) lines.push(res.line);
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
  };

  if (fresh.length) {
    // Newest line per customer gives the name / email for a new profile.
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

    // Lock in a stable order (no deadlocks between two imports) and read the contact state after any running contact commits.
    const locked = await tx.$queryRaw<LockedCustomer[]>`
      SELECT "id", "phone", "lastContactAt", "pendingSince", "fullName", "email"
      FROM "FollowupCustomer" WHERE "phone" IN (${Prisma.join(phones)}) ORDER BY "phone" FOR UPDATE`;
    const customers = new Map(locked.map((c) => [c.phone, c]));

    const openCycles = await tx.followupCycle.findMany({
      where: { customerId: { in: locked.map((c) => c.id) }, closedAt: null },
      orderBy: { openedAt: "asc" },
      select: { id: true, customerId: true },
    });
    const openByCustomer = new Map<string, string>();
    for (const c of openCycles) if (!openByCustomer.has(c.customerId)) openByCustomer.set(c.customerId, c.id);

    const orderRows: Prisma.FollowupOrderCreateManyInput[] = [];
    for (const phone of phones) {
      const c = customers.get(phone);
      if (!c) throw new ActionError("A customer could not be saved. Please try the import again.");
      const group = byPhone.get(phone)!;
      if (before.has(phone)) result.updatedCustomers++;
      // All of this customer's new purchases that open a follow-up go into ONE follow-up.
      const opening = group.filter((l) => opensFollowUp(l.deliveredOn, c.lastContactAt));
      let cycleId: string | null = null;
      if (opening.length) {
        cycleId = openByCustomer.get(c.id) ?? null;
        if (!cycleId) cycleId = (await tx.followupCycle.create({ data: { customerId: c.id, openedAt: now }, select: { id: true } })).id;
        result.newFollowups++;
      }
      const newest = group[0]!;
      await tx.followupCustomer.update({
        where: { id: c.id },
        data: {
          ...(opening.length ? { pendingSince: c.pendingSince ?? now, version: { increment: 1 } } : {}),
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
          deliveredOn: new Date(`${l.deliveredOn}T00:00:00Z`),
          status: l.status,
          importId,
          cycleId: opening.includes(l) ? cycleId : null,
        });
      }
    }

    // Unique dedupe keys: a parallel import of the same file can't insert the same order twice.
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
    // A follow-up opened by a line that lost the race to a parallel import has no orders: close it quietly.
    await tx.$executeRaw`
      UPDATE "FollowupCycle" y SET "closedAt" = NOW()
      WHERE y."customerId" IN (${Prisma.join(ids)}) AND y."closedAt" IS NULL
        AND NOT EXISTS (SELECT 1 FROM "FollowupOrder" o WHERE o."cycleId" = y."id")`;
    await tx.$executeRaw`
      UPDATE "FollowupCustomer" c SET "pendingSince" = NULL
      WHERE c."id" IN (${Prisma.join(ids)}) AND c."pendingSince" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "FollowupCycle" y WHERE y."customerId" = c."id" AND y."closedAt" IS NULL)`;
  }

  // Counters + failed rows on the import log.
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
      failedRows: keptFailed as unknown as Prisma.InputJsonValue,
    },
  });
  return result;
}

/**
 * Records an employee-confirmed contact. The customer's `version` must match what the employee saw, so two people
 * confirming at the same moment record it once (the second gets a clear message). Closes the open follow-up and keeps
 * which purchases the message covered. History is never changed or deleted.
 */
export async function recordContact(
  tx: Tx,
  employee: { id: string; name: string },
  input: { customerId: string; version: number; templateId?: string | null; message?: string | null; note?: string | null },
  now: Date,
): Promise<{ contactId: string; firstName: string }> {
  const claimed = await tx.followupCustomer.updateMany({
    where: { id: input.customerId, version: input.version },
    data: { version: { increment: 1 }, lastContactAt: now, lastContactById: employee.id, pendingSince: null },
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
        ? `${current.lastContactBy?.name ?? "Someone"} just recorded a contact with ${current.firstName}. Nothing was saved — check before messaging again.`
        : `${current.firstName}'s details changed (new purchases may have arrived). Nothing was saved — reload and check before confirming.`,
    );
  }

  const customer = await tx.followupCustomer.findUniqueOrThrow({ where: { id: input.customerId }, select: { firstName: true, latestPurchaseOn: true } });
  const open = await tx.followupCycle.findMany({ where: { customerId: input.customerId, closedAt: null }, select: { id: true } });
  let lines = open.length
    ? await tx.followupOrder.findMany({ where: { cycleId: { in: open.map((c) => c.id) } }, orderBy: [{ deliveredOn: "desc" }, { createdAt: "asc" }], select: { id: true, productName: true } })
    : [];
  // Nothing pending (a repeat message to a recent / expired customer): it is about their latest delivery.
  if (!lines.length && customer.latestPurchaseOn) {
    lines = await tx.followupOrder.findMany({ where: { customerId: input.customerId, deliveredOn: customer.latestPurchaseOn }, select: { id: true, productName: true } });
  }
  if (open.length) await tx.followupCycle.updateMany({ where: { id: { in: open.map((c) => c.id) } }, data: { closedAt: now } });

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
      cycleId: open[0]?.id ?? null,
      orderIds: lines.map((l) => l.id),
      products: [...new Set(lines.map((l) => l.productName))],
    },
    select: { id: true },
  });
  return { contactId: contact.id, firstName: customer.firstName };
}
