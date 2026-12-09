"use client";

import { useState, useTransition } from "react";
import { AlertTriangleIcon, CheckCircle2Icon, ExternalLinkIcon, Loader2Icon, MessageCircleIcon, RotateCcwIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatPhone, renderTemplate, whatsAppUrl } from "@/lib/domain/followup";
import { dueText } from "@/lib/domain/followup-sequence";
import { recordContactAction } from "@/lib/server/actions/followup";
import type { FuCustomerRow, FuTemplateDTO } from "@/lib/server/queries/followup";
import { useNavRouter } from "@/components/shell/nav-progress";
import { agoText, dayText } from "./tags";

export type Prepared = { templateId: string | null; message: string; stepId: string | null };

/** The purchases a message is about: the current sequence's, else the latest delivery's. */
export function messageLines(c: Pick<FuCustomerRow, "orders" | "latestPurchaseOn">) {
  const pending = c.orders.filter((o) => o.pending);
  return pending.length ? pending : c.orders.filter((o) => o.deliveredOn === c.latestPurchaseOn);
}

/**
 * Message Customer for the step that is due (Thank you, Day 1, …): its template → the personalised text (editable for
 * this conversation only) → Open WhatsApp (the employee sends it) → "Did you send it?" → only then is it recorded.
 */
export function MessageDialog({
  customer,
  templates,
  today,
  nowIso,
  open,
  onClose,
  onPrepared,
}: {
  customer: FuCustomerRow;
  templates: FuTemplateDTO[];
  today: string;
  nowIso: string;
  open: boolean;
  onClose: () => void;
  /** Remembers what was opened in WhatsApp, so ticking the customer in the list later records the same message. */
  onPrepared?: (customerId: string, p: Prepared) => void;
}) {
  const router = useNavRouter();
  const lines = messageLines(customer);
  const step = customer.nextStep;
  const stepDue = Boolean(step && step.dueOn <= today);
  const [countEarly, setCountEarly] = useState(false);
  const counts = stepDue || countEarly;
  const initial = templates.find((t) => t.id === step?.templateId) ?? templates.find((t) => t.isDefault) ?? templates[0] ?? null;
  const [templateId, setTemplateId] = useState<string | null>(initial?.id ?? null);
  const fill = (id: string | null) => {
    const t = templates.find((x) => x.id === id);
    return t ? renderTemplate(t.body, { firstName: customer.firstName, fullName: customer.fullName, lines }) : "";
  };
  const [message, setMessage] = useState(() => fill(initial?.id ?? null));
  const [edited, setEdited] = useState(false);
  const [phase, setPhase] = useState<"compose" | "confirm">("compose");
  const [pending, start] = useTransition();
  const url = whatsAppUrl(customer.phone, message);
  const stepId = counts && step ? step.id : null;

  function pickTemplate(id: string) {
    setTemplateId(id);
    setMessage(fill(id));
    setEdited(false);
  }

  function confirmSent() {
    start(async () => {
      const r = await recordContactAction({ customerId: customer.id, version: customer.version, stepId, templateId, message });
      if (r.ok) {
        toast.success(r.message ?? "Recorded");
        onClose();
        router.refresh();
      } else toast.error(r.error);
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            Message {customer.firstName}
            {step && counts ? <span className="font-normal text-slate-500"> · {step.label}</span> : null}
          </DialogTitle>
          <DialogDescription>
            WhatsApp <span className="num">{formatPhone(customer.phone)}</span> · {[...new Set(lines.map((l) => l.productName))].join(", ") || "no products"}
          </DialogDescription>
        </DialogHeader>

        {customer.lastContactAt && customer.recentlyContacted ? (
          <p role="status" className="flex gap-2 rounded-control border border-amber-200 bg-amber-50 px-3 py-2 text-body text-amber-900">
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              Last message {agoText(customer.lastContactAt, new Date(nowIso))}
              {customer.lastContactBy ? ` by ${customer.lastContactBy.name}` : ""}. Check the chat before sending another.
            </span>
          </p>
        ) : null}

        {step && !stepDue ? (
          <div className="grid gap-1.5 rounded-control border border-[var(--line)] bg-slate-50 px-3 py-2 text-body text-slate-700">
            <span>
              Next step: <span className="font-medium text-slate-900">{step.label}</span> — {dueText(step.dueOn, today).toLowerCase()}. Without the tick, this is recorded as an extra message.
            </span>
            <label className="flex items-center gap-2">
              <Checkbox checked={countEarly} onCheckedChange={(v) => setCountEarly(v === true)} /> Count this as the {step.label} message (sent early)
            </label>
          </div>
        ) : !step ? (
          <p className="rounded-control border border-[var(--line)] bg-slate-50 px-3 py-2 text-body text-slate-700">No follow-up step is waiting — this is recorded as an extra message.</p>
        ) : null}

        {phase === "compose" ? (
          <div className="grid gap-3">
            {templates.length ? (
              <div className="grid gap-1.5">
                <label htmlFor="fu-template" className="text-meta text-slate-700">
                  Template
                </label>
                <Select value={templateId ?? undefined} onValueChange={pickTemplate}>
                  <SelectTrigger id="fu-template">
                    <SelectValue placeholder="Choose a template" />
                  </SelectTrigger>
                  <SelectContent>
                    {templates.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                        {t.id === step?.templateId ? <span className="text-slate-500"> · for {step.label}</span> : t.isDefault ? <span className="text-slate-500"> · default</span> : null}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <p className="text-body text-slate-600">No message templates yet — write the message below (an Admin can add templates).</p>
            )}
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="fu-message" className="text-meta text-slate-700">
                  Message <span className="font-normal text-slate-500">· edit it for this customer; the template doesn&apos;t change</span>
                </label>
                {edited && templateId ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => pickTemplate(templateId)}>
                    <RotateCcwIcon /> Reset
                  </Button>
                ) : null}
              </div>
              <Textarea
                id="fu-message"
                value={message}
                onChange={(e) => {
                  setMessage(e.target.value);
                  setEdited(true);
                }}
                rows={9}
                className="text-body leading-relaxed"
              />
            </div>
            {lines.length ? (
              <p className="text-meta font-normal text-slate-500">
                About: {lines.map((l) => `${l.productName}${l.variation ? ` (${l.variation})` : ""} · delivered ${dayText(l.deliveredOn)}`).join(" · ")}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="grid gap-3 rounded-control border border-[var(--line)] bg-slate-50 p-3.5">
            <p className="text-body font-medium text-slate-900">Did you send the message on WhatsApp?</p>
            <p className="text-body text-slate-600">
              Opening WhatsApp doesn&apos;t count — confirm only after you pressed send. You&apos;ll be recorded as the sender
              {stepId && step ? ` and ${step.label} is marked done` : ""}.
            </p>
            <p className="line-clamp-3 rounded-control bg-white px-3 py-2 text-meta font-normal whitespace-pre-line text-slate-600 ring-1 ring-[var(--line)] ring-inset">{message}</p>
          </div>
        )}

        <DialogFooter className="gap-2">
          {phase === "compose" ? (
            <>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              {url && message.trim() ? (
                <Button asChild>
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      onPrepared?.(customer.id, { templateId, message, stepId });
                      setPhase("confirm");
                    }}
                  >
                    <MessageCircleIcon /> Open WhatsApp <ExternalLinkIcon className="size-3.5 opacity-80" aria-hidden />
                  </a>
                </Button>
              ) : (
                <Button disabled>{url ? "Write a message first" : "This number can't open in WhatsApp"}</Button>
              )}
            </>
          ) : (
            <>
              <Button variant="outline" disabled={pending} onClick={() => setPhase("compose")}>
                Not sent yet
              </Button>
              {url ? (
                <Button variant="outline" asChild>
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    Open again <ExternalLinkIcon className="size-3.5" aria-hidden />
                  </a>
                </Button>
              ) : null}
              <Button disabled={pending} onClick={confirmSent}>
                {pending ? <Loader2Icon className="animate-spin" /> : <CheckCircle2Icon />} Yes, I sent it
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
