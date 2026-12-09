import { AlertCircleIcon, BanIcon, CalendarIcon, CheckIcon, ClockIcon, RepeatIcon } from "lucide-react";
import { Pill } from "@/components/common/pill";
import { TAG } from "@/components/common/pills";
import { dueState, dueText, type SequenceState } from "@/lib/domain/followup-sequence";
import { cn } from "@/lib/utils";

const STATE: Record<SequenceState, { label: string; tone: "amber" | "rose" | "sky" | "emerald" | "slate"; icon: typeof ClockIcon | null }> = {
  DUE: { label: "Due today", tone: "amber", icon: ClockIcon },
  OVERDUE: { label: "Overdue", tone: "rose", icon: AlertCircleIcon },
  UPCOMING: { label: "Scheduled", tone: "sky", icon: CalendarIcon },
  DONE: { label: "Sequence done", tone: "emerald", icon: CheckIcon },
  STOPPED: { label: "Stopped", tone: "slate", icon: BanIcon },
};

export function SequenceStateTag({ state, className }: { state: SequenceState; className?: string }) {
  const s = STATE[state];
  const Icon = s.icon;
  return (
    <Pill tone={s.tone} className={cn(TAG, className)}>
      {Icon ? <Icon aria-hidden /> : null}
      {s.label}
    </Pill>
  );
}

/** The next message: step name + when ("Day 1 · Overdue 2 days"). */
export function NextStep({ step, today, className }: { step: { label: string; dueOn: string } | null; today: string; className?: string }) {
  if (!step) return <span className={cn("text-meta font-normal text-slate-500", className)}>Nothing waiting</span>;
  const state = dueState(step.dueOn, today);
  return (
    <span className={cn("min-w-0", className)}>
      <span className="block truncate text-body font-medium text-slate-900">{step.label}</span>
      <span className={cn("block text-meta", state === "OVERDUE" ? "text-rose-700" : state === "TODAY" ? "text-amber-800" : "font-normal text-slate-500")}>{dueText(step.dueOn, today)}</span>
    </span>
  );
}

export function RecurringTag({ className }: { className?: string }) {
  return (
    <Pill tone="violet" className={cn(TAG, className)} title="More than one order">
      <RepeatIcon aria-hidden /> Recurring
    </Pill>
  );
}

const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

/** A delivery day (YYYY-MM-DD) as "5 Dec 2026". */
export function dayText(ymd: string | null | undefined): string {
  return ymd ? dayFmt.format(new Date(`${ymd}T00:00:00Z`)) : "—";
}

/** A moment in Dhaka time: "5 Dec 2026, 3:20 pm". */
export function momentText(isoText: string): string {
  return timeFmt.format(new Date(isoText));
}

/** "today", "yesterday", "5 days ago". */
export function agoText(isoText: string, now: Date = new Date()): string {
  const days = Math.floor((now.getTime() - new Date(isoText).getTime()) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}
