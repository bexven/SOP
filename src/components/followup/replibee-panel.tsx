"use client";

import { useState, useTransition } from "react";
import { CheckCircle2Icon, CopyIcon, Loader2Icon, PlugIcon, PlusIcon, RefreshCwIcon, Trash2Icon, XCircleIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useNavRouter } from "@/components/shell/nav-progress";
import { saveReplibeeConfigAction, syncReplibeeAction, testReplibeeAction } from "@/lib/server/actions/followup";
import { cn } from "@/lib/utils";

type Brand = { hashId: string; name: string };

/** Sync now / first sync. Runs on the server; can take a minute for the full history. */
export function ReplibeeSyncButtons({ hasSynced }: { hasSynced: boolean }) {
  const router = useNavRouter();
  const [pending, start] = useTransition();
  const [running, setRunning] = useState<"full" | "recent" | null>(null);
  const run = (mode: "full" | "recent") => {
    setRunning(mode);
    start(async () => {
      const r = await syncReplibeeAction({ mode });
      setRunning(null);
      if (r.ok) {
        toast.success(r.message ?? "Synced");
        for (const b of r.data?.brands ?? []) if (b.error) toast.error(`${b.name}: ${b.error}`);
        router.refresh();
      } else toast.error(r.error);
    });
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button disabled={pending} onClick={() => run(hasSynced ? "recent" : "full")}>
        {running ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />} {hasSynced ? "Sync now" : "First sync — all delivered orders"}
      </Button>
      {hasSynced ? (
        <Button variant="outline" disabled={pending} onClick={() => run("full")}>
          Re-check all history
        </Button>
      ) : null}
      {running === "full" ? <span className="text-meta font-normal text-slate-600">Reading every delivered order — this can take a minute or two. Keep this page open.</span> : null}
    </div>
  );
}

/** Admins: Replibee API key, brands, webhook secrets, webhook URL and a connection test. The key is never sent back. */
export function ReplibeeSettings({ maskedKey, brands: initialBrands, secretCount, webhookUrl }: { maskedKey: string | null; brands: Brand[]; secretCount: number; webhookUrl: string }) {
  const router = useNavRouter();
  const [apiKey, setApiKey] = useState("");
  const [brands, setBrands] = useState<Brand[]>(initialBrands.length ? initialBrands : [{ hashId: "", name: "" }]);
  const [secrets, setSecrets] = useState<string[]>([""]);
  const [keepSecrets, setKeepSecrets] = useState(secretCount > 0);
  const [tests, setTests] = useState<{ brand: string; ok: boolean; message: string }[] | null>(null);
  const [pending, start] = useTransition();

  function save() {
    start(async () => {
      const r = await saveReplibeeConfigAction({
        apiKey,
        brands: brands.filter((b) => b.hashId.trim() || b.name.trim()),
        webhookSecrets: keepSecrets ? [] : secrets.filter((s) => s.trim()),
        keepSecrets,
      });
      if (r.ok) {
        toast.success(r.message ?? "Saved");
        setApiKey("");
        router.refresh();
      } else toast.error(r.error);
    });
  }
  function test() {
    start(async () => {
      const r = await testReplibeeAction({});
      if (r.ok) setTests(r.data ?? []);
      else toast.error(r.error);
    });
  }

  return (
    <section aria-labelledby="rb-h" className="surface grid gap-4 rounded-panel p-5">
      <div>
        <h2 id="rb-h" className="flex items-center gap-2 text-section text-slate-900">
          <PlugIcon className="size-4 text-primary" aria-hidden /> Replibee connection <span className="font-normal text-slate-500">· Admins</span>
        </h2>
        <p className="text-meta font-normal text-slate-500">From Replibee → Profile → API & Webhook. Saved on the server only; the key is never shown again.</p>
      </div>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="grid gap-1 text-meta text-slate-700">
          API key {maskedKey ? <span className="font-normal text-slate-500">· saved ({maskedKey}) — leave empty to keep it</span> : "*"}
          <Input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value.trim())} placeholder="api_…" className="max-w-md" />
        </label>

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-meta text-slate-700">Brands (the brand ID from Replibee&apos;s API tab, and the name to show) *</legend>
          {brands.map((b, i) => (
            <div key={i} className="flex flex-wrap gap-2">
              <Input value={b.hashId} onChange={(e) => setBrands(brands.map((x, j) => (j === i ? { ...x, hashId: e.target.value.trim() } : x)))} placeholder="Brand ID" aria-label={`Brand ${i + 1} ID`} className="w-56" />
              <Input value={b.name} onChange={(e) => setBrands(brands.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} placeholder="Name, e.g. Mr.WOW" aria-label={`Brand ${i + 1} name`} className="w-44" />
              {brands.length > 1 ? (
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove brand ${i + 1}`} onClick={() => setBrands(brands.filter((_, j) => j !== i))}>
                  <Trash2Icon />
                </Button>
              ) : null}
            </div>
          ))}
          {brands.length < 10 ? (
            <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={() => setBrands([...brands, { hashId: "", name: "" }])}>
              <PlusIcon /> Add brand
            </Button>
          ) : null}
        </fieldset>

        <div className="grid gap-2">
          <p className="text-meta text-slate-700">Webhook</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded-control bg-slate-100 px-2.5 py-1.5 text-meta text-slate-800">{webhookUrl}</code>
            <Button type="button" variant="outline" size="sm" onClick={() => navigator.clipboard.writeText(webhookUrl).then(() => toast.success("Webhook URL copied"))}>
              <CopyIcon /> Copy
            </Button>
          </div>
          {keepSecrets ? (
            <p className="text-meta font-normal text-slate-600">
              {secretCount} signing secret{secretCount === 1 ? "" : "s"} saved.{" "}
              <button type="button" className="text-primary underline underline-offset-2" onClick={() => setKeepSecrets(false)}>
                Replace
              </button>
            </p>
          ) : (
            <>
              {secrets.map((s, i) => (
                <Input
                  key={i}
                  type="password"
                  autoComplete="off"
                  value={s}
                  onChange={(e) => setSecrets(secrets.map((x, j) => (j === i ? e.target.value.trim() : x)))}
                  placeholder="whsec_… (signing secret of a webhook endpoint)"
                  aria-label={`Webhook signing secret ${i + 1}`}
                  className="max-w-md"
                />
              ))}
              {secrets.length < 10 ? (
                <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={() => setSecrets([...secrets, ""])}>
                  <PlusIcon /> Another secret (one per Replibee webhook endpoint)
                </Button>
              ) : null}
            </>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={pending}>
            {pending ? <Loader2Icon className="animate-spin" /> : null} Save connection
          </Button>
          {maskedKey ? (
            <Button type="button" variant="outline" disabled={pending} onClick={test}>
              Test connection
            </Button>
          ) : null}
        </div>
        {tests ? (
          <ul className="grid gap-1">
            {tests.map((t) => (
              <li key={t.brand} className={cn("flex items-start gap-2 text-body", t.ok ? "text-emerald-800" : "text-rose-700")}>
                {t.ok ? <CheckCircle2Icon className="mt-0.5 size-4 shrink-0" aria-hidden /> : <XCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />}
                <span>
                  <span className="font-medium">{t.brand}:</span> {t.message}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </form>
    </section>
  );
}
