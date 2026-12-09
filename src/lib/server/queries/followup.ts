import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { contactPeriodStart, customerType, followupStatus, isWithinContactPeriod, type FollowupStatus } from "@/lib/domain/followup";
import { db } from "../db";

const person = { select: { id: true, name: true, avatarColor: true, avatarAssetId: true } } as const;
export type FuPerson = { id: string; name: string; avatarColor: string; avatarAssetId: string | null };

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const iso = (d: Date | null) => (d ? d.toISOString() : null);

export type FuView = "all" | "pending" | "recent" | "recurring" | "expired";
export const FU_VIEWS: FuView[] = ["all", "pending", "recent", "recurring", "expired"];

export type FuFilters = {
  view: FuView;
  q?: string;
  from?: string;
  to?: string;
  type?: "new" | "recurring";
  employee?: string;
  page: number;
};

export const FU_PAGE_SIZE = 50;

function viewWhere(view: FuView, now: Date): Prisma.FollowupCustomerWhereInput {
  const start = contactPeriodStart(now);
  switch (view) {
    case "pending":
      return { pendingSince: { not: null } };
    case "recent":
      return { pendingSince: null, lastContactAt: { gt: start } };
    case "expired":
      return { pendingSince: null, lastContactAt: { lte: start } };
    case "recurring":
      return { orderCount: { gt: 1 } };
    default:
      return {};
  }
}

function filterWhere(f: FuFilters, now: Date): Prisma.FollowupCustomerWhereInput {
  const and: Prisma.FollowupCustomerWhereInput[] = [viewWhere(f.view, now)];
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
    and.push({
      orders: {
        some: {
          deliveredOn: {
            ...(f.from ? { gte: new Date(`${f.from}T00:00:00Z`) } : {}),
            ...(f.to ? { lte: new Date(`${f.to}T00:00:00Z`) } : {}),
          },
        },
      },
    });
  }
  if (f.type === "recurring") and.push({ orderCount: { gt: 1 } });
  if (f.type === "new") and.push({ orderCount: { lte: 1 } });
  if (f.employee) and.push({ lastContactById: f.employee });
  return { AND: and };
}

export type FuOrderDTO = { id: string; orderRef: string | null; productName: string; variation: string | null; deliveredOn: string; status: string | null; pending: boolean };

export type FuCustomerRow = {
  id: string;
  version: number;
  firstName: string;
  fullName: string | null;
  phone: string;
  type: "NEW" | "RECURRING";
  status: FollowupStatus;
  /** Contacted within the last 30 days (shown on pending customers so nobody messages twice). */
  recentlyContacted: boolean;
  latestPurchaseOn: string | null;
  orderCount: number;
  lastContactAt: string | null;
  lastContactBy: FuPerson | null;
  /** Newest first. `pending` = part of the open follow-up. */
  orders: FuOrderDTO[];
};

const rowInclude = {
  lastContactBy: person,
  orders: {
    orderBy: [{ deliveredOn: "desc" }, { createdAt: "asc" }],
    take: 100,
    select: { id: true, orderRef: true, productName: true, variation: true, deliveredOn: true, status: true, cycle: { select: { closedAt: true } } },
  },
} satisfies Prisma.FollowupCustomerInclude;

type RowSource = Prisma.FollowupCustomerGetPayload<{ include: typeof rowInclude }>;

function toRow(c: RowSource, now: Date): FuCustomerRow {
  return {
    id: c.id,
    version: c.version,
    firstName: c.firstName,
    fullName: c.fullName,
    phone: c.phone,
    type: customerType(c.orderCount),
    status: followupStatus(c, now),
    recentlyContacted: isWithinContactPeriod(c.lastContactAt, now),
    latestPurchaseOn: day(c.latestPurchaseOn),
    orderCount: c.orderCount,
    lastContactAt: iso(c.lastContactAt),
    lastContactBy: c.lastContactBy,
    orders: c.orders.map((o) => ({
      id: o.id,
      orderRef: o.orderRef,
      productName: o.productName,
      variation: o.variation,
      deliveredOn: day(o.deliveredOn)!,
      status: o.status,
      pending: Boolean(c.pendingSince && o.cycle && !o.cycle.closedAt),
    })),
  };
}

/** One page of customers (server-side filtering + paging; never the whole list). */
export async function listFollowupCustomers(f: FuFilters, now = new Date()) {
  const where = filterWhere(f, now);
  const byContact = f.view === "recent" || f.view === "expired";
  const orderBy: Prisma.FollowupCustomerOrderByWithRelationInput[] = byContact
    ? [{ lastContactAt: "desc" }, { id: "asc" }]
    : [{ latestPurchaseOn: { sort: "desc", nulls: "last" } }, { pendingSince: { sort: "desc", nulls: "last" } }, { id: "asc" }];
  const [total, rows] = await Promise.all([
    db.followupCustomer.count({ where }),
    db.followupCustomer.findMany({ where, orderBy, skip: (f.page - 1) * FU_PAGE_SIZE, take: FU_PAGE_SIZE, include: rowInclude }),
  ]);
  return { total, pages: Math.max(1, Math.ceil(total / FU_PAGE_SIZE)), rows: rows.map((c) => toRow(c, now)) };
}

export async function followupCounts(now = new Date()) {
  const [all, pending, recent, recurring, expired] = await Promise.all(FU_VIEWS.map((v) => db.followupCustomer.count({ where: viewWhere(v, now) })));
  return { all: all!, pending: pending!, recent: recent!, recurring: recurring!, expired: expired! };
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
  message: string | null;
  note: string | null;
  products: string[];
  orderRefs: string[];
  /** Is this the contact whose 30-day period is running now? */
  active: boolean;
};

export async function getFollowupCustomer(id: string, now = new Date()) {
  const c = await db.followupCustomer.findUnique({
    where: { id },
    include: {
      ...rowInclude,
      orders: { ...rowInclude.orders, take: 500 },
      contacts: { orderBy: [{ contactedAt: "desc" }, { id: "desc" }], include: { employee: person } },
    },
  });
  if (!c) return null;
  const refs = new Map(c.orders.map((o) => [o.id, o.orderRef]));
  const latestId = c.contacts[0]?.id;
  return {
    ...toRow(c, now),
    email: c.email,
    phoneRaw: c.phoneRaw,
    firstPurchaseOn: day(c.firstPurchaseOn),
    productCount: c.productCount,
    createdAt: c.createdAt.toISOString(),
    contacts: c.contacts.map(
      (k): FuContactDTO => ({
        id: k.id,
        contactedAt: k.contactedAt.toISOString(),
        employee: k.employee,
        templateName: k.templateName,
        message: k.message,
        note: k.note,
        products: k.products,
        orderRefs: [...new Set(k.orderIds.map((o) => refs.get(o)).filter((r): r is string => Boolean(r)))],
        active: k.id === latestId && isWithinContactPeriod(k.contactedAt, now),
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

export async function recentContacts(take = 8) {
  const list = await db.followupContact.findMany({
    orderBy: [{ contactedAt: "desc" }, { id: "desc" }],
    take,
    include: { employee: person, customer: { select: { id: true, firstName: true, phone: true } } },
  });
  return list.map((k) => ({ id: k.id, contactedAt: k.contactedAt.toISOString(), employee: k.employee, customer: k.customer, products: k.products, templateName: k.templateName }));
}
