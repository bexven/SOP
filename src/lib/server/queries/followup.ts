import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { customerType, dhakaDate, isWithinContactPeriod } from "@/lib/domain/followup";
import { sequenceState, type SequenceState } from "@/lib/domain/followup-sequence";
import { db } from "../db";

const person = { select: { id: true, name: true, avatarColor: true, avatarAssetId: true } } as const;
export type FuPerson = { id: string; name: string; avatarColor: string; avatarAssetId: string | null };

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const iso = (d: Date | null) => (d ? d.toISOString() : null);

export type FuView = "all" | "due" | "overdue" | "upcoming" | "new" | "recurring" | "stopped";
export const FU_VIEWS: FuView[] = ["due", "overdue", "upcoming", "all", "new", "recurring", "stopped"];

export type FuFilters = {
  view: FuView;
  q?: string;
  from?: string;
  to?: string;
  type?: "new" | "recurring";
  employee?: string;
  /** Next step key (THANKS, DAY1…). */
  step?: string;
  page: number;
};

export const FU_PAGE_SIZE = 50;

const asDay = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

function viewWhere(view: FuView, today: string): Prisma.FollowupCustomerWhereInput {
  const t = asDay(today);
  switch (view) {
    case "due":
      return { optedOutAt: null, nextDueOn: { lte: t } };
    case "overdue":
      return { optedOutAt: null, nextDueOn: { lt: t } };
    case "upcoming":
      return { optedOutAt: null, nextDueOn: { gt: t } };
    case "new":
      return { orderCount: { lte: 1 } };
    case "recurring":
      return { orderCount: { gt: 1 } };
    case "stopped":
      return { optedOutAt: { not: null } };
    default:
      return {};
  }
}

