import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CheckCircle2Icon, InfoIcon, RefreshCwIcon } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { UserAvatar } from "@/components/common/user-avatar";
import { Importer } from "@/components/followup/importer";
import { dayText, momentText } from "@/components/followup/tags";
import { dhakaDate } from "@/lib/domain/followup";
import { can } from "@/lib/domain/permissions";
import { requireUser } from "@/lib/server/auth/current-user";
import { listImports } from "@/lib/server/queries/followup";

export const metadata: Metadata = { title: "Sync" };

/**
 * Sync with Pathao. Pathao's merchant API has no "list my parcels" call and its webhook doesn't carry the customer's
 * phone or the product, so the sync reads Pathao's delivered-parcels export (CSV). A WordPress connection can replace
 * the file later; everything after the file (matching, sequences) stays the same.
 */
export default async function SyncPage() {
  const user = await requireUser();
  if (!can(user, "followup.import") && !can(user, "followup.manage")) redirect("/dashboard");
  const now = new Date();
  const syncs = await listImports(can(user, "followup.manage") ? { take: 8 } : { userId: user.id, take: 8 }, now);
  const last = syncs.find((s) => s.status === "DONE");
  // The export should start a day before the last sync, so nothing delivered that day is missed (duplicates are skipped).
  const fromDay = last ? dhakaDate(new Date(new Date(last.startedAt).getTime() - 86_400_000)) : null;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <PageHeader title="Sync with Pathao" description="Bring delivered parcels into the follow-up list. New customers are created, existing ones get the new order, and each delivery starts its follow-up sequence." />

      <section className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="surface grid content-start gap-3 rounded-panel p-5">
          <h2 className="flex items-center gap-2 text-section text-slate-900">
            <RefreshCwIcon className="size-4 text-primary" aria-hidden /> {last ? "Daily sync" : "First sync"}
          </h2>
          <ol className="grid list-decimal gap-1.5 pl-5 text-body text-slate-700">
            <li>
              In the <span className="font-medium">Pathao Merchant panel</span>, open your orders and filter{" "}
              <span className="font-medium">status: Delivered</span>
              {last ? (
                <>
                  {" "}
                  from <span className="font-medium">{dayText(fromDay)}</span> to today
                </>
              ) : (
                " for all dates"
              )}
              .
            </li>
            <li>
              <span className="font-medium">Export</span> the list. If it downloads as Excel, open it and save it as <span className="font-medium">CSV</span>.
            </li>
            <li>Choose the file below, check the preview and import. Parcels already synced are skipped, so overlapping dates are safe.</li>
          </ol>
        </div>
        <aside className="grid content-start gap-2 rounded-panel border border-sky-200 bg-sky-50 p-4 text-body text-sky-900">
          <p className="flex items-center gap-2 font-semibold">
            <InfoIcon className="size-4" aria-hidden /> Why a file?
          </p>
          <p>
            Pathao&apos;s merchant API can&apos;t list your parcels, and its delivery notification doesn&apos;t include the customer&apos;s phone or the product — so the export is the only complete source today.
            When the website moves to WordPress, the sync can read orders from it automatically.
          </p>
        </aside>
      </section>

      <Importer source="PATHAO" />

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
                    {s.fileName} <span className="text-meta text-slate-500">· {s.source === "PATHAO" ? "Pathao sync" : "CSV import"}</span>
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
