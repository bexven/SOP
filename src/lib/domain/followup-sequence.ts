/**
 * The follow-up sequence after a delivery (pure rules): Thank you → Day 1 → Day 5 → Month 1 → Month 6 by default,
 * each step a separate message with its own template, counted from the delivery day (Asia/Dhaka calendar days).
 *
 * - Only one message waits per customer: when a later step falls due, earlier unsent steps are skipped as missed.
 * - A delivery imported late only gets the steps still ahead of it (the same rule at creation).
 * - A newer purchase starts a fresh sequence; the old one's remaining steps are cancelled.
 * - Stop follow-ups cancels the remaining steps and starts no new sequence until resumed.
 */

export type StepConfig = { key: string; label: string; offsetDays: number; order: number; active: boolean };
export type StepStatus = "OPEN" | "DONE" | "SKIPPED" | "CANCELLED";

export const DEFAULT_STEPS: StepConfig[] = [
  { key: "THANKS", label: "Thank you", offsetDays: 0, order: 1, active: true },
  { key: "DAY1", label: "Day 1", offsetDays: 1, order: 2, active: true },
  { key: "DAY5", label: "Day 5", offsetDays: 5, order: 3, active: true },
  { key: "MONTH1", label: "Month 1", offsetDays: 30, order: 4, active: true },
  { key: "MONTH6", label: "Month 6", offsetDays: 180, order: 5, active: true },
];

export const MISSED_REASON = "Missed — the next step was already due";
export const LATE_REASON = "Delivery added after this step's time";

/** YYYY-MM-DD + n days. */
export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from a to b (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export function activeSteps(configs: readonly StepConfig[]): StepConfig[] {
  return configs.filter((c) => c.active).sort((a, b) => a.order - b.order || a.offsetDays - b.offsetDays);
}

export type PlannedStep = { key: string; dueOn: string; status: "OPEN" | "SKIPPED"; reason: string | null };

/** The steps for a delivery. Steps whose next step is already due today are skipped (late import). */
export function planSteps(deliveredOn: string, configs: readonly StepConfig[], today: string): PlannedStep[] {
  const steps = activeSteps(configs).map((c) => ({ key: c.key, dueOn: addDays(deliveredOn, c.offsetDays) }));
  return steps.map((s, i) => {
    const laterDue = steps.slice(i + 1).some((n) => n.dueOn <= today);
    return { ...s, status: laterDue ? "SKIPPED" : "OPEN", reason: laterDue ? LATE_REASON : null };
  });
}

/** Open steps of one sequence that were missed: a later (not cancelled) step is already due. */
export function missedStepIds(steps: readonly { id: string; dueOn: string; status: StepStatus }[], today: string): string[] {
  const live = steps.filter((s) => s.status !== "CANCELLED").sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  return live.filter((s, i) => s.status === "OPEN" && live.slice(i + 1).some((n) => n.dueOn <= today)).map((s) => s.id);
}

/** The earliest open step (what the customer is waiting for next). */
export function nextOpenStep<T extends { dueOn: string; status: StepStatus }>(steps: readonly T[]): T | null {
  return steps.filter((s) => s.status === "OPEN").sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0] ?? null;
}

/** Does a newly imported purchase start a new sequence? Only if it's newer than the latest sequence's delivery. */
export function startsNewSequence(deliveredOn: string, latestSequenceDeliveredOn: string | null): boolean {
  return !latestSequenceDeliveredOn || deliveredOn > latestSequenceDeliveredOn;
}

export type DueState = "OVERDUE" | "TODAY" | "UPCOMING";

export function dueState(dueOn: string, today: string): DueState {
  return dueOn < today ? "OVERDUE" : dueOn === today ? "TODAY" : "UPCOMING";
}

/** "Due today", "Overdue 2 days", "In 3 days", "On 5 Jan". */
export function dueText(dueOn: string, today: string): string {
  const d = daysBetween(today, dueOn);
  if (d === 0) return "Due today";
  if (d < 0) return `Overdue ${-d} day${d === -1 ? "" : "s"}`;
  if (d === 1) return "Tomorrow";
  if (d <= 14) return `In ${d} days`;
  const [, m, day] = dueOn.split("-").map(Number);
  return `On ${day} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m! - 1]}`;
}

/** Customer-level state for lists. */
export type SequenceState = "DUE" | "OVERDUE" | "UPCOMING" | "DONE" | "STOPPED";

export function sequenceState(c: { optedOutAt: Date | string | null; nextDueOn: string | null }, today: string): SequenceState {
  if (c.optedOutAt) return "STOPPED";
  if (!c.nextDueOn) return "DONE";
  const s = dueState(c.nextDueOn, today);
  return s === "OVERDUE" ? "OVERDUE" : s === "TODAY" ? "DUE" : "UPCOMING";
}

/** Valid step settings (Admin edits): 0–730 days, increasing with the order, at least one active. */
export function stepConfigError(configs: readonly StepConfig[]): string | null {
  const active = activeSteps(configs);
  if (!active.length) return "Keep at least one step turned on.";
  for (const c of configs) {
    if (!Number.isInteger(c.offsetDays) || c.offsetDays < 0 || c.offsetDays > 730) return `${c.label}: days must be between 0 and 730.`;
    if (c.label.trim().length < 2) return "Every step needs a name.";
  }
  for (let i = 1; i < active.length; i++) {
    if (active[i]!.offsetDays <= active[i - 1]!.offsetDays) return `${active[i]!.label} must come after ${active[i - 1]!.label} (more days).`;
  }
  return null;
}
