import type { Metadata } from "next";
import Link from "next/link";
import { DownloadIcon, UploadIcon } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { Pill } from "@/components/common/pill";
import { TAG } from "@/components/common/pills";
import { UserAvatar } from "@/components/common/user-avatar";
import { momentText } from "@/components/followup/tags";
import { Button } from "@/components/ui/button";
import { can } from "@/lib/domain/permissions";
import { requireUser } from "@/lib/server/auth/current-user";
import { listImports } from "@/lib/server/queries/followup";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "Syncs & imports" };

export default async function ImportsPage() {
  const user = await requireUser();
  const manage = can(user, "followup.manage");
  if (!manage && !can(user, "followup.import")) redirect("/dashboard");
  // Managers see every upload; others see their own.
  const imports = await listImports(manage ? {} : { userId: user.id });

  return (
    <>
      <PageHeader
        title="Syncs & imports"
        description={manage ? "Every delivered-orders CSV, who uploaded it and what happened." : "Your delivered-orders CSV uploads."}
        actions={
          can(user, "followup.import") ? (
            <Button asChild>
              <Link href="/followup/imports/new">
                <UploadIcon /> Import CSV
              </Link>
            </Button>
          ) : null
        }
      />
      {imports.length === 0 ? (
        <EmptyState icon={UploadIcon} title="No imports yet" description="Upload a delivered-orders CSV to create customer profiles and pending follow-ups." />
      ) : (
        <div className="surface relative overflow-x-auto rounded-panel" tabIndex={0} role="region" aria-label="Syncs and imports">
          <table className="w-full min-w-[60rem] text-left text-body">
            <thead className="border-b border-[var(--line)] bg-slate-50/70 text-meta text-slate-600">
              <tr>
                {["File", "Uploaded", "Rows", "Imported", "New customers", "Updated", "Duplicates", "Not delivered", "Invalid phones", "Failed", ""].map((h, i) => (
                  <th key={i} className="px-3 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {imports.map((i) => (
                <tr key={i.id} className="hover:bg-hover">
                  <td className="max-w-64 px-3 py-2">
                    <span className="block truncate font-medium text-slate-900">{i.fileName}</span>
                    {i.status !== "DONE" ? (
                      <Pill tone={i.status === "RUNNING" ? "sky" : "amber"} className={TAG}>
                        {i.status === "RUNNING" ? "Importing" : "Incomplete"}
                      </Pill>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    <span className="flex items-center gap-1.5">
                      <UserAvatar name={i.uploadedBy.name} color={i.uploadedBy.avatarColor} imageId={i.uploadedBy.avatarAssetId} size="xs" />
                      <span>
                        <span className="block text-slate-900">{i.uploadedBy.name}</span>
                        <span className="num block text-meta font-normal text-slate-500">{momentText(i.startedAt)}</span>
                      </span>
                    </span>
                  </td>
                  <td className="num px-3 py-2">{i.totalRows.toLocaleString()}</td>
                  <td className="num px-3 py-2 text-emerald-800">{i.imported.toLocaleString()}</td>
                  <td className="num px-3 py-2">{i.newCustomers.toLocaleString()}</td>
                  <td className="num px-3 py-2">{i.updatedCustomers.toLocaleString()}</td>
                  <td className="num px-3 py-2">{i.duplicates.toLocaleString()}</td>
                  <td className="num px-3 py-2">{i.notDelivered.toLocaleString()}</td>
                  <td className={`num px-3 py-2 ${i.invalidPhones ? "text-rose-700" : ""}`}>{i.invalidPhones.toLocaleString()}</td>
                  <td className={`num px-3 py-2 ${i.failed ? "text-rose-700" : ""}`}>{i.failed.toLocaleString()}</td>
                  <td className="px-3 py-2 text-right">
                    {i.failedKept ? (
                      <Button asChild variant="ghost" size="sm">
                        <a href={`/api/followup/imports/${i.id}/failed`} download>
                          <DownloadIcon /> Failed rows
                        </a>
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
