"use client";

import { useRef, useState, useTransition } from "react";
import { EyeIcon, Loader2Icon, PencilIcon, PlusIcon, StarIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Pill } from "@/components/common/pill";
import { TAG } from "@/components/common/pills";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useNavRouter } from "@/components/shell/nav-progress";
import { PLACEHOLDERS, renderTemplate, unknownPlaceholders } from "@/lib/domain/followup";
import { deleteTemplateAction, saveTemplateAction, setDefaultTemplateAction, setTemplateActiveAction } from "@/lib/server/actions/followup";
import type { FuTemplateDTO } from "@/lib/server/queries/followup";
import { cn } from "@/lib/utils";

/** Sample customer for previews (not stored anywhere). */
const SAMPLE = {
  firstName: "Rahima",
  fullName: "Rahima Akter",
  lines: [
    { productName: "Educational Toy", variation: null, deliveredOn: "2026-12-10", orderRef: "10452", brand: "Mr.WOW" },
    { productName: "Baby Protector", variation: null, deliveredOn: "2026-12-10", orderRef: "10452", brand: "Mr.WOW" },
  ],
};

type Editing = { id?: string; name: string; body: string; active: boolean };

export function TemplateManager({ templates }: { templates: FuTemplateDTO[] }) {
  const router = useNavRouter();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [preview, setPreview] = useState<FuTemplateDTO | null>(null);
  const [deleting, setDeleting] = useState<FuTemplateDTO | null>(null);
  const [pending, start] = useTransition();

  function run(fn: () => Promise<{ ok: boolean; message?: string; error?: string }>, after?: () => void) {
    start(async () => {
      const r = await fn();
      if (r.ok) {
        toast.success(r.message ?? "Saved");
        after?.();
        router.refresh();
      } else toast.error(r.error ?? "Something went wrong");
    });
  }

  return (
    <div className="grid gap-3">
      <div className="flex justify-end">
        <Button onClick={() => setEditing({ name: "", body: "Hello {firstname},\n\n", active: true })}>
          <PlusIcon /> New template
        </Button>
      </div>
      {templates.length === 0 ? (
        <p className="surface rounded-panel px-4 py-8 text-center text-body text-slate-600">No templates yet. Add one — employees pick it when they message a customer.</p>
      ) : (
        <ul className="grid gap-2">
          {templates.map((t) => (
            <li key={t.id} className={cn("surface grid gap-2 rounded-panel p-4", !t.active && "bg-slate-50")}>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-section text-slate-900">{t.name}</h2>
                {t.isDefault ? (
                  <Pill tone="indigo" className={TAG}>
                    <StarIcon aria-hidden /> Default
                  </Pill>
                ) : null}
                {!t.active ? <Pill className={TAG}>Off</Pill> : null}
                <span className="text-meta font-normal text-slate-500">
                  Used {t.uses} time{t.uses === 1 ? "" : "s"}
                </span>
                <span className="ml-auto flex flex-wrap gap-1">
                  <Button variant="ghost" size="sm" onClick={() => setPreview(t)}>
                    <EyeIcon /> Preview
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setEditing({ id: t.id, name: t.name, body: t.body, active: t.active })}>
                    <PencilIcon /> Edit
                  </Button>
                  {!t.isDefault && t.active ? (
                    <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(() => setDefaultTemplateAction({ id: t.id }))}>
                      <StarIcon /> Make default
                    </Button>
                  ) : null}
                  {!t.isDefault ? (
                    <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(() => setTemplateActiveAction({ id: t.id, active: !t.active }))}>
                      {t.active ? "Turn off" : "Turn on"}
                    </Button>
                  ) : null}
                  {!t.isDefault ? (
                    <Button variant="ghost" size="sm" className="text-rose-700 hover:text-rose-800" onClick={() => setDeleting(t)}>
                      <Trash2Icon /> Delete
                    </Button>
                  ) : null}
                </span>
              </div>
              <p className="line-clamp-3 text-body whitespace-pre-line text-slate-600">{t.body}</p>
            </li>
          ))}
        </ul>
      )}

      {editing ? <TemplateEditor key={editing.id ?? "new"} value={editing} pending={pending} onClose={() => setEditing(null)} onSave={(v) => run(() => saveTemplateAction(v), () => setEditing(null))} /> : null}

      <Dialog open={Boolean(preview)} onOpenChange={(o) => (o ? null : setPreview(null))}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{preview?.name}</DialogTitle>
            <DialogDescription>Preview with a sample customer (Rahima, two products delivered 10 Dec 2026).</DialogDescription>
          </DialogHeader>
          <p className="rounded-control bg-[#e7fbe6] px-3.5 py-3 text-body whitespace-pre-line text-slate-900">{preview ? renderTemplate(preview.body, SAMPLE) : ""}</p>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deleting)} onOpenChange={(o) => (o ? null : setDeleting(null))}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Delete “{deleting?.name}”?</DialogTitle>
            <DialogDescription>Past contacts keep the template&apos;s name and the exact message that was sent. To stop using it without deleting, turn it off instead.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={pending} onClick={() => deleting && run(() => deleteTemplateAction({ id: deleting.id }), () => setDeleting(null))}>
              <Trash2Icon /> Delete template
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function TemplateEditor({ value, pending, onClose, onSave }: { value: Editing; pending: boolean; onClose: () => void; onSave: (v: Editing) => void }) {
  const [v, setV] = useState(value);
  const area = useRef<HTMLTextAreaElement | null>(null);
  const unknown = unknownPlaceholders(v.body);

  function insert(token: string) {
    const el = area.current;
    const at = el ? el.selectionStart : v.body.length;
    const end = el ? el.selectionEnd : v.body.length;
    const body = v.body.slice(0, at) + token + v.body.slice(end);
    setV({ ...v, body });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  }

  return (
    <Dialog open onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{v.id ? "Edit template" : "New template"}</DialogTitle>
          <DialogDescription>Placeholders are filled in for each customer. Employees can still adjust the text before sending.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4 md:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            onSave(v);
          }}
        >
          <div className="grid content-start gap-3">
            <label className="grid gap-1.5 text-meta text-slate-700">
              Name *
              <Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Post-delivery follow-up" required minLength={2} maxLength={80} />
            </label>
            <label htmlFor="tpl-body" className="text-meta text-slate-700">
              Message *
            </label>
            <Textarea id="tpl-body" ref={area} value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} rows={11} required />
            <div className="flex flex-wrap gap-1.5" aria-label="Insert a placeholder">
              {PLACEHOLDERS.map((p) => (
                <button key={p.token} type="button" title={p.hint} onClick={() => insert(p.token)} className="num rounded-[5px] bg-indigo-50 px-1.5 py-0.5 text-meta text-indigo-700 ring-1 ring-indigo-100 hover:bg-indigo-100">
                  {p.token}
                </button>
              ))}
            </div>
            {unknown.length ? <p className="text-meta text-amber-800">Not a known placeholder (sent as typed): {unknown.map((u) => `{${u}}`).join(", ")}</p> : null}
            <label className="flex items-center gap-2 text-body text-slate-700">
              <Checkbox checked={v.active} onCheckedChange={(c) => setV({ ...v, active: c === true })} /> Active (employees can pick it)
            </label>
          </div>
          <div className="grid content-start gap-1.5">
            <span className="text-meta text-slate-700">Preview</span>
            <p className="min-h-40 rounded-control bg-[#e7fbe6] px-3.5 py-3 text-body whitespace-pre-line text-slate-900">{renderTemplate(v.body, SAMPLE)}</p>
            <p className="text-meta font-normal text-slate-500">Sample customer: Rahima Akter, order #10452 from Mr.WOW.</p>
          </div>
          <DialogFooter className="md:col-span-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || v.name.trim().length < 2 || v.body.trim().length < 5}>
              {pending ? <Loader2Icon className="animate-spin" /> : null} Save template
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
