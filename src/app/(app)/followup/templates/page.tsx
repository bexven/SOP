import type { Metadata } from "next";
import { PageHeader } from "@/components/common/page-header";
import { StepSettings } from "@/components/followup/step-settings";
import { TemplateManager } from "@/components/followup/template-manager";
import { requireCapability } from "@/lib/server/auth/current-user";
import { getTemplates, stepConfigList } from "@/lib/server/queries/followup";

export const metadata: Metadata = { title: "Message templates" };

export default async function TemplatesPage() {
  await requireCapability("followup.manage");
  const [templates, steps] = await Promise.all([getTemplates(), stepConfigList()]);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <PageHeader title="Message templates" description="The WhatsApp messages employees start from. Each follow-up step uses its own template; the default is used when a step has none." />
      <StepSettings steps={steps} templates={templates} />
      <TemplateManager templates={templates} />
    </div>
  );
}
