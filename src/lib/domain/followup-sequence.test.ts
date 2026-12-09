import { describe, expect, it } from "vitest";
import { addDays, DEFAULT_STEPS, dueText, missedStepIds, nextOpenStep, planSteps, sequenceState, startsNewSequence, stepConfigError } from "./followup-sequence";

describe("planSteps", () => {
  it("plans Thank you, Day 1, Day 5, Month 1, Month 6 from the delivery day", () => {
    const p = planSteps("2026-12-01", DEFAULT_STEPS, "2026-12-01");
    expect(p.map((s) => [s.key, s.dueOn, s.status])).toEqual([
      ["THANKS", "2026-12-01", "OPEN"],
      ["DAY1", "2026-12-02", "OPEN"],
      ["DAY5", "2026-12-06", "OPEN"],
      ["MONTH1", "2026-12-31", "OPEN"],
      ["MONTH6", "2027-05-30", "OPEN"],
    ]);
  });
  it("a delivery added late only keeps the steps still ahead (the last one due stays open)", () => {
    // 40 days old: Month 1 is due (Month 6 isn't) → Thank you, Day 1, Day 5 skipped.
    const p = planSteps("2026-11-01", DEFAULT_STEPS, "2026-12-11");
    expect(p.map((s) => s.status)).toEqual(["SKIPPED", "SKIPPED", "SKIPPED", "OPEN", "OPEN"]);
    // Delivered 3 days ago: Day 1 is due, nothing later → Thank you skipped, Day 1 open.
    expect(planSteps("2026-12-08", DEFAULT_STEPS, "2026-12-11").map((s) => s.status)).toEqual(["SKIPPED", "OPEN", "OPEN", "OPEN", "OPEN"]);
  });
  it("leaves out turned-off steps", () => {
    const cfg = DEFAULT_STEPS.map((s) => (s.key === "DAY5" ? { ...s, active: false } : s));
    expect(planSteps("2026-12-01", cfg, "2026-12-01").map((s) => s.key)).toEqual(["THANKS", "DAY1", "MONTH1", "MONTH6"]);
  });
});

describe("one message at a time", () => {
  const steps = [
    { id: "t", dueOn: "2026-12-01", status: "OPEN" as const },
    { id: "d1", dueOn: "2026-12-02", status: "OPEN" as const },
    { id: "d5", dueOn: "2026-12-06", status: "OPEN" as const },
  ];
  it("skips a step once the next one is due", () => {
    expect(missedStepIds(steps, "2026-12-01")).toEqual([]);
    expect(missedStepIds(steps, "2026-12-02")).toEqual(["t"]);
    expect(missedStepIds(steps, "2026-12-06")).toEqual(["t", "d1"]);
  });
  it("never skips because of a cancelled step, and finds the next open one", () => {
    expect(missedStepIds([{ id: "a", dueOn: "2026-12-01", status: "OPEN" }, { id: "b", dueOn: "2026-12-02", status: "CANCELLED" }], "2026-12-05")).toEqual([]);
    expect(nextOpenStep([{ dueOn: "2026-12-06", status: "OPEN" as const }, { dueOn: "2026-12-01", status: "DONE" as const }, { dueOn: "2026-12-02", status: "OPEN" as const }])?.dueOn).toBe("2026-12-02");
  });
});

describe("purchases and states", () => {
  it("only a newer purchase starts a new sequence", () => {
    expect(startsNewSequence("2026-12-10", null)).toBe(true);
    expect(startsNewSequence("2026-12-10", "2026-12-01")).toBe(true);
    expect(startsNewSequence("2026-12-01", "2026-12-01")).toBe(false);
    expect(startsNewSequence("2026-11-20", "2026-12-01")).toBe(false);
  });
  it("customer state and due text", () => {
    expect(sequenceState({ optedOutAt: null, nextDueOn: "2026-12-10" }, "2026-12-11")).toBe("OVERDUE");
    expect(sequenceState({ optedOutAt: null, nextDueOn: "2026-12-11" }, "2026-12-11")).toBe("DUE");
    expect(sequenceState({ optedOutAt: null, nextDueOn: "2026-12-20" }, "2026-12-11")).toBe("UPCOMING");
    expect(sequenceState({ optedOutAt: null, nextDueOn: null }, "2026-12-11")).toBe("DONE");
    expect(sequenceState({ optedOutAt: new Date(), nextDueOn: "2026-12-11" }, "2026-12-11")).toBe("STOPPED");
    expect(dueText("2026-12-09", "2026-12-11")).toBe("Overdue 2 days");
    expect(dueText("2026-12-11", "2026-12-11")).toBe("Due today");
    expect(dueText(addDays("2026-12-11", 30), "2026-12-11")).toBe("On 10 Jan");
  });
  it("validates step settings", () => {
    expect(stepConfigError(DEFAULT_STEPS)).toBeNull();
    expect(stepConfigError(DEFAULT_STEPS.map((s) => (s.key === "DAY5" ? { ...s, offsetDays: 1 } : s)))).toMatch(/after/);
    expect(stepConfigError(DEFAULT_STEPS.map((s) => ({ ...s, active: false })))).toMatch(/at least one/);
  });
});
