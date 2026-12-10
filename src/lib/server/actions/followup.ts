"use server";

import { revalidatePath } from "next/cache";
import {
  finishImportSchema,
  importChunkSchema,
  recordContactSchema,
  recordContactsSchema,
  replibeeConfigSchema,
  replibeeSyncSchema,
  resumeFollowupsSchema,
  skipStepSchema,
  startImportSchema,
  stepConfigsSchema,
  stopFollowupsSchema,
  templateActiveSchema,
  templateIdSchema,
  templateSchema,
} from "@/lib/validation/followup";
import { ActionError, defineAction } from "../action";
import { db } from "../db";
import { stepConfigError } from "@/lib/domain/followup-sequence";
import { configErrors } from "@/lib/domain/replibee";
import { getReplibeeConfig, syncReplibee, testReplibee, type SyncSummary } from "../services/replibee";
import { importRows, recordContact, refreshFollowups, resumeFollowups, skipStep, stopFollowups, type ChunkResult } from "../services/followup";

function revalidate() {
  revalidatePath("/followup", "layout");
}

// ── CSV import ───────────────────────────────────────────────────────────────────────────────────────────

export const startImportAction = defineAction<typeof startImportSchema, { importId: string }>({
  capability: "followup.import",
  schema: startImportSchema,
  run: async ({ fileName, headers, totalRows, source }, { user }) => {
    const log = await db.followupImport.create({ data: { fileName, headers, totalRows, source, uploadedById: user.id }, select: { id: true } });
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
    await refreshFollowups();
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
    const { firstName, stepKey } = await db.$transaction((tx) => recordContact(tx, user, input, new Date()));
    revalidate();
    return { ok: true, message: stepKey ? `${firstName}: message recorded · next step scheduled` : `${firstName}: extra message recorded` };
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
          recordContact(tx, user, { customerId: c.customerId, version: c.version, stepId: c.stepId, templateId: c.templateId, message: c.message, note: c.message ? null : "Marked as contacted from the list" }, now),
        );
        done++;
      } catch (e) {
        if (e instanceof ActionError) skipped.push(e.message);
        else throw e;
      }
    }
    revalidate();
    if (!done) return { ok: false, error: skipped[0] ?? "Nothing was recorded." };
    return { ok: true, message: `${done} message${done === 1 ? "" : "s"} recorded${skipped.length ? ` · ${skipped.length} skipped` : ""}`, data: { done, skipped } };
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

// ── Sequence ─────────────────────────────────────────────────────────────────────────────────────────────

export const skipStepAction = defineAction({
  capability: "followup.view",
  schema: skipStepSchema,
  run: async ({ stepId, reason }) => {
    await db.$transaction((tx) => skipStep(tx, stepId, reason, new Date()));
    revalidate();
    return { ok: true, message: "Step skipped" };
  },
});

export const stopFollowupsAction = defineAction({
  capability: "followup.view",
  schema: stopFollowupsSchema,
  run: async ({ customerId, reason }) => {
    await db.$transaction((tx) => stopFollowups(tx, customerId, reason, new Date()));
    revalidate();
    return { ok: true, message: "Follow-ups stopped for this customer" };
  },
});

export const resumeFollowupsAction = defineAction({
  capability: "followup.view",
  schema: resumeFollowupsSchema,
  run: async ({ customerId }) => {
    await db.$transaction((tx) => resumeFollowups(tx, customerId, new Date()));
    await refreshFollowups();
    revalidate();
    return { ok: true, message: "Follow-ups resumed" };
  },
});

/** Step names, days and templates. Changes apply to sequences that start from now on (existing due dates stay). */
export const saveStepConfigsAction = defineAction({
  capability: "followup.manage",
  schema: stepConfigsSchema,
  run: async ({ steps }) => {
    const existing = await db.followupStepConfig.findMany({ select: { key: true, order: true } });
    const known = new Map(existing.map((e) => [e.key, e.order]));
    if (steps.some((s) => !known.has(s.key))) throw new ActionError("Unknown step. Reload the page.");
    const err = stepConfigError(steps.map((s) => ({ ...s, order: known.get(s.key)! })));
    if (err) throw new ActionError(err);
    await db.$transaction(steps.map((s) => db.followupStepConfig.update({ where: { key: s.key }, data: { label: s.label, offsetDays: s.offsetDays, active: s.active, templateId: s.templateId } })));
    revalidate();
    return { ok: true, message: "Follow-up steps saved · new deliveries use them" };
  },
});

// ── Replibee ─────────────────────────────────────────────────────────────────────────────────────────────

/** Admins: save the API key (kept if left empty), brands and webhook secrets. */
export const saveReplibeeConfigAction = defineAction({
  capability: "followup.manage",
  schema: replibeeConfigSchema,
  run: async ({ apiKey, brands, webhookSecrets, keepSecrets }, { user }) => {
    const current = await getReplibeeConfig();
    const next = { apiKey: apiKey ?? current.apiKey, brands, webhookSecrets: keepSecrets ? current.webhookSecrets : webhookSecrets.filter(Boolean) };
    const errors = configErrors(next);
    if (errors.length) throw new ActionError(errors[0]!);
    await db.replibeeConfig.upsert({
      where: { id: "default" },
      create: { id: "default", ...next, connectedById: user.id },
      update: { ...next, connectedById: user.id },
    });
    revalidate();
    return { ok: true, message: "Replibee connection saved" };
  },
});

const emptySchema = replibeeSyncSchema.partial();
export const testReplibeeAction = defineAction<typeof emptySchema, { brand: string; ok: boolean; message: string }[]>({
  capability: "followup.manage",
  schema: emptySchema,
  run: async () => {
    const c = await getReplibeeConfig();
    if (!c.apiKey || !c.brands.length) throw new ActionError("Save the API key and at least one brand first.");
    const results = await testReplibee({ apiKey: c.apiKey, brands: c.brands });
    return { ok: true, data: results, message: results.every((r) => r.ok) ? "Connection works" : "Some brands need attention" };
  },
});

export const syncReplibeeAction = defineAction<typeof replibeeSyncSchema, SyncSummary>({
  capability: "followup.import",
  schema: replibeeSyncSchema,
  run: async ({ mode }, { user }) => {
    const s = await syncReplibee(mode, user.id);
    revalidate();
    const failedBrands = s.brands.filter((b) => b.error);
    return {
      ok: true,
      data: s,
      message: `${s.imported} new order line${s.imported === 1 ? "" : "s"} · ${s.newCustomers} new customers · ${s.newFollowups} follow-ups started${failedBrands.length ? ` · ${failedBrands.map((b) => b.name).join(", ")} failed` : ""}`,
    };
  },
});
