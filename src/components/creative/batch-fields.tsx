"use client";

import type { TaskType } from "@/generated/prisma/enums";
import { Field, fieldA11y } from "@/components/common/field";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { CREATIVE_TYPES, TASK_TYPE_LABELS } from "@/lib/domain/labels";

export type BatchValues = { name: string; types: TaskType[]; dueDate: string; reason: string };

/** Three days from now (Dhaka), the default due date for a new creative batch. */
export function defaultBatchDue(): string {
  const d = new Date(Date.now() + 3 * 86_400_000 + 6 * 3_600_000);
  return d.toISOString().slice(0, 10);
}

/** Name, formats, due date and reason for a new creative batch (product page "New batch" and Creative → Add New Creative). */
export function BatchFields({
  v,
  onChange,
  errors,
  idPrefix = "nb",
  autoFocus = false,
}: {
  v: BatchValues;
  onChange: (v: BatchValues) => void;
  errors: Record<string, string[] | undefined>;
  idPrefix?: string;
  autoFocus?: boolean;
}) {
  const set = <K extends keyof BatchValues>(k: K, val: BatchValues[K]) => onChange({ ...v, [k]: val });
  return (
    <>
      <Field id={`${idPrefix}-name`} label="Batch name *" hint="Shown on the boards, e.g. “Eid offer angles”" error={errors.name?.[0]}>
        <Input {...fieldA11y(`${idPrefix}-name`, errors.name?.[0], true)} value={v.name} onChange={(e) => set("name", e.target.value)} maxLength={60} placeholder="e.g. Winter UGC angles" autoFocus={autoFocus} />
      </Field>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-meta text-slate-700">Formats needed *</legend>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {CREATIVE_TYPES.map((t) => (
            <label key={t} className="flex cursor-pointer items-center gap-2.5 rounded-control border border-[var(--line)] bg-white px-3 py-2 text-body hover:bg-hover">
              <Checkbox checked={v.types.includes(t)} onCheckedChange={(c) => set("types", c === true ? [...v.types, t] : v.types.filter((x) => x !== t))} />
              {TASK_TYPE_LABELS[t]}
            </label>
          ))}
        </div>
        {errors.types?.[0] ? <p className="text-meta text-rose-700">{errors.types[0]}</p> : null}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${idPrefix}-due`} label="Due date *" hint="End of day, Dhaka time" error={errors.dueDate?.[0]}>
          <Input {...fieldA11y(`${idPrefix}-due`, errors.dueDate?.[0], true)} type="date" value={v.dueDate} onChange={(e) => set("dueDate", e.target.value)} className="num" />
        </Field>
        <Field id={`${idPrefix}-reason`} label="Reason (optional)">
          <Input id={`${idPrefix}-reason`} value={v.reason} onChange={(e) => set("reason", e.target.value)} placeholder="e.g. CTR dropping" />
        </Field>
      </div>
    </>
  );
}
