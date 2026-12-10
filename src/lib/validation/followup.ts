import { z } from "zod";
import { idSchema } from "./common";

const text = (max: number) => z.string().max(max).optional();

/** One CSV row as sent by the importer: mapped values as raw text (the server validates them) + the original cells. */
export const importRowSchema = z.object({
  row: z.number().int().min(1),
  firstName: text(400),
  lastName: text(400),
  fullName: text(400),
  phone: text(100),
  productName: text(1000),
  deliveredOn: text(100),
  orderRef: text(200),
  variation: text(400),
  email: text(400),
  status: text(200),
  cells: z.array(z.string().max(2000)).max(200),
});

export const IMPORT_CHUNK_ROWS = 400;

export const startImportSchema = z.object({
  source: z.enum(["CSV", "PATHAO"]).default("CSV"),
  fileName: z.string().trim().min(1).max(200),
  headers: z.array(z.string().max(300)).max(200),
  totalRows: z.number().int().min(1).max(200_000),
});

export const importChunkSchema = z.object({
  importId: idSchema,
  dateOrder: z.enum(["DMY", "MDY"]),
  rows: z.array(importRowSchema).min(1).max(IMPORT_CHUNK_ROWS),
});

export const finishImportSchema = z.object({ importId: idSchema });

export const recordContactSchema = z.object({
  customerId: idSchema,
  /** The customer's version the employee saw; a newer one means someone else just recorded a contact. */
  version: z.number().int().min(0),
  /** The sequence step this message is (omit for an extra message, or "whatever is due" from the list). */
  stepId: idSchema.optional().nullable(),
  templateId: idSchema.optional().nullable(),
  message: z.string().trim().max(4000).optional().nullable(),
  note: z.string().trim().max(500).optional().nullable(),
});

export const recordContactsSchema = z.object({
  customers: z
    .array(
      z.object({
        customerId: idSchema,
        version: z.number().int().min(0),
        /** Set when the employee prepared the message here before opening WhatsApp. */
        stepId: idSchema.optional().nullable(),
        templateId: idSchema.optional().nullable(),
        message: z.string().trim().max(4000).optional().nullable(),
      }),
    )
    .min(1)
    .max(100),
});

export const templateSchema = z.object({
  id: idSchema.optional(),
  name: z.string().trim().min(2, "Give the template a name").max(80, "Keep the name short"),
  body: z.string().trim().min(5, "Write the message").max(4000, "Keep the message under 4000 characters"),
  active: z.boolean().default(true),
});

export const templateIdSchema = z.object({ id: idSchema });
export const templateActiveSchema = z.object({ id: idSchema, active: z.boolean() });

export const skipStepSchema = z.object({ stepId: idSchema, reason: z.string().trim().min(2, "Say why").max(200) });
export const stopFollowupsSchema = z.object({ customerId: idSchema, reason: z.string().trim().min(2, "Say why").max(200) });
export const resumeFollowupsSchema = z.object({ customerId: idSchema });

export const stepConfigsSchema = z.object({
  steps: z
    .array(
      z.object({
        key: z.string().min(1).max(20),
        label: z.string().trim().min(2, "Every step needs a name").max(40),
        offsetDays: z.number().int().min(0).max(730),
        active: z.boolean(),
        templateId: idSchema.nullable(),
      }),
    )
    .min(1)
    .max(12),
});

export const replibeeConfigSchema = z.object({
  /** Empty = keep the saved key. */
  apiKey: z.string().trim().max(200).optional().transform((v) => v || null),
  brands: z.array(z.object({ hashId: z.string().trim().min(1, "Brand ID is required").max(100), name: z.string().trim().min(1, "Brand name is required").max(60) })).max(10),
  webhookSecrets: z.array(z.string().trim().max(200)).max(10),
  /** Keep the saved webhook secrets (they're never sent to the browser). */
  keepSecrets: z.boolean().default(false),
});
export const replibeeSyncSchema = z.object({ mode: z.enum(["full", "recent"]) });
