"use client";

import { useState } from "react";
import { MessageCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { FuCustomerRow, FuTemplateDTO } from "@/lib/server/queries/followup";
import { MessageDialog } from "./message-dialog";

export function MessageButton({ customer, templates, nowIso }: { customer: FuCustomerRow; templates: FuTemplateDTO[]; nowIso: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <MessageCircleIcon /> Message customer
      </Button>
      {open ? <MessageDialog key={customer.version} customer={customer} templates={templates} nowIso={nowIso} open onClose={() => setOpen(false)} /> : null}
    </>
  );
}
