import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MessageSquareTextIcon, PackageIcon } from "lucide-react";
import { BackLink } from "@/components/common/back-link";
import { UserAvatar } from "@/components/common/user-avatar";
import { MessageButton } from "@/components/followup/message-button";
import { agoText, dayText, FollowupStatusTag, momentText, RecurringTag } from "@/components/followup/tags";
import { contactExpiresAt, formatPhone } from "@/lib/domain/followup";
import { requireCapability } from "@/lib/server/auth/current-user";
import { getFollowupCustomer, getTemplates } from "@/lib/server/queries/followup";

export const metadata: Metadata = { title: "Customer" };

export default async function FollowupCustomerPage({ params }: PageProps<"/followup/customers/[id]">) {
  await requireCapability("followup.view");
  const { id } = await params;
  const now = new Date();
  const [c, templates] = await Promise.all([getFollowupCustomer(id, now), getTemplates({ activeOnly: true })]);
  if (!c) notFound();
  const facts: [string, React.ReactNode][] = [
    ["WhatsApp", <span key="p" className="num">{formatPhone(c.phone)}</span>],
    ["Customer type", c.type === "RECURRING" ? <RecurringTag key="t" /> : "New"],
    ["First purchase", dayText(c.firstPurchaseOn)],
    ["Latest purchase", dayText(c.latestPurchaseOn)],
    ["Orders", <span key="o" className="num">{c.orderCount} ({c.productCount} product{c.productCount === 1 ? "" : "s"})</span>],
    [
      "Contact period",
      c.lastContactAt
        ? c.recentlyContacted
          ? `Until ${dayText(contactExpiresAt(new Date(c.lastContactAt)).toISOString().slice(0, 10))}`
          : "Expired"
        : "Never contacted",
    ],
  ];
  if (c.email) facts.push(["Email", c.email]);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <BackLink fallback="/followup/customers" />
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-page text-slate-900">{c.fullName ?? c.firstName}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-meta font-normal text-slate-600">
            <FollowupStatusTag status={c.status} />
            {c.lastContactAt ? (
              <span>
                Last contacted {agoText(c.lastContactAt, now)}
                {c.lastContactBy ? ` by ${c.lastContactBy.name}` : ""}
              </span>
            ) : (
              <span className="font-semibold text-indigo-700">Never contacted</span>
            )}
            {c.status === "PENDING" && c.recentlyContacted ? <span className="text-amber-800">· new purchase since the last message</span> : null}
          </p>
        </div>
        <MessageButton customer={c} templates={templates} nowIso={now.toISOString()} />
      </header>

      <dl className="surface grid grid-cols-2 gap-x-6 gap-y-3 rounded-panel p-4 sm:grid-cols-3 lg:grid-cols-4">
        {facts.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-meta font-normal text-slate-500">{k}</dt>
            <dd className="mt-0.5 truncate text-body text-slate-900">{v}</dd>
          </div>
        ))}
      </dl>

      <section aria-labelledby="orders-h" className="grid gap-2">
        <h2 id="orders-h" className="flex items-center gap-2 text-section text-slate-900">
          <PackageIcon className="size-4 text-slate-500" aria-hidden /> Purchase history <span className="num text-meta font-normal text-slate-500">{c.orders.length}</span>
        </h2>
        <div className="surface overflow-hidden rounded-panel">
          <div className="hidden grid-cols-[8rem_minmax(0,1fr)_9rem_8rem] gap-3 border-b border-[var(--line)] bg-slate-50/70 px-3 py-2 text-meta text-slate-600 sm:grid">
            <span>Delivered</span>
            <span>Product</span>
            <span>Order ID</span>
            <span>Follow-up</span>
          </div>
          <ul className="divide-y divide-[var(--line)]">
            {c.orders.map((o) => (
              <li key={o.id} className="grid gap-x-3 gap-y-0.5 px-3 py-2 text-body sm:grid-cols-[8rem_minmax(0,1fr)_9rem_8rem]">
                <span className="num text-slate-700">{dayText(o.deliveredOn)}</span>
                <span className="min-w-0 text-slate-900">
                  {o.productName}
                  {o.variation ? <span className="text-slate-500"> · {o.variation}</span> : null}
                  {o.status ? <span className="text-meta font-normal text-slate-500"> · {o.status}</span> : null}
                </span>
                <span className="num text-slate-600">{o.orderRef ? `#${o.orderRef}` : "—"}</span>
                <span className={o.pending ? "text-meta font-semibold text-amber-800" : "text-meta font-normal text-slate-500"}>{o.pending ? "Waiting for a message" : "Done"}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="contacts-h" className="grid gap-2">
        <h2 id="contacts-h" className="flex items-center gap-2 text-section text-slate-900">
          <MessageSquareTextIcon className="size-4 text-slate-500" aria-hidden /> Contact history <span className="num text-meta font-normal text-slate-500">{c.contacts.length}</span>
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
                  <span>· {k.templateName ? `Template: ${k.templateName}` : "No template"}</span>
                  {k.active ? (
                    <span className="rounded-[5px] bg-emerald-50 px-1.5 text-emerald-800 ring-1 ring-emerald-100 ring-inset">Contact period running</span>
                  ) : (
                    <span className="rounded-[5px] bg-slate-100 px-1.5 text-slate-700 ring-1 ring-slate-200 ring-inset">Period ended</span>
                  )}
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
