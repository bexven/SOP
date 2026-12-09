import type { Metadata } from "next";
import { PageHeader } from "@/components/common/page-header";
import { TemplateManager } from "@/components/followup/template-manager";
import { requireCapability } from "@/lib/server/auth/current-user";
import { getTemplates } from "@/lib/server/queries/followup";

export const metadata: Metadata = { title: "Message templates" };

export default async function TemplatesPage() {
  await requireCapability("followup.manage");
  return (
    <>
      <PageHeader title="Message templates" description="The WhatsApp messages employees start from. The default one is picked first; turned-off templates aren't offered." />
      <TemplateManager templates={await getTemplates()} />
    </>
  );
}
