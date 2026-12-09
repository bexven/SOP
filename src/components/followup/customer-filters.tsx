"use client";

import { useState } from "react";
import { SearchIcon, XIcon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useNavRouter } from "@/components/shell/nav-progress";
import type { FuPerson } from "@/lib/server/queries/followup";

const ANY = "any";

/** Search + filters for the customer list. Everything lives in the URL and is filtered on the server. */
export function CustomerFilters({ employees, steps }: { employees: FuPerson[]; steps: { key: string; label: string }[] }) {
  const router = useNavRouter();
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");

  function go(changes: Record<string, string | null>) {
    const next = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v && v !== ANY) next.set(k, v);
      else next.delete(k);
    }
    next.delete("page");
    router.replace(`/followup/customers?${next.toString()}`, { scroll: false });
  }

  const active = ["q", "from", "to", "type", "employee", "step"].some((k) => sp.get(k));

  return (
    <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
      <form
        role="search"
        className="relative min-w-0 lg:w-80"
        onSubmit={(e) => {
          e.preventDefault();
          go({ q: q.trim() || null });
        }}
      >
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-500" aria-hidden />
        <Input value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => q.trim() !== (sp.get("q") ?? "") && go({ q: q.trim() || null })} placeholder="Name, phone, product or order ID" aria-label="Search customers" className="pl-8" />
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-meta text-slate-600">
          Delivered from
          <Input type="date" value={sp.get("from") ?? ""} onChange={(e) => go({ from: e.target.value || null })} className="h-9 w-[9.5rem]" aria-label="Delivered from" />
        </label>
        <label className="flex items-center gap-1.5 text-meta text-slate-600">
          to
          <Input type="date" value={sp.get("to") ?? ""} onChange={(e) => go({ to: e.target.value || null })} className="h-9 w-[9.5rem]" aria-label="Delivered to" />
        </label>
        <Select value={sp.get("step") ?? ANY} onValueChange={(v) => go({ step: v })}>
          <SelectTrigger className="h-9 w-auto gap-2 whitespace-nowrap" aria-label="Next step">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Any next step</SelectItem>
            {steps.map((st) => (
              <SelectItem key={st.key} value={st.key}>
                Next: {st.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={sp.get("type") ?? ANY} onValueChange={(v) => go({ type: v })}>
          <SelectTrigger className="h-9 w-auto gap-2 whitespace-nowrap" aria-label="Customer type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>New & recurring</SelectItem>
            <SelectItem value="new">New only</SelectItem>
            <SelectItem value="recurring">Recurring only</SelectItem>
          </SelectContent>
        </Select>
        <Select value={sp.get("employee") ?? ANY} onValueChange={(v) => go({ employee: v })}>
          <SelectTrigger className="h-9 w-auto gap-2 whitespace-nowrap" aria-label="Last contacted by">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Contacted by anyone</SelectItem>
            {employees.map((e) => (
              <SelectItem key={e.id} value={e.id}>
                Last by {e.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {active ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setQ("");
              go({ q: null, from: null, to: null, type: null, employee: null, step: null });
            }}
          >
            <XIcon /> Clear filters
          </Button>
        ) : null}
      </div>
    </div>
  );
}
