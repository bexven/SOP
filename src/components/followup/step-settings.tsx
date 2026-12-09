"use client";

import { useState, useTransition } from "react";
import { Loader2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useNavRouter } from "@/components/shell/nav-progress";
import { stepConfigError } from "@/lib/domain/followup-sequence";
import { saveStepConfigsAction } from "@/lib/server/actions/followup";
import type { FuTemplateDTO } from "@/lib/server/queries/followup";

type Step = { key: string; label: string; offsetDays: number; order: number; active: boolean; templateId: string | null };
const NONE = "none";

/** The follow-up sequence: each step's name, days after delivery, template, on/off. */
export function StepSettings({ steps, templates }: { steps: Step[]; templates: FuTemplateDTO[] }) {
  const router = useNavRouter();
  const [rows, setRows] = useState(steps);
  const [pending, start] = useTransition();
  const error = stepConfigError(rows);
  const set = (key: string, patch: Partial<Step>) => setRows((r) => r.map((s) => (s.key === key ? { ...s, ...patch } : s)));

  return (
    <section aria-labelledby="steps-h" className="surface grid gap-3 rounded-panel p-4">
      <div>
        <h2 id="steps-h" className="text-section text-slate-900">
          Follow-up steps
        </h2>
        <p className="text-meta font-normal text-slate-500">Messages after each delivery. Changes apply to deliveries from now on; messages already scheduled keep their day.</p>
      </div>
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[40rem] text-left text-body">
          <thead className="text-meta text-slate-600">
            <tr className="border-b border-[var(--line)]">
              <th className="py-1.5 pr-3 font-medium">On</th>
              <th className="py-1.5 pr-3 font-medium">Step name</th>
              <th className="py-1.5 pr-3 font-medium">Days after delivery</th>
              <th className="py-1.5 font-medium">Template</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]">
            {rows.map((s) => (
              <tr key={s.key}>
                <td className="py-2 pr-3">
                  <Checkbox checked={s.active} onCheckedChange={(v) => set(s.key, { active: v === true })} aria-label={`${s.label} on`} />
                </td>
                <td className="py-2 pr-3">
                  <Input value={s.label} onChange={(e) => set(s.key, { label: e.target.value })} aria-label={`Name of ${s.key}`} maxLength={40} className="h-8 w-40" />
                </td>
                <td className="py-2 pr-3">
                  <Input
                    value={String(s.offsetDays)}
                    onChange={(e) => set(s.key, { offsetDays: Number(e.target.value.replace(/\D/g, "") || 0) })}
                    inputMode="numeric"
                    aria-label={`${s.label}: days after delivery`}
                    className="num h-8 w-20"
                  />
                </td>
                <td className="py-2">
                  <Select value={s.templateId ?? NONE} onValueChange={(v) => set(s.key, { templateId: v === NONE ? null : v })}>
                    <SelectTrigger className="h-8 w-60" aria-label={`${s.label}: template`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Default template</SelectItem>
                      {templates.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.name}
                          {!t.active ? " (off)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={pending || Boolean(error)}
          onClick={() =>
            start(async () => {
              const r = await saveStepConfigsAction({ steps: rows.map(({ key, label, offsetDays, active, templateId }) => ({ key, label, offsetDays, active, templateId })) });
              if (r.ok) {
                toast.success(r.message ?? "Saved");
                router.refresh();
              } else toast.error(r.error);
            })
          }
        >
          {pending ? <Loader2Icon className="animate-spin" /> : null} Save steps
        </Button>
        {error ? <span className="text-meta text-amber-800">{error}</span> : null}
      </div>
    </section>
  );
}
