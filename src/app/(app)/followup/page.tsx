import type { Metadata } from "next";
import Link from "next/link";
import { CheckIcon, ClockIcon, HistoryIcon, RepeatIcon, UploadIcon, UsersIcon } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { UserAvatar } from "@/components/common/user-avatar";
import { CustomerTable } from "@/components/followup/customer-table";
import { agoText, momentText } from "@/components/followup/tags";
import { Button } from "@/components/ui/button";
import { dhakaDate } from "@/lib/domain/followup";
import { can } from "@/lib/domain/permissions";
import { requireCapability } from "@/lib/server/auth/current-user";
import { contactActivity, followupCounts, getTemplates, listFollowupCustomers, listImports, recentContacts } from "@/lib/server/queries/followup";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "WhatsApp follow-up" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const isDay = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

export default async function FollowupDashboard({ searchParams }: PageProps<"/followup">) {
  const user = await requireCapability("followup.view");
  const sp = await searchParams;
  const now = new Date();
  const manage = can(user, "followup.manage");
  const to = isDay(one(sp.to)) ?? dhakaDate(now);
  const from = isDay(one(sp.from)) ?? dhakaDate(new Date(now.getTime() - 29 * 86_400_000));

  const [counts, pending, templates, contacts, activity, imports] = await Promise.all([
    followupCounts(now),
    listFollowupCustomers({ view: "pending", page: 1 }, now),
    getTemplates({ activeOnly: true }),
    recentContacts(8),
    manage ? contactActivity(from <= to ? from : to, from <= to ? to : from) : null,
    manage || can(user, "followup.import") ? listImports(manage ? { take: 3 } : { userId: user.id, take: 3 }, now) : [],
  ]);

  const tiles = [
    { label: "Total customers", value: counts.all, icon: UsersIcon, tone: "bg-slate-100 text-slate-700", href: "/followup/customers?view=all" },
    { label: "Pending follow-ups", value: counts.pending, icon: ClockIcon, tone: "bg-amber-50 text-amber-700", href: "/followup/customers?view=pending" },
    { label: "Recently contacted", value: counts.recent, icon: CheckIcon, tone: "bg-emerald-50 text-emerald-700", href: "/followup/customers?view=recent", sub: "Last 30 days" },
    { label: "Recurring customers", value: counts.recurring, icon: RepeatIcon, tone: "bg-violet-50 text-violet-700", href: "/followup/customers?view=recurring" },
    { label: "Expired follow-ups", value: counts.expired, icon: HistoryIcon, tone: "bg-slate-100 text-slate-700", href: "/followup/customers?view=expired", sub: "30 days passed" },
  ];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        title="WhatsApp follow-up"
        description="Message customers after delivery. Open WhatsApp from a customer, send it yourself, then confirm — that's what counts as contacted."
        actions={
          can(user, "followup.import") ? (
            <Button asChild variant="outline">
              <Link href="/followup/imports/new">
                <UploadIcon /> Import CSV
              </Link>
            </Button>
          ) : null
        }
      />

      <section aria-label="Totals" className="-mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map((t) => (
          <Link key={t.label} href={t.href} className="surface raised rounded-panel p-4 ring-1 ring-slate-900/[0.04] transition-shadow ring-inset focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <span className="flex items-center gap-2.5 text-meta text-slate-600">
              <span className={cn("grid size-8 place-items-center rounded-control", t.tone)}>
                <t.icon className="size-4" aria-hidden />
              </span>
              {t.label}
            </span>
            <span className="num mt-3 block text-[22px] leading-none font-semibold tracking-tight text-slate-900">{t.value.toLocaleString()}</span>
            {t.sub ? <span className="mt-1.5 block text-meta font-normal text-slate-500">{t.sub}</span> : null}
          </Link>
        ))}
      </section>

      <section aria-labelledby="pending-h" className="grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 id="pending-h" className="text-section text-slate-900">
            Pending — newest deliveries first
          </h2>
          {counts.pending > 10 ? (
            <Link href="/followup/customers?view=pending" className="text-meta text-primary hover:underline">
              All {counts.pending.toLocaleString()} pending →
            </Link>
          ) : null}
        </div>
        {pending.rows.length ? (
          <CustomerTable rows={pending.rows.slice(0, 10)} templates={templates} nowIso={now.toISOString()} canContact />
        ) : (
          <p className="surface rounded-panel px-4 py-8 text-center text-body text-slate-600">
            Nobody is waiting for a message. {counts.all ? "New deliveries appear here after the next import." : "Import a delivered-orders CSV to get started."}
          </p>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="recent-h" className="grid content-start gap-2">
          <h2 id="recent-h" className="text-section text-slate-900">
            Latest contacts
          </h2>
          {contacts.length ? (
            <ul className="surface divide-y divide-[var(--line)] rounded-panel">
              {contacts.map((k) => (
                <li key={k.id} className="flex items-center gap-2.5 px-3 py-2 text-body">
                  <UserAvatar name={k.employee.name} color={k.employee.avatarColor} imageId={k.employee.avatarAssetId} size="xs" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      <span className="text-slate-600">{k.employee.name} → </span>
                      <Link href={`/followup/customers/${k.customer.id}`} className="font-medium text-slate-900 hover:text-primary hover:underline">
                        {k.customer.firstName}
                      </Link>
                    </span>
                    <span className="block truncate text-meta font-normal text-slate-500">{k.products.join(", ") || k.templateName || "—"}</span>
                  </span>
                  <span className="num shrink-0 text-meta font-normal text-slate-500" title={momentText(k.contactedAt)}>
                    {agoText(k.contactedAt, now)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="surface rounded-panel px-4 py-6 text-center text-body text-slate-600">No contacts recorded yet.</p>
          )}
        </section>

        {activity ? (
          <section aria-labelledby="team-h" className="grid content-start gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="team-h" className="text-section text-slate-900">
                Team activity
              </h2>
              <form className="flex items-center gap-1.5 text-meta text-slate-600" action="/followup">
                <input type="date" name="from" defaultValue={from} aria-label="From" className="h-8 rounded-control border border-[var(--line)] bg-white px-2 text-meta" />
                to
                <input type="date" name="to" defaultValue={to} aria-label="To" className="h-8 rounded-control border border-[var(--line)] bg-white px-2 text-meta" />
                <Button type="submit" size="sm" variant="outline">
                  Show
                </Button>
              </form>
            </div>
            <div className="surface rounded-panel">
              <p className="border-b border-[var(--line)] px-3 py-2 text-meta text-slate-600">
                <span className="num font-semibold text-slate-900">{activity.total}</span> contacts · <span className="num font-semibold text-slate-900">{activity.customers}</span> customers · pending now{" "}
                <span className="num font-semibold text-slate-900">{counts.pending}</span>
              </p>
              {activity.rows.length ? (
                <ul className="divide-y divide-[var(--line)]">
                  {activity.rows.map((r) => (
                    <li key={r.employee.id} className="flex items-center gap-2.5 px-3 py-2 text-body">
                      <UserAvatar name={r.employee.name} color={r.employee.avatarColor} imageId={r.employee.avatarAssetId} size="xs" />
                      <span className="flex-1 text-slate-900">{r.employee.name}</span>
                      <span className="num font-semibold text-slate-900">{r.contacts}</span>
                      <span className="w-28 text-right text-meta font-normal text-slate-500">{r.last ? `last ${agoText(r.last, now)}` : ""}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-3 py-6 text-center text-body text-slate-600">No contacts in these dates.</p>
              )}
            </div>
          </section>
        ) : null}
      </div>

      {imports.length ? (
        <p className="text-meta font-normal text-slate-500">
          Last import: {imports[0]!.fileName} by {imports[0]!.uploadedBy.name}, {momentText(imports[0]!.startedAt)} ·{" "}
          <Link href="/followup/imports" className="text-primary underline underline-offset-2">
            Import history
          </Link>
        </p>
      ) : null}
    </div>
  );
}
