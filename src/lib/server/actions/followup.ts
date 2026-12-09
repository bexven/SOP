"use server";

import { revalidatePath } from "next/cache";
import {
  finishImportSchema,
  importChunkSchema,
  recordContactSchema,
  recordContactsSchema,
  startImportSchema,
  templateActiveSchema,
  templateIdSchema,
  templateSchema,
} from "@/lib/validation/followup";
import { ActionError, defineAction } from "../action";
import { db } from "../db";
import { importRows, recordContact, type ChunkResult } from "../services/followup";

function revalidate() {
  revalidatePath("/followup", "layout");
}

// ── CSV import ───────────────────────────────────────────────────────────────────────────────────────────

export const startImportAction = defineAction<typeof startImportSchema, { importId: string }>({
  capability: "followup.import",
  schema: startImportSchema,
  run: async ({ fileName, headers, totalRows }, { user }) => {
    const log = await db.followupImport.create({ data: { fileName, headers, totalRows, uploadedById: user.id }, select: { id: true } });
    return { ok: true, data: { importId: log.id } };
  },
});

export const importChunkAction = defineAction<typeof importChunkSchema, ChunkResult>({
  capability: "followup.import",
  schema: importChunkSchema,
  run: async ({ importId, dateOrder, rows }, { user }) => {
    const log = await db.followupImport.findUnique({ where: { id: importId }, select: { uploadedById: true, status: true } });
    if (!log || log.uploadedById !== user.id) throw new ActionError("This import isn't yours or no longer exists.");
    if (log.status !== "RUNNING") throw new ActionError("This import has already finished. Start a new one.");
    const result = await db.$transaction((tx) => importRows(tx, importId, rows, dateOrder, new Date()), { timeout: 60_000, maxWait: 15_000 });
    return { ok: true, data: result };
  },
});

export const finishImportAction = defineAction({
  capability: "followup.import",
  schema: finishImportSchema,
  run: async ({ importId }, { user }) => {
    const done = await db.followupImport.updateMany({
      where: { id: importId, uploadedById: user.id, status: "RUNNING" },
      data: { status: "DONE", finishedAt: new Date() },
    });
    if (!done.count) throw new ActionError("This import has already finished.");
    revalidate();
    return { ok: true, message: "Import finished" };
  },
});

// ── Contacts ─────────────────────────────────────────────────────────────────────────────────────────────

/** "I sent it": records the signed-in employee as the sender (never typed by the client). */
export const recordContactAction = defineAction({
  capability: "followup.view",
  schema: recordContactSchema,
  run: async (input, { user }) => {
    const { firstName } = await db.$transaction((tx) => recordContact(tx, user, input, new Date()));
    revalidate();
    return { ok: true, message: `${firstName} marked as contacted · contact period runs 30 days` };
  },
});

/** Several customers marked from the list (each with the version the employee saw). */
export const recordContactsAction = defineAction<typeof recordContactsSchema, { done: number; skipped: string[] }>({
  capability: "followup.view",
  schema: recordContactsSchema,
  run: async ({ customers }, { user }) => {
    const now = new Date();
    let done = 0;
    const skipped: string[] = [];
    for (const c of customers) {
      try {
        await db.$transaction((tx) =>
          recordContact(tx, user, { customerId: c.customerId, version: c.version, templateId: c.templateId, message: c.message, note: c.message ? null : "Marked as contacted from the list" }, now),
        );
        done++;
      } catch (e) {
        if (e instanceof ActionError) skipped.push(e.message);
        else throw e;
      }
    }
    revalidate();
    if (!done) return { ok: false, error: skipped[0] ?? "Nothing was recorded." };
    return { ok: true, message: `${done} customer${done === 1 ? "" : "s"} marked as contacted${skipped.length ? ` · ${skipped.length} skipped` : ""}`, data: { done, skipped } };
  },
});

// ── Message templates ────────────────────────────────────────────────────────────────────────────────────

export const saveTemplateAction = defineAction({
  capability: "followup.manage",
  schema: templateSchema,
  run: async ({ id, name, body, active }, { user }) => {
    if (id) {
      const t = await db.messageTemplate.findUnique({ where: { id }, select: { isDefault: true } });
      if (!t) throw new ActionError("This template no longer exists.");
      if (t.isDefault && !active) throw new ActionError("Choose another default template before turning this one off.");
      await db.messageTemplate.update({ where: { id }, data: { name, body, active } });
    } else {
      const any = await db.messageTemplate.count();
      await db.messageTemplate.create({ data: { name, body, active, isDefault: any === 0, createdById: user.id } });
    }
    revalidate();
    return { ok: true, message: id ? "Template saved" : "Template added" };
  },
});

export const setTemplateActiveAction = defineAction({
  capability: "followup.manage",
  schema: templateActiveSchema,
  run: async ({ id, active }) => {
    const done = await db.messageTemplate.updateMany({ where: { id, ...(active ? {} : { isDefault: false }) }, data: { active } });
    if (!done.count) throw new ActionError(active ? "This template no longer exists." : "Choose another default template before turning this one off.");
    revalidate();
    return { ok: true, message: active ? "Template turned on" : "Template turned off" };
  },
});

export const setDefaultTemplateAction = defineAction({
  capability: "followup.manage",
  schema: templateIdSchema,
  run: async ({ id }) => {
    await db.$transaction(async (tx) => {
      const t = await tx.messageTemplate.findUnique({ where: { id }, select: { active: true } });
      if (!t) throw new ActionError("This template no longer exists.");
      if (!t.active) throw new ActionError("Turn the template on first.");
      await tx.messageTemplate.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      await tx.messageTemplate.update({ where: { id }, data: { isDefault: true } });
    });
    revalidate();
    return { ok: true, message: "Default template changed" };
  },
});

/** Deleting keeps every contact record: they hold the template's name and the message that was used. */
export const deleteTemplateAction = defineAction({
  capability: "followup.manage",
  schema: templateIdSchema,
  run: async ({ id }) => {
    const t = await db.messageTemplate.findUnique({ where: { id }, select: { isDefault: true } });
    if (!t) throw new ActionError("This template no longer exists.");
    if (t.isDefault) throw new ActionError("Choose another default template before deleting this one.");
    await db.messageTemplate.delete({ where: { id } });
    revalidate();
    return { ok: true, message: "Template deleted · past messages keep their text" };
  },
});
