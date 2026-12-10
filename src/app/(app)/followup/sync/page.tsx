import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { CheckCircle2Icon, RefreshCwIcon } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { UserAvatar } from "@/components/common/user-avatar";
import { Importer } from "@/components/followup/importer";
import { ReplibeeSettings, ReplibeeSyncButtons } from "@/components/followup/replibee-panel";
import { maskKey } from "@/lib/domain/replibee";
import { getReplibeeConfig, recentReplibeeEvents } from "@/lib/server/services/replibee";
import { dayText, momentText } from "@/components/followup/tags";
import { dhakaDate } from "@/lib/domain/followup";
import { can } from "@/lib/domain/permissions";
import { requireUser } from "@/lib/server/auth/current-user";
import { listImports } from "@/lib/server/queries/followup";

export const metadata: Metadata = { title: "Sync" };
// The first Replibee sync reads every delivered order.
export const maxDuration = 300;

/**
 * Sync with Pathao. Pathao's merchant API has no "list my parcels" call and its webhook doesn't carry the customer's
 * phone or the product, so the sync reads Pathao's delivered-parcels export (CSV). A WordPress connection can replace
 * the file later; everything after the file (matching, sequences) stays the same.
 */
export default async function SyncPage() {
  const user = await requireUser();
  if (!can(user, "followup.import") && !can(user, "followup.manage")) redirect("/dashboard");
  const now = new Date();
  const manage = can(user, "followup.manage");
  const [syncs, rb, events, h] = await Promise.all([
    listImports(manage ? { take: 8 } : { userId: user.id, take: 8 }, now),
    getReplibeeConfig(),
    recentReplibeeEvents(10),
    headers(),
  ]);
  const connected = Boolean(rb.apiKey && rb.brands.length);
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "sop.bexven.tech";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const webhookUrl = `${proto}://${host}/api/replibee/webhook`;
  const last = rb.lastSyncResult;
  const lastFile = syncs.find((s) => s.status === "DONE" && s.source !== "REPLIBEE");
  const fromDay = lastFile ? dhakaDate(new Date(new Date(lastFile.startedAt).getTime() - 86_400_000)) : null;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <PageHeader
        title="Sync"
        description="Delivered orders come from Replibee automatically: each delivery arrives by webhook, and the sync fills in anything missed. New customers are created, existing ones get the order, and each delivery starts its follow-up sequence."
      />

      <section aria-labelledby="rbs-h" className="surface grid gap-3 rounded-panel p-5">
        <h2 id="rbs-h" className="flex items-center gap-2 text-section text-slate-900">
          <RefreshCwIcon className="size-4 text-primary" aria-hidden /> Replibee
          <span className={connected ? "text-meta font-normal text-emerald-800" : "text-meta font-normal text-amber-800"}>· {connected ? `connected (${rb.brands.map((b) => b.name).join(", ")})` : "not connected yet"}</span>
        </h2>
        {connected ? (
          <>
            <p className="text-body text-slate-700">
              {rb.lastSyncAt ? (
                <>
                  Last sync <span className="font-medium">{momentText(rb.lastSyncAt.toISOString())}</span>
                  {last ? ` — ${last.imported} new lines, ${last.newCustomers} new customers, ${last.newFollowups} follow-ups started` : ""}
                  {last?.brands.some((b) => b.error) ? <span className="text-rose-700"> · {last.brands.filter((b) => b.error).map((b) => `${b.name}: ${b.error}`).join(" · ")}</span> : null}
                  . It also runs by itself every 3 hours.
                </>
              ) : (
                "Run the first sync to bring in every delivered order. After that, deliveries arrive by webhook and Sync now catches anything missed."
              )}
            </p>
            <ReplibeeSyncButtons hasSynced={Boolean(rb.lastSyncAt)} />
            {events.length ? (
              <details className="text-body">
                <summary className="cursor-pointer text-meta text-slate-700">Latest webhook deliveries ({events.length})</summary>
                <ul className="mt-2 grid gap-1">
                  {events.map((e) => (
                    <li key={e.id} className="flex flex-wrap gap-x-2 text-meta font-normal text-slate-600">
                      <span className="num">{momentText(e.receivedAt.toISOString())}</span>
                      <span className="text-slate-900">{e.event}</span>
                      {e.orderNumber ? <span className="num">{e.orderNumber}</span> : null}
                      {e.brand ? <span>{e.brand}</span> : null}
                      <span className={e.result === "failed" ? "text-rose-700" : e.result === "imported" ? "text-emerald-800" : ""}>{e.result}</span>
                      {e.detail ? <span>— {e.detail}</span> : null}
                    </li>
                  ))}
                </ul>
              </details>
            ) : (
              <p className="text-meta font-normal text-slate-500">No webhook deliveries yet.</p>
            )}
          </>
        ) : (
          <p className="text-body text-slate-700">{manage ? "Fill in the Replibee connection below, then run the first sync." : "An Admin needs to connect Replibee first. Until then, use the file import below."}</p>
        )}
      </section>

      {manage ? <ReplibeeSettings maskedKey={maskKey(rb.apiKey)} brands={rb.brands} secretCount={rb.webhookSecrets.length} webhookUrl={webhookUrl} /> : null}

      <details className="surface rounded-panel p-5" open={!connected}>
        <summary className="cursor-pointer text-section text-slate-900">Backup: import a Pathao export or CSV file</summary>
        <div className="mt-3 grid gap-3">
          <ol className="grid list-decimal gap-1.5 pl-5 text-body text-slate-700">
            <li>
              In the <span className="font-medium">Pathao Merchant panel</span>, filter <span className="font-medium">status: Delivered</span>
              {fromDay ? (
                <>
                  {" "}
                  from <span className="font-medium">{dayText(fromDay)}</span> to today
                </>
              ) : null}{" "}
              and export it (save Excel files as CSV).
            </li>
            <li>Choose the file below, check the preview and import. Orders already in the tool are skipped.</li>
          </ol>
          <Importer source="PATHAO" />
        </div>
      </details>

      <section aria-labelledby="hist-h" className="grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 id="hist-h" className="text-section text-slate-900">
            Recent syncs
          </h2>
          <Link href="/followup/imports" className="text-meta text-primary underline underline-offset-2">
            All syncs & imports
          </Link>
        </div>
        {syncs.length ? (
          <ul className="surface divide-y divide-[var(--line)] rounded-panel">
            {syncs.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-body">
                <UserAvatar name={s.uploadedBy.name} color={s.uploadedBy.avatarColor} imageId={s.uploadedBy.avatarAssetId} size="xs" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-slate-900">
                    {s.fileName} <span className="text-meta text-slate-500">· {s.source === "REPLIBEE" ? "Replibee" : s.source === "PATHAO" ? "Pathao file" : "CSV import"}</span>
                  </span>
                  <span className="num block text-meta font-normal text-slate-500">
                    {momentText(s.startedAt)} · {s.uploadedBy.name}
                  </span>
                </span>
                <span className="num text-meta text-slate-700">
                  {s.imported} new · {s.newCustomers} new customers · {s.duplicates} already synced · {s.notDelivered} not delivered{s.failed ? ` · ${s.failed} failed` : ""}
                </span>
                {s.status === "DONE" ? <CheckCircle2Icon className="size-4 text-emerald-700" aria-label="Finished" /> : <span className="text-meta text-amber-800">{s.status === "RUNNING" ? "Running" : "Incomplete"}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="surface rounded-panel px-4 py-6 text-center text-body text-slate-600">No syncs yet.</p>
        )}
      </section>
    </div>
  );
}
