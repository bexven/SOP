import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CheckIcon, CircleDashedIcon, ListOrderedIcon, MessageSquareTextIcon, PackageIcon, SkipForwardIcon, XIcon } from "lucide-react";
import { BackLink } from "@/components/common/back-link";
import { UserAvatar } from "@/components/common/user-avatar";
import { CustomerMenu } from "@/components/followup/customer-menu";
import { MessageButton } from "@/components/followup/message-button";
import { agoText, dayText, momentText, NextStep, RecurringTag, SequenceStateTag } from "@/components/followup/tags";
import { dhakaDate, formatPhone } from "@/lib/domain/followup";
import { dueText } from "@/lib/domain/followup-sequence";
import { requireCapability } from "@/lib/server/auth/current-user";
import { getFollowupCustomer, getTemplates } from "@/lib/server/queries/followup";
import { refreshFollowups } from "@/lib/server/services/followup";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Customer" };

const STEP_ICON = { DONE: CheckIcon, OPEN: CircleDashedIcon, SKIPPED: SkipForwardIcon, CANCELLED: XIcon } as const;

export default async function FollowupCustomerPage({ params }: PageProps<"/followup/customers/[id]">) {
  await requireCapability("followup.view");
  const { id } = await params;
  const now = new Date();
  const today = dhakaDate(now);
  await refreshFollowups(now);
  const [c, templates] = await Promise.all([getFollowupCustomer(id, now), getTemplates({ activeOnly: true })]);
  if (!c) notFound();
  const facts: [string, React.ReactNode][] = [
    ["WhatsApp", <span key="p" className="num">{formatPhone(c.phone)}</span>],
    ["Customer type", c.type === "RECURRING" ? <RecurringTag key="t" /> : "New"],
    ["First purchase", dayText(c.firstPurchaseOn)],
    ["Latest purchase", dayText(c.latestPurchaseOn)],
    ["Orders", <span key="o" className="num">{c.orderCount} ({c.productCount} product{c.productCount === 1 ? "" : "s"})</span>],
    ["Next message", c.state === "STOPPED" ? `Stopped — ${c.optedOutReason ?? ""}` : <NextStep key="n" step={c.nextStep} today={today} />],
  ];
  if (c.email) facts.push(["Email", c.email]);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <BackLink fallback="/followup/customers" />
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-page text-slate-900">{c.fullName ?? c.firstName}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-meta font-normal text-slate-600">
            <SequenceStateTag state={c.state} />
            {c.lastContactAt ? (
              <span>
                Last message {agoText(c.lastContactAt, now)}
                {c.lastContactBy ? ` by ${c.lastContactBy.name}` : ""}
              </span>
            ) : (
              <span className="font-semibold text-indigo-700">Never messaged</span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CustomerMenu customer={c} variant="buttons" />
          <MessageButton customer={c} templates={templates} nowIso={now.toISOString()} today={today} />
        </div>
      </header>

      <dl className="surface grid grid-cols-2 gap-x-6 gap-y-3 rounded-panel p-4 sm:grid-cols-3 lg:grid-cols-4">
        {facts.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-meta font-normal text-slate-500">{k}</dt>
            <dd className="mt-0.5 truncate text-body text-slate-900">{v}</dd>
          </div>
        ))}
      </dl>

      <section aria-labelledby="seq-h" className="grid gap-2">
        <h2 id="seq-h" className="flex items-center gap-2 text-section text-slate-900">
          <ListOrderedIcon className="size-4 text-slate-500" aria-hidden /> Follow-up sequence
        </h2>
        {c.sequences.length === 0 ? (
          <p className="surface rounded-panel px-4 py-6 text-center text-body text-slate-600">No sequence yet — it starts with this customer&apos;s next delivery.</p>
        ) : (
          c.sequences.map((sq, i) => (
            <div key={sq.id} className={cn("surface rounded-panel p-3.5", i > 0 && "bg-slate-50")}>
              <p className="mb-2 text-meta text-slate-600">
                {i === 0 ? "Current" : "Earlier"} · delivered {dayText(sq.deliveredOn)} · {sq.products.join(", ") || "—"}
                {sq.ended ? " · ended" : ""}
              </p>
              <ol className="grid gap-1.5 sm:grid-cols-5">
                {sq.steps.map((st) => {
                  const Icon = STEP_ICON[st.status];
                  const tone =
                    st.status === "DONE" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : st.status === "OPEN" ? (st.dueOn <= today ? "border-amber-300 bg-amber-50 text-amber-900" : "border-[var(--line)] bg-white text-slate-800") : "border-[var(--line)] bg-slate-50 text-slate-600";
                  return (
                    <li key={st.id} className={cn("rounded-control border px-2.5 py-2", tone)}>
                      <span className="flex items-center gap-1.5 text-body font-medium">
                        <Icon className="size-3.5 shrink-0" aria-hidden /> {st.label}
                      </span>
                      <span className="block text-meta font-normal">
                        {st.status === "DONE"
                          ? `Sent ${st.doneAt ? momentText(st.doneAt) : ""}${st.sentBy ? ` · ${st.sentBy}` : ""}`
                          : st.status === "OPEN"
                            ? `${dueText(st.dueOn, today)} (${dayText(st.dueOn)})`
                            : `${st.status === "SKIPPED" ? "Skipped" : "Cancelled"}${st.reason ? ` — ${st.reason}` : ""}`}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))
        )}
      </section>

      <section aria-labelledby="orders-h" className="grid gap-2">
        <h2 id="orders-h" className="flex items-center gap-2 text-section text-slate-900">
          <PackageIcon className="size-4 text-slate-500" aria-hidden /> Purchase history <span className="num text-meta font-normal text-slate-500">{c.orders.length}</span>
        </h2>
        <div className="surface overflow-hidden rounded-panel">
          <div className="hidden grid-cols-[8rem_minmax(0,1fr)_10rem_9rem] gap-3 border-b border-[var(--line)] bg-slate-50/70 px-3 py-2 text-meta text-slate-600 sm:grid">
            <span>Delivered</span>
            <span>Product</span>
            <span>Order / consignment</span>
            <span>Follow-up</span>
          </div>
          <ul className="divide-y divide-[var(--line)]">
            {c.orders.map((o) => (
              <li key={o.id} className="grid gap-x-3 gap-y-0.5 px-3 py-2 text-body sm:grid-cols-[8rem_minmax(0,1fr)_10rem_9rem]">
                <span className="num text-slate-700">{dayText(o.deliveredOn)}</span>
                <span className="min-w-0 text-slate-900">
                  {o.productName}
                  {o.variation ? <span className="text-slate-500"> · {o.variation}</span> : null}
                  {o.brand ? <span className="text-meta font-normal text-slate-500"> · {o.brand}</span> : null}
                  {o.status ? <span className="text-meta font-normal text-slate-500"> · {o.status}</span> : null}
                </span>
                <span className="num truncate text-slate-600">{o.orderRef ? `#${o.orderRef}` : "—"}</span>
                <span className={o.pending ? "text-meta font-semibold text-indigo-700" : "text-meta font-normal text-slate-500"}>{o.pending ? "Current follow-up" : "History"}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="contacts-h" className="grid gap-2">
        <h2 id="contacts-h" className="flex items-center gap-2 text-section text-slate-900">
          <MessageSquareTextIcon className="size-4 text-slate-500" aria-hidden /> Messages sent <span className="num text-meta font-normal text-slate-500">{c.contacts.length}</span>
        </h2>
        {c.contacts.length === 0 ? (
          <p className="surface rounded-panel px-4 py-6 text-center text-body text-slate-600">No messages recorded yet. Use Message customer, send it on WhatsApp, then confirm — it will be listed here.</p>
        ) : (
          <ol className="grid gap-2">
            {c.contacts.map((k) => (
              <li key={k.id} className="surface grid gap-2 rounded-panel p-3.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-slate-600">
                  <UserAvatar name={k.employee.name} color={k.employee.avatarColor} imageId={k.employee.avatarAssetId} size="xs" />
                  <span className="font-semibold text-slate-900">{k.employee.name}</span>
                  <span className="num">{momentText(k.contactedAt)}</span>
                  <span className="rounded-[5px] bg-indigo-50 px-1.5 text-indigo-700 ring-1 ring-indigo-100 ring-inset">{k.stepLabel ?? "Extra message"}</span>
                  <span>· {k.templateName ? `Template: ${k.templateName}` : "No template"}</span>
                </div>
                {k.products.length ? (
                  <p className="text-meta font-normal text-slate-600">
                    About: {k.products.join(", ")}
                    {k.orderRefs.length ? ` · ${k.orderRefs.map((r) => `#${r}`).join(", ")}` : ""}
                  </p>
                ) : null}
                {k.message ? <p className="rounded-control bg-slate-50 px-3 py-2 text-body whitespace-pre-line text-slate-800">{k.message}</p> : null}
                {k.note ? <p className="text-meta font-normal text-slate-500">{k.note}</p> : null}
              </li>
            ))}
          </ol>
        )}
        <p className="text-meta font-normal text-slate-500">Recorded when an employee confirmed they sent the message. WhatsApp delivery and read status aren&apos;t known to this tool.</p>
      </section>
    </div>
  );
}
