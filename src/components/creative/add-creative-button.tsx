"use client";

import { useState, useTransition } from "react";
import { PackageIcon, PackagePlusIcon, PlusIcon, SparklesIcon } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/common/field";
import { NewProductDialog } from "@/components/product/new-product-dialog";
import { useNavRouter } from "@/components/shell/nav-progress";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { requestBatchAction } from "@/lib/server/actions/campaign";
import type { BrandDTO } from "@/lib/server/queries/product";
import { cn } from "@/lib/utils";
import { BatchFields, defaultBatchDue, type BatchValues } from "./batch-fields";

type Pick = { id: string; name: string; ref: string };

/**
 * Creative → "Add New Creative": ask for a new creative batch on an existing live product (same rules as the product
 * page's "New batch"), or add a product that is already running with new creatives straight away.
 */
export function AddCreativeButton({
  products,
  brands,
  canExisting,
  canNew,
  canResearch,
}: {
  /** Live products this person may request creatives for. */
  products: Pick[];
  brands: BrandDTO[];
  canExisting: boolean;
  canNew: boolean;
  canResearch: boolean;
}) {
  const router = useNavRouter();
  const [open, setOpen] = useState(false);
  const [newProduct, setNewProduct] = useState(false);
  const [mode, setMode] = useState<"existing" | "new">(canExisting ? "existing" : "new");
  const [productId, setProductId] = useState("");
  const empty = (): BatchValues => ({ name: "", types: [], dueDate: defaultBatchDue(), reason: "" });
  const [v, setV] = useState<BatchValues>(empty);
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [pending, start] = useTransition();

  function close() {
    setOpen(false);
    setV(empty());
    setProductId("");
    setErrors({});
  }

  function submit() {
    start(async () => {
      const r = await requestBatchAction({ productId, ...v });
      if (r.ok) {
        toast.success(r.message ?? "Requested");
        close();
        router.push(`/products/${productId}?phase=${v.types.some((t) => t.startsWith("VIDEO")) && !v.types.some((t) => !t.startsWith("VIDEO")) ? "videos" : "images"}`);
      } else {
        setErrors(r.fieldErrors ?? {});
        toast.error(r.error);
      }
    });
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <PlusIcon /> Add New Creative
      </Button>

      <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add New Creative</DialogTitle>
            <DialogDescription>Ask the designers and video editor for new creatives.</DialogDescription>
          </DialogHeader>

          <div role="radiogroup" aria-label="For which product" className="grid gap-2 sm:grid-cols-2">
            {(
              [
                ["existing", "Existing product", "A product that's live now", PackageIcon, canExisting],
                ["new", "New product", "Already selling, not in the tool yet", PackagePlusIcon, canNew],
              ] as const
            ).map(([k, label, hint, Icon, allowed]) =>
              allowed ? (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={mode === k}
                  onClick={() => setMode(k)}
                  className={cn(
                    "flex items-start gap-2.5 rounded-control p-3 text-left ring-1 transition-colors ring-inset",
                    mode === k ? "bg-accent ring-indigo-300" : "bg-white ring-[var(--line)] hover:bg-hover",
                  )}
                >
                  <Icon className={cn("mt-0.5 size-4 shrink-0", mode === k ? "text-primary" : "text-slate-500")} aria-hidden />
                  <span>
                    <span className="block text-body font-medium text-slate-900">{label}</span>
                    <span className="block text-meta font-normal text-slate-500">{hint}</span>
                  </span>
                </button>
              ) : null,
            )}
          </div>

          {mode === "existing" ? (
            <>
              <Field id="ac-product" label="Product *" hint={products.length ? undefined : "No live products you can request creatives for."} error={errors.productId?.[0]}>
                <Select value={productId} onValueChange={setProductId}>
                  <SelectTrigger id="ac-product">
                    <SelectValue placeholder="Choose a live product" />
                  </SelectTrigger>
                  <SelectContent>
                    {products.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name} <span className="text-slate-500">· {p.ref}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <BatchFields v={v} onChange={setV} errors={errors} idPrefix="ac" />
            </>
          ) : (
            <p className="rounded-control bg-slate-50 px-3 py-2.5 text-body text-slate-700">
              Add the product as <span className="font-medium">already running</span> (name, brand, link and old creatives), then choose the new creatives you need in the same window.
            </p>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            {mode === "existing" ? (
              <Button disabled={pending || !productId || v.types.length === 0 || !v.dueDate || v.name.trim().length < 2} onClick={submit}>
                <SparklesIcon /> Request creatives
              </Button>
            ) : (
              <Button
                onClick={() => {
                  close();
                  setNewProduct(true);
                }}
              >
                <PackagePlusIcon /> Continue
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <NewProductDialog open={newProduct} onOpenChange={setNewProduct} brands={brands} canResearch={canResearch} canRunning initialMode="running" initialWithBatch />
    </>
  );
}
