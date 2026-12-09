import { CheckIcon, ClockIcon, HistoryIcon, RepeatIcon } from "lucide-react";
import { Pill } from "@/components/common/pill";
import { TAG } from "@/components/common/pills";
import type { FollowupStatus } from "@/lib/domain/followup";
import { cn } from "@/lib/utils";

const STATUS: Record<FollowupStatus, { label: string; tone: "amber" | "emerald" | "slate"; icon: typeof ClockIcon | null }> = {
  PENDING: { label: "Pending", tone: "amber", icon: ClockIcon },
  RECENT: { label: "Contacted", tone: "emerald", icon: CheckIcon },
  EXPIRED: { label: "Expired", tone: "slate", icon: HistoryIcon },
  NONE: { label: "No follow-up", tone: "slate", icon: null },
};

export function FollowupStatusTag({ status, className }: { status: FollowupStatus; className?: string }) {
  const s = STATUS[status];
  const Icon = s.icon;
  return (
    <Pill tone={s.tone} className={cn(TAG, className)}>
      {Icon ? <Icon aria-hidden /> : null}
      {s.label}
    </Pill>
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
