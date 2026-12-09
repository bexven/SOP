import type { Metadata } from "next";
import { BackLink } from "@/components/common/back-link";
import { PageHeader } from "@/components/common/page-header";
import { Importer } from "@/components/followup/importer";
import { requireCapability } from "@/lib/server/auth/current-user";

export const metadata: Metadata = { title: "Import delivered orders" };

export default async function NewImportPage() {
  await requireCapability("followup.import");
  return (
    <>
      <BackLink fallback="/followup/imports" />
      <PageHeader
        title="Import delivered orders"
        description="Customers are matched by WhatsApp number, so existing customers get the new orders added instead of a second profile."
      />
      <Importer />
    </>
  );
}
