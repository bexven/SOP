import type { Metadata } from "next";
import Link from "next/link";
import { AlertCircleIcon, BanIcon, CalendarIcon, ChevronLeftIcon, ChevronRightIcon, ClockIcon, ContactIcon, RefreshCwIcon, RepeatIcon, SparklesIcon, UsersIcon } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { ViewTabs } from "@/components/common/list-view";
import { PageHeader } from "@/components/common/page-header";
import { CustomerFilters } from "@/components/followup/customer-filters";
import { CustomerTable } from "@/components/followup/customer-table";
import { Button } from "@/components/ui/button";
import { dhakaDate } from "@/lib/domain/followup";
import { can } from "@/lib/domain/permissions";
import { requireCapability } from "@/lib/server/auth/current-user";
import { FU_PAGE_SIZE, FU_VIEWS, followupCounts, followupEmployees, getTemplates, listFollowupCustomers, stepConfigList, type FuFilters, type FuView } from "@/lib/server/queries/followup";
import { refreshFollowups } from "@/lib/server/services/followup";

export const metadata: Metadata = { title: "Follow-up customers" };

const VIEW_LABEL: Record<FuView, { label: string; icon: typeof UsersIcon; empty: string }> = {
  due: { label: "Due now", icon: ClockIcon, empty: "No messages are due. New deliveries from the next sync show up here." },
  overdue: { label: "Overdue", icon: AlertCircleIcon, empty: "Nothing is overdue — every due message was sent." },
  upcoming: { label: "Scheduled", icon: CalendarIcon, empty: "Customers whose next message is on a later day show up here." },
  all: { label: "All customers", icon: UsersIcon, empty: "Customers appear here after the first sync or CSV import." },
  new: { label: "New customers", icon: SparklesIcon, empty: "Customers with one order show up here." },
  recurring: { label: "Recurring", icon: RepeatIcon, empty: "Customers with more than one order show up here." },
  stopped: { label: "Stopped", icon: BanIcon, empty: "Customers whose follow-ups were stopped show up here." },
};

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const isDay = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

export default async function FollowupCustomersPage({ searchParams }: PageProps<"/followup/customers">) {
  const user = await requireCapability("followup.view");
  const sp = await searchParams;
  const view = (FU_VIEWS as string[]).includes(one(sp.view) ?? "") ? (one(sp.view) as FuView) : "due";
  const type = one(sp.type);
  const filters: FuFilters = {
    view,
    q: one(sp.q)?.slice(0, 100),
    from: isDay(one(sp.from)),
    to: isDay(one(sp.to)),
    type: type === "new" || type === "recurring" ? type : undefined,
    employee: one(sp.employee)?.slice(0, 64),
    step: one(sp.step)?.slice(0, 20),
    page: Math.max(1, Math.min(10_000, Number.parseInt(one(sp.page) ?? "1", 10) || 1)),
  };
  const now = new Date();
  await refreshFollowups(now);
  const [list, counts, employees, templates, steps] = await Promise.all([
    listFollowupCustomers(filters, now),
    followupCounts(now),
    followupEmployees(),
    getTemplates({ activeOnly: true }),
    stepConfigList(),
  ]);

  const keep = new URLSearchParams();
  for (const k of ["q", "from", "to", "type", "employee", "step"] as const) {
    const v = one(sp[k]);
    if (v) keep.set(k, v);
  }
  const href = (v: FuView, page = 1) => {
    const p = new URLSearchParams(keep);
    p.set("view", v);
    if (page > 1) p.set("page", String(page));
    return `/followup/customers?${p.toString()}`;
  };
  const from = (filters.page - 1) * FU_PAGE_SIZE + 1;

  return (
    <>
      <PageHeader
        title="Customers"
        description="One customer per WhatsApp number, newest deliveries first. Message opens WhatsApp Web with the step's template; confirm once you've sent it."
        actions={
          can(user, "followup.import") ? (
            <Button asChild variant="outline">
              <Link href="/followup/sync">
                <RefreshCwIcon /> Sync
              </Link>
            </Button>
          ) : null
        }
      />
      <ViewTabs
        label="Follow-up views"
        tabs={FU_VIEWS.map((v) => ({ key: v, label: VIEW_LABEL[v].label, href: href(v), icon: VIEW_LABEL[v].icon, current: v === view, count: counts[v] }))}
      />
      <CustomerFilters employees={employees} steps={steps.filter((s) => s.active).map((s) => ({ key: s.key, label: s.label }))} />

      {list.rows.length === 0 ? (
        <EmptyState
          icon={ContactIcon}
          title={keep.size ? "No customers match these filters" : `No customers here`}
          description={keep.size ? "Try another search, or clear the filters." : VIEW_LABEL[view].empty}
        />
      ) : (
        <>
          <CustomerTable rows={list.rows} templates={templates} nowIso={now.toISOString()} today={dhakaDate(now)} canContact />
          <nav aria-label="Pages" className="mt-3 flex items-center justify-between gap-2 text-meta text-slate-600">
            <span className="num">
              {from}–{from + list.rows.length - 1} of {list.total}
            </span>
            {list.pages > 1 ? (
              <span className="flex items-center gap-1.5">
                {filters.page > 1 ? (
                  <Button asChild variant="outline" size="sm">
                    <Link href={href(view, filters.page - 1)} scroll={false}>
                      <ChevronLeftIcon /> Previous
                    </Link>
                  </Button>
                ) : null}
                <span className="num px-1">
                  Page {filters.page} of {list.pages}
                </span>
                {filters.page < list.pages ? (
                  <Button asChild variant="outline" size="sm">
                    <Link href={href(view, filters.page + 1)} scroll={false}>
                      Next <ChevronRightIcon />
                    </Link>
                  </Button>
                ) : null}
              </span>
            ) : null}
          </nav>
        </>
      )}
    </>
  );
}
