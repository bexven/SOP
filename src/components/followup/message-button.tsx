"use client";

import { useState } from "react";
import { MessageCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { FuCustomerRow, FuTemplateDTO } from "@/lib/server/queries/followup";
import { MessageDialog } from "./message-dialog";

export function MessageButton({ customer, templates, nowIso, today }: { customer: FuCustomerRow; templates: FuTemplateDTO[]; nowIso: string; today: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <MessageCircleIcon /> Message customer
      </Button>
      {open ? <MessageDialog key={customer.version} customer={customer} templates={templates} nowIso={nowIso} today={today} open onClose={() => setOpen(false)} /> : null}
    </>
  );
}
