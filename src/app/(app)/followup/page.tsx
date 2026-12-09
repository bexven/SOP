import type { Metadata } from "next";
import Link from "next/link";
import { AlertCircleIcon, ClockIcon, RefreshCwIcon, RepeatIcon, SendIcon, SparklesIcon, UsersIcon } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { UserAvatar } from "@/components/common/user-avatar";
import { CustomerTable } from "@/components/followup/customer-table";
import { agoText, momentText } from "@/components/followup/tags";
import { Button } from "@/components/ui/button";
import { dhakaDate } from "@/lib/domain/followup";
import { can } from "@/lib/domain/permissions";
import { requireCapability } from "@/lib/server/auth/current-user";
import { contactActivity, contactsByStep, followupCounts, getTemplates, listFollowupCustomers, listImports, recentContacts, stepConfigList } from "@/lib/server/queries/followup";
import { refreshFollowups } from "@/lib/server/services/followup";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "WhatsApp follow-up" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const isDay = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

export default async function FollowupDashboard({ searchParams }: PageProps<"/followup">) {
  const user = await requireCapability("followup.view");
  const sp = await searchParams;
  const now = new Date();
  const today = dhakaDate(now);
  const manage = can(user, "followup.manage");
  const toRaw = isDay(one(sp.to)) ?? today;
  const fromRaw = isDay(one(sp.from)) ?? dhakaDate(new Date(now.getTime() - 29 * 86_400_000));
  const [from, to] = fromRaw <= toRaw ? [fromRaw, toRaw] : [toRaw, fromRaw];

  await refreshFollowups(now);
  const [counts, due, templates, contacts, activity, byStep, steps, lastSync] = await Promise.all([
    followupCounts(now),
    listFollowupCustomers({ view: "due", page: 1 }, now),
    getTemplates({ activeOnly: true }),
    recentContacts(8),
    manage ? contactActivity(from, to) : null,
    manage ? contactsByStep(from, to) : null,
    stepConfigList(),
    listImports({ take: 1 }, now),
  ]);

  const tiles = [
    { label: "All customers", value: counts.all, icon: UsersIcon, tone: "bg-slate-100 text-slate-700", href: "/followup/customers?view=all" },
    { label: "New customers", value: counts.new, icon: SparklesIcon, tone: "bg-sky-50 text-sky-700", href: "/followup/customers?view=new", sub: "One order so far" },
    { label: "Due today", value: counts.dueToday, icon: ClockIcon, tone: "bg-amber-50 text-amber-700", href: "/followup/customers?view=due" },
    { label: "Overdue", value: counts.overdue, icon: AlertCircleIcon, tone: "bg-rose-50 text-rose-700", href: "/followup/customers?view=overdue" },
    { label: "Sent today", value: counts.sentToday, icon: SendIcon, tone: "bg-emerald-50 text-emerald-700", href: null, sub: `${counts.sentWeek} in the last 7 days` },
    { label: "Recurring customers", value: counts.recurring, icon: RepeatIcon, tone: "bg-violet-50 text-violet-700", href: "/followup/customers?view=recurring" },
  ];
  const sync = lastSync[0];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        title="WhatsApp follow-up"
        description="Each delivery gets a sequence: Thank you, Day 1, Day 5, Month 1 and Month 6. Send the message that's due, then confirm — that's what counts."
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

      <p className="-mt-3 text-meta font-normal text-slate-600">
        {sync ? (
          <>
            Last sync: <span className="font-medium text-slate-800">{momentText(sync.startedAt)}</span> by {sync.uploadedBy.name} · {sync.imported} new deliveries
          </>
        ) : (
          "Not synced yet — run the first sync to bring in delivered orders."
        )}
      </p>

      <section aria-label="Totals" className="-mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {tiles.map((t) => {
          const body = (
            <>
              <span className="flex items-center gap-2.5 text-meta text-slate-600">
                <span className={cn("grid size-8 place-items-center rounded-control", t.tone)}>
                  <t.icon className="size-4" aria-hidden />
                </span>
                {t.label}
              </span>
              <span className="num mt-3 block text-[22px] leading-none font-semibold tracking-tight text-slate-900">{t.value.toLocaleString()}</span>
              {t.sub ? <span className="mt-1.5 block text-meta font-normal text-slate-500">{t.sub}</span> : null}
            </>
          );
          const cls = "surface rounded-panel p-4 ring-1 ring-slate-900/[0.04] ring-inset";
          return t.href ? (
            <Link key={t.label} href={t.href} className={cn(cls, "raised transition-shadow focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none")}>
              {body}
            </Link>
          ) : (
            <div key={t.label} className={cls}>
              {body}
            </div>
          );
        })}
      </section>

      <section aria-labelledby="due-h" className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="due-h" className="text-section text-slate-900">
            Due now — newest deliveries first
          </h2>
          <span className="flex flex-wrap items-center gap-1.5" aria-label="Due by step">
            {steps
              .filter((s) => s.active)
              .map((s) => (
                <Link
                  key={s.key}
                  href={`/followup/customers?view=due&step=${s.key}`}
                  className="inline-flex items-baseline gap-1 rounded-control border border-[var(--line)] bg-white px-2 py-1 text-meta text-slate-700 hover:bg-hover"
                >
                  {s.label} <span className="num font-semibold text-slate-900">{counts.dueByStep[s.key] ?? 0}</span>
                </Link>
              ))}
          </span>
        </div>
        {due.rows.length ? (
          <>
            <CustomerTable rows={due.rows.slice(0, 10)} templates={templates} nowIso={now.toISOString()} today={today} canContact />
            {counts.due > 10 ? (
              <Link href="/followup/customers?view=due" className="text-meta text-primary underline underline-offset-2">
                All {counts.due.toLocaleString()} due messages
              </Link>
            ) : null}
          </>
        ) : (
          <p className="surface rounded-panel px-4 py-8 text-center text-body text-slate-600">
            No messages are due. {counts.all ? "The next ones show up here on their day, or after the next sync." : "Run the first sync to bring in delivered orders."}
          </p>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="recent-h" className="grid content-start gap-2">
          <h2 id="recent-h" className="text-section text-slate-900">
            Latest messages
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
                      <span className="text-meta text-indigo-700"> · {k.stepLabel ?? "Extra"}</span>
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
            <p className="surface rounded-panel px-4 py-6 text-center text-body text-slate-600">No messages recorded yet.</p>
          )}
        </section>

        {activity && byStep ? (
          <section aria-labelledby="team-h" className="grid content-start gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="team-h" className="text-section text-slate-900">
                Who sent what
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
                <span className="num font-semibold text-slate-900">{activity.total}</span> message{activity.total === 1 ? "" : "s"} · <span className="num font-semibold text-slate-900">{activity.customers}</span> customer{activity.customers === 1 ? "" : "s"}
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
                <p className="px-3 py-6 text-center text-body text-slate-600">No messages in these dates.</p>
              )}
              <p className="flex flex-wrap gap-x-3 gap-y-1 border-t border-[var(--line)] px-3 py-2 text-meta font-normal text-slate-600">
                {byStep.map((b) => (
                  <span key={b.key || "extra"}>
                    {b.label} <span className="num font-semibold text-slate-900">{b.count}</span>
                  </span>
                ))}
              </p>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
