"use client";

import { Fragment, useState, useTransition } from "react";
import Link from "next/link";
import { CheckCheckIcon, ChevronDownIcon, Loader2Icon, MessageCircleIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { UserAvatar } from "@/components/common/user-avatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useNavRouter } from "@/components/shell/nav-progress";
import { formatPhone } from "@/lib/domain/followup";
import { recordContactsAction } from "@/lib/server/actions/followup";
import type { FuCustomerRow, FuTemplateDTO } from "@/lib/server/queries/followup";
import { cn } from "@/lib/utils";
import { MessageDialog, type Prepared } from "./message-dialog";
import { CustomerMenu } from "./customer-menu";
import { agoText, dayText, NextStep, RecurringTag, SequenceStateTag } from "./tags";

const COLS = "md:grid-cols-[1.75rem_minmax(0,1.15fr)_8.75rem_minmax(0,1.2fr)_6.5rem_8rem_minmax(0,1fr)_auto]";

/**
 * The customer list. Message opens the WhatsApp window; ticking customers and confirming records the contact for the
 * signed-in employee (never silently — there is always a confirmation).
 */
export function CustomerTable({ rows, templates, nowIso, today, canContact }: { rows: FuCustomerRow[]; templates: FuTemplateDTO[]; nowIso: string; today: string; canContact: boolean }) {
  const router = useNavRouter();
  const now = new Date(nowIso);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [messaging, setMessaging] = useState<FuCustomerRow | null>(null);
  const [prepared, setPrepared] = useState<Record<string, Prepared>>({});
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  const chosen = rows.filter((r) => selected.has(r.id));

  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  function markContacted() {
    start(async () => {
      const r = await recordContactsAction({
        customers: chosen.map((c) => ({ customerId: c.id, version: c.version, stepId: prepared[c.id]?.stepId ?? null, templateId: prepared[c.id]?.templateId ?? null, message: prepared[c.id]?.message ?? null })),
      });
      if (r.ok) {
        toast.success(r.message ?? "Recorded");
        for (const s of r.data?.skipped ?? []) toast.warning(s);
        setSelected(new Set());
        setConfirming(false);
        router.refresh();
      } else toast.error(r.error);
    });
  }

  return (
    <>
      {canContact && chosen.length ? (
        <div role="region" aria-label="Selected customers" className="sticky top-14 z-20 mb-2 flex flex-wrap items-center gap-2 rounded-control border border-indigo-200 bg-accent px-3 py-2 lg:top-2">
          <span className="text-body font-medium text-slate-900">{chosen.length} selected</span>
          <Button size="sm" onClick={() => setConfirming(true)}>
            <CheckCheckIcon /> Mark as messaged…
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            <XIcon /> Clear
          </Button>
        </div>
      ) : null}

      <div className="surface overflow-hidden rounded-panel">
        <div className={cn("hidden items-center gap-x-3 border-b border-[var(--line)] bg-slate-50/70 px-3 py-2 text-meta text-slate-600 md:grid", COLS)}>
          <span>
            <span className="sr-only">Select</span>
          </span>
          <span>Customer</span>
          <span>WhatsApp</span>
          <span>Products</span>
          <span>Delivered</span>
          <span>Next message</span>
          <span>Last message</span>
          <span>
            <span className="sr-only">Actions</span>
          </span>
        </div>
        <ul className="divide-y divide-[var(--line)]">
          {rows.map((c) => {
            const open = expanded.has(c.id);
            const products = [...new Set(c.orders.map((o) => o.productName))];
            const pendingProducts = [...new Set(c.orders.filter((o) => o.pending).map((o) => o.productName))];
            const shown = pendingProducts.length ? pendingProducts : products;
            return (
              <Fragment key={c.id}>
                <li className={cn("grid items-center gap-x-3 gap-y-1.5 px-3 py-2.5 text-body transition-colors hover:bg-hover", COLS, selected.has(c.id) && "bg-accent/60")}>
                  <span className="flex items-center max-md:hidden">
                    {canContact ? (
                      <Checkbox checked={selected.has(c.id)} onCheckedChange={() => setSelected((s) => toggle(s, c.id))} aria-label={`Select ${c.firstName}`} />
                    ) : null}
                  </span>
                  <span className="flex min-w-0 items-center gap-2">
                    {canContact ? (
                      <Checkbox className="md:hidden" checked={selected.has(c.id)} onCheckedChange={() => setSelected((s) => toggle(s, c.id))} aria-label={`Select ${c.firstName} (phone)`} />
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setExpanded((s) => toggle(s, c.id))}
                      aria-expanded={open}
                      aria-label={`${open ? "Hide" : "Show"} ${c.firstName}'s orders`}
                      className="grid size-6 shrink-0 place-items-center rounded-[5px] text-slate-500 hover:bg-slate-900/[0.06] hover:text-slate-800"
                    >
                      <ChevronDownIcon className={cn("size-4 transition-transform duration-150", open ? "rotate-0" : "-rotate-90")} aria-hidden />
                    </button>
                    <span className="min-w-0">
                      <Link href={`/followup/customers/${c.id}`} className="block truncate font-medium text-slate-900 hover:text-primary hover:underline">
                        {c.fullName ?? c.firstName}
                      </Link>
                      <span className="flex flex-wrap items-center gap-1.5">
                        {c.type === "RECURRING" ? <RecurringTag /> : <span className="text-meta font-normal text-slate-500">New</span>}
                        <span className="num text-meta font-normal text-slate-500 md:hidden">{formatPhone(c.phone)}</span>
                      </span>
                    </span>
                  </span>
                  <span className="num hidden truncate text-slate-700 md:block">{formatPhone(c.phone)}</span>
                  <span className="min-w-0 text-slate-700 max-md:pl-8" title={products.join("\n")}>
                    <span className="block truncate">{shown[0] ?? "—"}</span>
                    {shown.length > 1 || products.length > shown.length ? (
                      <span className="block text-meta font-normal text-slate-500">
                        {shown.length > 1 ? `+${shown.length - 1} more${pendingProducts.length ? " new" : ""}` : ""}
                        {pendingProducts.length && products.length > pendingProducts.length ? `${shown.length > 1 ? " · " : ""}${products.length - pendingProducts.length} earlier` : ""}
                      </span>
                    ) : null}
                  </span>
                  <span className="num text-slate-700 max-md:hidden">{dayText(c.latestPurchaseOn)}</span>
                  <span className="flex flex-wrap items-center gap-1 max-md:pl-8">
                    {c.state === "STOPPED" || c.state === "DONE" ? <SequenceStateTag state={c.state} /> : <NextStep step={c.nextStep} today={today} />}
                    <span className="num text-meta font-normal text-slate-500 md:hidden">· delivered {dayText(c.latestPurchaseOn)}</span>
                  </span>
                  <span className="min-w-0 max-md:pl-8">
                    {c.lastContactAt ? (
                      <span className="flex min-w-0 items-center gap-1.5">
                        {c.lastContactBy ? <UserAvatar name={c.lastContactBy.name} color={c.lastContactBy.avatarColor} imageId={c.lastContactBy.avatarAssetId} size="xs" /> : null}
                        <span className="min-w-0">
                          <span className={cn("block truncate text-meta", c.recentlyContacted && c.nextStep && c.nextStep.dueOn <= today ? "text-amber-800" : "text-slate-700")}>
                            {agoText(c.lastContactAt, now)}
                          </span>
                          <span className="block truncate text-meta font-normal text-slate-500">{c.lastContactBy?.name ?? "—"}</span>
                        </span>
                      </span>
                    ) : (
                      <span className="text-meta font-semibold text-indigo-700">Never messaged</span>
                    )}
                  </span>
                  <span className="flex items-center justify-end gap-1 max-md:pl-8 max-md:justify-start">
                    {canContact ? (
                      <>
                        <Button size="sm" variant={c.state === "DUE" || c.state === "OVERDUE" ? "default" : "outline"} onClick={() => setMessaging(c)}>
                          <MessageCircleIcon /> Message
                        </Button>
                        <CustomerMenu customer={c} />
                      </>
                    ) : null}
                  </span>
                </li>
                {open ? (
                  <li className="bg-slate-50/70 px-3 py-2.5 md:pl-[3.25rem]">
                    <p className="mb-1.5 text-meta text-slate-600">
                      {c.orderCount} order{c.orderCount === 1 ? "" : "s"} ·{" "}
                      <Link href={`/followup/customers/${c.id}`} className="text-primary hover:underline">
                        Profile & contact history
                      </Link>
                    </p>
                    <ul className="grid gap-1">
                      {c.orders.map((o) => (
                        <li key={o.id} className="flex flex-wrap items-baseline gap-x-3 text-body text-slate-700">
                          <span className="num w-24 shrink-0 text-meta text-slate-500">{dayText(o.deliveredOn)}</span>
                          <span className="min-w-0 flex-1">
                            {o.productName}
                            {o.variation ? <span className="text-slate-500"> · {o.variation}</span> : null}
                            {o.brand ? <span className="text-meta font-normal text-slate-500"> · {o.brand}</span> : null}
                          </span>
                          <span className="num text-meta font-normal text-slate-500">{o.orderRef ? `#${o.orderRef}` : "No order ID"}</span>
                          {o.pending ? <span className="text-meta font-semibold text-indigo-700">Current follow-up</span> : null}
                        </li>
                      ))}
                    </ul>
                  </li>
                ) : null}
              </Fragment>
            );
          })}
        </ul>
      </div>

      {messaging ? (
        <MessageDialog
          key={messaging.id + messaging.version}
          customer={messaging}
          templates={templates}
          nowIso={nowIso}
          today={today}
          open
          onClose={() => setMessaging(null)}
          onPrepared={(id, p) => setPrepared((m) => ({ ...m, [id]: p }))}
        />
      ) : null}

      <Dialog open={confirming} onOpenChange={(o) => (pending ? null : setConfirming(o))}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Record the message{chosen.length === 1 ? ` to ${chosen[0]!.firstName}` : `s to ${chosen.length} customers`}?</DialogTitle>
            <DialogDescription>Only confirm if you sent the WhatsApp message. You&apos;ll be recorded as the sender, and the step that is due is marked done.</DialogDescription>
          </DialogHeader>
          <ul className="grid max-h-60 gap-1 overflow-y-auto">
            {chosen.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 text-body">
                <span className="truncate text-slate-900">{c.fullName ?? c.firstName}</span>
                <span className="text-meta font-normal text-slate-500">{prepared[c.id] ? "message prepared here" : c.nextStep && c.nextStep.dueOn <= today ? c.nextStep.label : "extra message"}</span>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button disabled={pending} onClick={markContacted}>
              {pending ? <Loader2Icon className="animate-spin" /> : <CheckCheckIcon />} Yes, I sent them
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