function filterWhere(f: FuFilters, today: string): Prisma.FollowupCustomerWhereInput {
  const and: Prisma.FollowupCustomerWhereInput[] = [viewWhere(f.view, today)];
  const q = f.q?.trim();
  if (q) {
    const digits = q.replace(/\D/g, "");
    const or: Prisma.FollowupCustomerWhereInput[] = [
      { firstName: { contains: q, mode: "insensitive" } },
      { fullName: { contains: q, mode: "insensitive" } },
      { orders: { some: { productName: { contains: q, mode: "insensitive" } } } },
      { orders: { some: { orderRef: { equals: q.replace(/^#/, ""), mode: "insensitive" } } } },
    ];
    // 01712… matches the stored 8801712…: search the part after the leading 0.
    if (digits.length >= 4) or.push({ phone: { contains: digits.replace(/^0/, "") } });
    and.push({ OR: or });
  }
  if (f.from || f.to) {
    and.push({ orders: { some: { deliveredOn: { ...(f.from ? { gte: asDay(f.from) } : {}), ...(f.to ? { lte: asDay(f.to) } : {}) } } } });
  }
  if (f.type === "recurring") and.push({ orderCount: { gt: 1 } });
  if (f.type === "new") and.push({ orderCount: { lte: 1 } });
  if (f.employee) and.push({ lastContactById: f.employee });
  if (f.step) and.push({ nextStepKey: f.step });
  return { AND: and };
}

export type FuOrderDTO = { id: string; orderRef: string | null; productName: string; variation: string | null; brand: string | null; deliveredOn: string; status: string | null; pending: boolean };
export type FuStepDTO = { id: string; key: string; label: string; dueOn: string; templateId: string | null };

export type FuCustomerRow = {
  id: string;
  version: number;
  firstName: string;
  fullName: string | null;
  phone: string;
  type: "NEW" | "RECURRING";
  state: SequenceState;
  /** The step waiting now or next (null when the sequence is finished or stopped). */
  nextStep: FuStepDTO | null;
  /** Messaged within the last 30 days (shown so nobody messages twice by mistake). */
  recentlyContacted: boolean;
  latestPurchaseOn: string | null;
  orderCount: number;
  lastContactAt: string | null;
  lastContactBy: FuPerson | null;
  optedOutReason: string | null;
  /** Newest first. `pending` = part of the current follow-up sequence. */
  orders: FuOrderDTO[];
};

const rowInclude = {
  lastContactBy: person,
  steps: { where: { status: "OPEN" }, orderBy: { dueOn: "asc" }, take: 1, select: { id: true, key: true, dueOn: true, cycleId: true } },
  orders: {
    orderBy: [{ deliveredOn: "desc" }, { createdAt: "asc" }],
    take: 100,
    select: { id: true, orderRef: true, productName: true, variation: true, brand: true, deliveredOn: true, status: true, cycleId: true },
  },
} satisfies Prisma.FollowupCustomerInclude;

type RowSource = Prisma.FollowupCustomerGetPayload<{ include: typeof rowInclude }>;
type ConfigLite = { key: string; label: string; templateId: string | null };

export async function stepConfigList(): Promise<(ConfigLite & { offsetDays: number; order: number; active: boolean })[]> {
  return db.followupStepConfig.findMany({ orderBy: { order: "asc" }, select: { key: true, label: true, templateId: true, offsetDays: true, order: true, active: true } });
}

function toRow(c: RowSource, today: string, now: Date, configs: ConfigLite[]): FuCustomerRow {
  const open = c.steps[0];
  const cfg = open ? configs.find((k) => k.key === open.key) : undefined;
  const nextDueOn = day(c.nextDueOn);
  return {
    id: c.id,
    version: c.version,
    firstName: c.firstName,
    fullName: c.fullName,
    phone: c.phone,
    type: customerType(c.orderCount),
    state: sequenceState({ optedOutAt: c.optedOutAt, nextDueOn }, today),
    nextStep: open && !c.optedOutAt ? { id: open.id, key: open.key, label: cfg?.label ?? open.key, dueOn: day(open.dueOn)!, templateId: cfg?.templateId ?? null } : null,
    recentlyContacted: isWithinContactPeriod(c.lastContactAt, now),
    latestPurchaseOn: day(c.latestPurchaseOn),
    orderCount: c.orderCount,
    lastContactAt: iso(c.lastContactAt),
    lastContactBy: c.lastContactBy,
    optedOutReason: c.optedOutReason,
    orders: c.orders.map((o) => ({
      id: o.id,
      orderRef: o.orderRef,
      productName: o.productName,
      variation: o.variation,
      brand: o.brand,
      deliveredOn: day(o.deliveredOn)!,
      status: o.status,
      pending: Boolean(open && o.cycleId === open.cycleId),
    })),
  };
}

/** One page of customers (server-side filtering + paging; never the whole list). */
export async function listFollowupCustomers(f: FuFilters, now = new Date()) {
  const today = dhakaDate(now);
  const where = filterWhere(f, today);
  const orderBy: Prisma.FollowupCustomerOrderByWithRelationInput[] =
    f.view === "upcoming"
      ? [{ nextDueOn: "asc" }, { id: "asc" }]
      : f.view === "stopped"
        ? [{ optedOutAt: "desc" }, { id: "asc" }]
        : [{ latestPurchaseOn: { sort: "desc", nulls: "last" } }, { id: "asc" }];
  const [total, rows, configs] = await Promise.all([
    db.followupCustomer.count({ where }),
    db.followupCustomer.findMany({ where, orderBy, skip: (f.page - 1) * FU_PAGE_SIZE, take: FU_PAGE_SIZE, include: rowInclude }),
    stepConfigList(),
  ]);
  return { total, pages: Math.max(1, Math.ceil(total / FU_PAGE_SIZE)), rows: rows.map((c) => toRow(c, today, now, configs)) };
}

export async function followupCounts(now = new Date()) {
  const today = dhakaDate(now);
  const t = asDay(today);
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const startToday = new Date(`${today}T00:00:00+06:00`);
  const [counts, dueToday, sentToday, sentWeek, byStep] = await Promise.all([
    Promise.all(FU_VIEWS.map((v) => db.followupCustomer.count({ where: viewWhere(v, today) }))),
    db.followupCustomer.count({ where: { optedOutAt: null, nextDueOn: t } }),
    db.followupContact.count({ where: { contactedAt: { gte: startToday } } }),
    db.followupContact.count({ where: { contactedAt: { gte: weekAgo } } }),
    db.followupCustomer.groupBy({ by: ["nextStepKey"], where: { optedOutAt: null, nextDueOn: { lte: t } }, _count: { _all: true } }),
  ]);
  const v = Object.fromEntries(FU_VIEWS.map((k, i) => [k, counts[i]!])) as Record<FuView, number>;
  return { ...v, dueToday, sentToday, sentWeek, dueByStep: Object.fromEntries(byStep.map((b) => [b.nextStepKey ?? "", b._count._all])) as Record<string, number> };
}

/** People who can be picked in the "Contacted by" filter: anyone who recorded a contact. */
export async function followupEmployees(): Promise<FuPerson[]> {
  const ids = await db.followupContact.findMany({ distinct: ["employeeId"], select: { employeeId: true } });
  return db.user.findMany({ where: { id: { in: ids.map((i) => i.employeeId) } }, orderBy: { name: "asc" }, ...person });
}

export type FuContactDTO = {
  id: string;
  contactedAt: string;
  employee: FuPerson;
  templateName: string | null;
  /** Which step of the sequence (label), or null for an extra message. */
  stepLabel: string | null;
  message: string | null;
  note: string | null;
  products: string[];
  orderRefs: string[];
};

export type FuSequenceStepDTO = {
  id: string;
  key: string;
  label: string;
  dueOn: string;
  status: "OPEN" | "DONE" | "SKIPPED" | "CANCELLED";
  doneAt: string | null;
  reason: string | null;
  sentBy: string | null;
};

export async function getFollowupCustomer(id: string, now = new Date()) {
  const today = dhakaDate(now);
  const [c, configs] = await Promise.all([
    db.followupCustomer.findUnique({
      where: { id },
      include: {
        ...rowInclude,
        orders: { ...rowInclude.orders, take: 500 },
        contacts: { orderBy: [{ contactedAt: "desc" }, { id: "desc" }], include: { employee: person } },
        cycles: {
          where: { steps: { some: {} } },
          orderBy: [{ deliveredOn: { sort: "desc", nulls: "last" } }, { openedAt: "desc" }],
          take: 3,
          select: {
            id: true,
            deliveredOn: true,
            closedAt: true,
            steps: { orderBy: { dueOn: "asc" }, select: { id: true, key: true, dueOn: true, status: true, doneAt: true, reason: true, contact: { select: { employee: { select: { name: true } } } } } },
            orders: { select: { productName: true } },
          },
        },
      },
    }),
    stepConfigList(),
  ]);
  if (!c) return null;
  const label = (key: string | null) => (key ? (configs.find((k) => k.key === key)?.label ?? key) : null);
  const refs = new Map(c.orders.map((o) => [o.id, o.orderRef]));
  return {
    ...toRow(c, today, now, configs),
    email: c.email,
    phoneRaw: c.phoneRaw,
    firstPurchaseOn: day(c.firstPurchaseOn),
    productCount: c.productCount,
    optedOutAt: iso(c.optedOutAt),
    createdAt: c.createdAt.toISOString(),
    sequences: c.cycles.map((y) => ({
      id: y.id,
      deliveredOn: day(y.deliveredOn),
      ended: Boolean(y.closedAt),
      products: [...new Set(y.orders.map((o) => o.productName))],
      steps: y.steps.map(
        (st): FuSequenceStepDTO => ({
          id: st.id,
          key: st.key,
          label: label(st.key)!,
          dueOn: day(st.dueOn)!,
          status: st.status as FuSequenceStepDTO["status"],
          doneAt: iso(st.doneAt),
          reason: st.reason,
          sentBy: st.contact?.employee.name ?? null,
        }),
      ),
    })),
    contacts: c.contacts.map(
      (k): FuContactDTO => ({
        id: k.id,
        contactedAt: k.contactedAt.toISOString(),
        employee: k.employee,
        templateName: k.templateName,
        stepLabel: label(k.stepKey),
        message: k.message,
        note: k.note,
        products: k.products,
        orderRefs: [...new Set(k.orderIds.map((o) => refs.get(o)).filter((r): r is string => Boolean(r)))],
      }),
    ),
  };
}
export type FuCustomerDetail = NonNullable<Awaited<ReturnType<typeof getFollowupCustomer>>>;

export type FuTemplateDTO = { id: string; name: string; body: string; active: boolean; isDefault: boolean; updatedAt: string; uses: number };

export async function getTemplates(opts: { activeOnly?: boolean } = {}): Promise<FuTemplateDTO[]> {
  const list = await db.messageTemplate.findMany({
    where: opts.activeOnly ? { active: true } : {},
    orderBy: [{ isDefault: "desc" }, { active: "desc" }, { name: "asc" }],
    include: { _count: { select: { contacts: true } } },
  });
  return list.map((t) => ({ id: t.id, name: t.name, body: t.body, active: t.active, isDefault: t.isDefault, updatedAt: t.updatedAt.toISOString(), uses: t._count.contacts }));
}

export type FuImportDTO = {
  id: string;
  fileName: string;
  uploadedBy: FuPerson;
  status: "RUNNING" | "DONE" | "INCOMPLETE";
  startedAt: string;
  finishedAt: string | null;
  totalRows: number;
  imported: number;
  newCustomers: number;
  updatedCustomers: number;
  duplicates: number;
  invalidPhones: number;
  failed: number;
  newFollowups: number;
  notDelivered: number;
  source: string;
  failedKept: number;
};

export async function listImports(opts: { userId?: string; take?: number } = {}, now = new Date()): Promise<FuImportDTO[]> {
  const list = await db.followupImport.findMany({
    where: opts.userId ? { uploadedById: opts.userId } : {},
    orderBy: { startedAt: "desc" },
    take: opts.take ?? 100,
    include: { uploadedBy: person },
  });
  return list.map((i) => ({
    id: i.id,
    fileName: i.fileName,
    uploadedBy: i.uploadedBy,
    // An import left half-way (tab closed) for over an hour is shown as incomplete.
    status: i.status === "DONE" ? "DONE" : now.getTime() - i.startedAt.getTime() > 60 * 60 * 1000 ? "INCOMPLETE" : "RUNNING",
    startedAt: i.startedAt.toISOString(),
    finishedAt: iso(i.finishedAt),
    totalRows: i.totalRows,
    imported: i.imported,
    newCustomers: i.newCustomers,
    updatedCustomers: i.updatedCustomers,
    duplicates: i.duplicates,
    invalidPhones: i.invalidPhones,
    failed: i.failed,
    newFollowups: i.newFollowups,
    notDelivered: i.notDelivered,
    source: i.source,
    failedKept: Array.isArray(i.failedRows) ? i.failedRows.length : 0,
  }));
}

/** Team activity: contacts per employee in a date range (Dhaka days, inclusive). */
export async function contactActivity(from: string, to: string) {
  const range = { gte: new Date(`${from}T00:00:00+06:00`), lt: new Date(new Date(`${to}T00:00:00+06:00`).getTime() + 24 * 60 * 60 * 1000) };
  const [byEmployee, customers, total] = await Promise.all([
    db.followupContact.groupBy({ by: ["employeeId"], where: { contactedAt: range }, _count: { _all: true }, _max: { contactedAt: true } }),
    db.followupContact.findMany({ where: { contactedAt: range }, distinct: ["customerId"], select: { customerId: true } }),
    db.followupContact.count({ where: { contactedAt: range } }),
  ]);
  const people = await db.user.findMany({ where: { id: { in: byEmployee.map((b) => b.employeeId) } }, ...person });
  const byId = new Map(people.map((p) => [p.id, p]));
  return {
    total,
    customers: customers.length,
    rows: byEmployee
      .map((b) => ({ employee: byId.get(b.employeeId)!, contacts: b._count._all, last: iso(b._max.contactedAt) }))
      .filter((r) => r.employee)
      .sort((a, b) => b.contacts - a.contacts),
  };
}

/** Messages per step in a date range (for the team report). */
export async function contactsByStep(from: string, to: string) {
  const range = { gte: new Date(`${from}T00:00:00+06:00`), lt: new Date(new Date(`${to}T00:00:00+06:00`).getTime() + 86_400_000) };
  const [rows, configs] = await Promise.all([db.followupContact.groupBy({ by: ["stepKey"], where: { contactedAt: range }, _count: { _all: true } }), stepConfigList()]);
  return [...configs.map((k) => ({ key: k.key, label: k.label, count: rows.find((r) => r.stepKey === k.key)?._count._all ?? 0 })), { key: "", label: "Extra messages", count: rows.find((r) => !r.stepKey)?._count._all ?? 0 }];
}

export async function recentContacts(take = 8) {
  const list = await db.followupContact.findMany({
    orderBy: [{ contactedAt: "desc" }, { id: "desc" }],
    take,
    include: { employee: person, customer: { select: { id: true, firstName: true, phone: true } } },
  });
  const configs = await stepConfigList();
  return list.map((k) => ({
    id: k.id,
    contactedAt: k.contactedAt.toISOString(),
    employee: k.employee,
    customer: k.customer,
    products: k.products,
    templateName: k.templateName,
    stepLabel: k.stepKey ? (configs.find((c) => c.key === k.stepKey)?.label ?? k.stepKey) : null,
  }));
}
