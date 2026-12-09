"use client";

import { useState, useTransition } from "react";
import { BanIcon, MoreHorizontalIcon, PlayIcon, SkipForwardIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useNavRouter } from "@/components/shell/nav-progress";
import { resumeFollowupsAction, skipStepAction, stopFollowupsAction } from "@/lib/server/actions/followup";
import type { FuCustomerRow } from "@/lib/server/queries/followup";

const SKIP_REASONS = ["No reply to the last message", "Customer is busy / asked later", "Wrong number", "Not needed"];
const STOP_REASONS = ["Asked not to be messaged", "Returned the product", "Complaint — handled by support", "Wrong number"];

/** Skip this step · Stop follow-ups · Resume (with a reason, so the team knows why). */
export function CustomerMenu({ customer, variant = "icon" }: { customer: Pick<FuCustomerRow, "id" | "firstName" | "nextStep" | "state">; variant?: "icon" | "buttons" }) {
  const router = useNavRouter();
  const [dialog, setDialog] = useState<"skip" | "stop" | null>(null);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const stopped = customer.state === "STOPPED";

  function run(fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) {
    start(async () => {
      const r = await fn();
      if (r.ok) {
        toast.success(r.message ?? "Saved");
        setDialog(null);
        setReason("");
        router.refresh();
      } else toast.error(r.error ?? "Something went wrong");
    });
  }

  const items = [
    customer.nextStep && !stopped ? { key: "skip", label: `Skip ${customer.nextStep.label}…`, icon: SkipForwardIcon, onSelect: () => setDialog("skip") } : null,
    stopped
      ? { key: "resume", label: "Resume follow-ups", icon: PlayIcon, onSelect: () => run(() => resumeFollowupsAction({ customerId: customer.id })) }
      : { key: "stop", label: "Stop follow-ups…", icon: BanIcon, onSelect: () => setDialog("stop") },
  ].filter(Boolean) as { key: string; label: string; icon: typeof BanIcon; onSelect: () => void }[];

  const reasons = dialog === "skip" ? SKIP_REASONS : STOP_REASONS;
  return (
    <>
      {variant === "icon" ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`More for ${customer.firstName}`} disabled={pending}>
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {items.map((i) => (
              <DropdownMenuItem key={i.key} onSelect={i.onSelect}>
                <i.icon /> {i.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className="flex flex-wrap gap-2">
          {items.map((i) => (
            <Button key={i.key} variant="outline" disabled={pending} onClick={i.onSelect}>
              <i.icon /> {i.label}
            </Button>
          ))}
        </span>
      )}

      <Dialog open={dialog !== null} onOpenChange={(o) => (o ? null : setDialog(null))}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{dialog === "skip" ? `Skip ${customer.nextStep?.label} for ${customer.firstName}?` : `Stop follow-ups for ${customer.firstName}?`}</DialogTitle>
            <DialogDescription>
              {dialog === "skip"
                ? "The next step in the sequence comes up on its own day. The skip is kept in the history."
                : "No more follow-up messages, and new purchases won't start a sequence until someone resumes. History is kept."}
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (reason.trim().length < 2) return;
              if (dialog === "skip" && customer.nextStep) run(() => skipStepAction({ stepId: customer.nextStep!.id, reason }));
              if (dialog === "stop") run(() => stopFollowupsAction({ customerId: customer.id, reason }));
            }}
          >
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Common reasons">
              {reasons.map((r) => (
                <button key={r} type="button" onClick={() => setReason(r)} className={`rounded-[5px] px-2 py-1 text-meta ring-1 ring-inset ${reason === r ? "bg-accent text-accent-foreground ring-indigo-300" : "bg-white text-slate-700 ring-[var(--line)] hover:bg-hover"}`}>
                  {r}
                </button>
              ))}
            </div>
            <label className="grid gap-1 text-meta text-slate-700">
              Reason *
              <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Why?" />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button type="submit" variant={dialog === "stop" ? "destructive" : "default"} disabled={pending || reason.trim().length < 2}>
                {dialog === "skip" ? "Skip step" : "Stop follow-ups"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
