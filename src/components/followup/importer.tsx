"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangleIcon, CheckCircle2Icon, DownloadIcon, FileSpreadsheetIcon, Loader2Icon, RotateCcwIcon, UploadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { parseCsv } from "@/lib/domain/csv";
import { formatPhone, guessMapping, IMPORT_FIELDS, mappingError, normalizePhone, validateRow, type ColumnMapping, type DateOrder, type ImportField, type RawImportRow } from "@/lib/domain/followup";
import { finishImportAction, importChunkAction, startImportAction } from "@/lib/server/actions/followup";
import type { ChunkResult } from "@/lib/server/services/followup";
import { IMPORT_CHUNK_ROWS } from "@/lib/validation/followup";
import { cn } from "@/lib/utils";
import { dayText } from "./tags";

const NONE = "none";
const MAX_ROWS = 100_000;
const MAX_BYTES = 25 * 1024 * 1024;

type Parsed = { fileName: string; headers: string[]; rows: string[][] };
type Totals = Omit<ChunkResult, never>;
const ZERO: Totals = { rows: 0, imported: 0, newCustomers: 0, updatedCustomers: 0, duplicates: 0, invalidPhones: 0, failed: 0, newFollowups: 0, notDelivered: 0 };

function mapRow(cells: string[], i: number, m: ColumnMapping): RawImportRow & { cells: string[] } {
  const get = (f: ImportField) => (m[f] === undefined ? undefined : (cells[m[f]!] ?? "").slice(0, 900));
  return {
    row: i + 2, // header is row 1
    firstName: get("firstName"),
    lastName: get("lastName"),
    fullName: get("fullName"),
    phone: get("phone"),
    productName: get("productName"),
    deliveredOn: get("deliveredOn"),
    orderRef: get("orderRef"),
    variation: get("variation"),
    email: get("email"),
    status: get("status"),
    cells: cells.slice(0, 200).map((c) => c.slice(0, 2000)),
  };
}

/** Batches of rows where all rows of one customer travel together (so their purchases become one follow-up). */
function chunk(rows: (RawImportRow & { cells: string[] })[]) {
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const p = normalizePhone(r.phone);
    const k = p.ok ? p.phone : `invalid:${r.row}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const out: (typeof rows)[] = [];
  let cur: typeof rows = [];
  for (const g of groups.values()) {
    if (cur.length && cur.length + g.length > IMPORT_CHUNK_ROWS) {
      out.push(cur);
      cur = [];
    }
    for (let i = 0; i < g.length; i += IMPORT_CHUNK_ROWS) {
      const part = g.slice(i, i + IMPORT_CHUNK_ROWS);
      if (part.length === IMPORT_CHUNK_ROWS) out.push(part);
      else cur.push(...part);
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

export function Importer({ source = "CSV" }: { source?: "CSV" | "PATHAO" }) {
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [dateOrder, setDateOrder] = useState<DateOrder>("DMY");
  const [phase, setPhase] = useState<"pick" | "map" | "running" | "done" | "error">("pick");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [totals, setTotals] = useState<Totals>(ZERO);
  const [runError, setRunError] = useState<string | null>(null);
  const [importId, setImportId] = useState<string | null>(null);
  const resumeAt = useRef(0);
  const fileInput = useRef<HTMLInputElement | null>(null);

  async function onFile(file: File | undefined) {
    setFileError(null);
    if (!file) return;
    if (file.size > MAX_BYTES) return setFileError("That file is larger than 25 MB. Split it into smaller files.");
    const text = await file.text();
    const all = parseCsv(text);
    if (all.length < 2) return setFileError("No rows found. The first line must be the column names, then one row per delivered order line.");
    const headers = all[0]!.map((h, i) => h.trim() || `Column ${i + 1}`);
    const rows = all.slice(1);
    if (rows.length > MAX_ROWS) return setFileError(`This file has ${rows.length.toLocaleString()} rows; import up to ${MAX_ROWS.toLocaleString()} at a time.`);
    setParsed({ fileName: file.name, headers, rows });
    setMapping(guessMapping(headers, rows));
    setPhase("map");
  }

  const mapped = useMemo(() => (parsed ? parsed.rows.map((r, i) => mapRow(r, i, mapping)) : []), [parsed, mapping]);
  const check = useMemo(() => {
    if (mappingError(mapping)) return null;
    let ok = 0;
    let badPhone = 0;
    let other = 0;
    let notDelivered = 0;
    const phones = new Set<string>();
    const results = mapped.map((r) => validateRow(r, dateOrder));
    for (const r of results) {
      if (r.ok) {
        ok++;
        phones.add(r.line.phone);
      } else if (r.notDelivered) notDelivered++;
      else if (r.invalidPhone) badPhone++;
      else other++;
    }
    return { ok, badPhone, other, notDelivered, customers: phones.size, sample: results.slice(0, 12) };
  }, [mapped, mapping, dateOrder]);

  async function run(fromChunk = 0) {
    if (!parsed) return;
    setPhase("running");
    setRunError(null);
    const chunks = chunk(mapped);
    setProgress({ done: fromChunk, total: chunks.length });
    let id = importId;
    if (!id) {
      const s = await startImportAction({ source, fileName: parsed.fileName.slice(0, 200), headers: parsed.headers.slice(0, 200).map((h) => h.slice(0, 300)), totalRows: mapped.length });
      if (!s.ok || !s.data) {
        setRunError(s.ok ? "Could not start the import." : s.error);
        setPhase("error");
        return;
      }
      id = s.data.importId;
      setImportId(id);
    }
    for (let i = fromChunk; i < chunks.length; i++) {
      const r = await importChunkAction({ importId: id, dateOrder, rows: chunks[i]! }).catch(() => ({ ok: false as const, error: "The connection dropped." }));
      if (!r.ok || !r.data) {
        resumeAt.current = i;
        setRunError(`${r.ok ? "Something went wrong." : r.error} Rows before this batch are saved; Try again continues from here.`);
        setPhase("error");
        return;
      }
      const d = r.data;
      setTotals((t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v + d[k as keyof Totals]])) as Totals);
      setProgress({ done: i + 1, total: chunks.length });
    }
    await finishImportAction({ importId: id });
    setPhase("done");
  }

  function reset() {
    setParsed(null);
    setImportId(null);
    setTotals(ZERO);
    setPhase("pick");
    resumeAt.current = 0;
    if (fileInput.current) fileInput.current.value = "";
  }

  if (phase === "pick") {
    return (
      <section className="surface grid justify-items-center gap-3 rounded-panel px-6 py-10 text-center">
        <FileSpreadsheetIcon className="size-8 text-slate-500" aria-hidden />
        <div>
          <h2 className="text-section text-slate-900">Choose a delivered-orders CSV</h2>
          <p className="mt-1 max-w-lg text-body text-slate-600">
            One row per delivered product. You&apos;ll match the columns next (phone, product, delivery date, name, order ID) and see a preview before anything is saved. Importing the same file twice never duplicates orders.
          </p>
        </div>
        <input ref={fileInput} id="fu-file" type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
        <Button asChild>
          <label htmlFor="fu-file" className="cursor-pointer">
            <UploadIcon /> Choose CSV file
          </label>
        </Button>
        {fileError ? (
          <p role="alert" className="text-body text-rose-700">
            {fileError}
          </p>
        ) : null}
      </section>
    );
  }

  if (phase === "running" || phase === "error" || phase === "done") {
    const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
    return (
      <section className="grid gap-4">
        <div className="surface grid gap-3 rounded-panel p-5">
          <div className="flex items-center gap-2 text-section text-slate-900">
            {phase === "running" ? <Loader2Icon className="size-4 animate-spin text-primary" aria-hidden /> : phase === "done" ? <CheckCircle2Icon className="size-4 text-emerald-700" aria-hidden /> : <AlertTriangleIcon className="size-4 text-rose-700" aria-hidden />}
            {phase === "running" ? `Importing ${parsed?.fileName}…` : phase === "done" ? "Import finished" : "Import stopped"}
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Import progress">
            <div className={cn("h-full rounded-full transition-[width] duration-200", phase === "error" ? "bg-rose-500" : "bg-primary")} style={{ width: `${pct}%` }} />
          </div>
          {runError ? (
            <p role="alert" className="text-body text-rose-700">
              {runError}
            </p>
          ) : null}
        </div>
        <Summary totals={{ ...totals, rows: phase === "done" ? mapped.length : totals.rows }} />
        <div className="flex flex-wrap gap-2">
          {phase === "error" ? (
            <Button onClick={() => run(resumeAt.current)}>
              <RotateCcwIcon /> Try again
            </Button>
          ) : null}
          {phase !== "running" && importId && totals.failed ? (
            <Button asChild variant="outline">
              <a href={`/api/followup/imports/${importId}/failed`} download>
                <DownloadIcon /> Download failed rows
              </a>
            </Button>
          ) : null}
          {phase === "done" ? (
            <>
              <Button asChild>
                <Link href="/followup/customers?view=due">See messages due</Link>
              </Button>
              <Button variant="outline" onClick={reset}>
                Import another file
              </Button>
            </>
          ) : null}
        </div>
      </section>
    );
  }

  // Map columns + preview.
  const err = mappingError(mapping);
  const headers = parsed!.headers;
  return (
    <div className="grid gap-5">
      <section className="surface grid gap-4 rounded-panel p-5" aria-labelledby="map-h">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="map-h" className="text-section text-slate-900">
            1. Match the columns <span className="font-normal text-slate-500">· {parsed!.fileName} · {parsed!.rows.length.toLocaleString()} rows</span>
          </h2>
          <Button variant="ghost" size="sm" onClick={reset}>
            Choose another file
          </Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {IMPORT_FIELDS.map((f) => (
            <label key={f.key} className="grid gap-1 text-meta text-slate-700">
              <span>
                {f.label}
                {f.required ? " *" : ""}
              </span>
              <Select value={mapping[f.key] === undefined ? NONE : String(mapping[f.key])} onValueChange={(v) => setMapping((m) => ({ ...m, [f.key]: v === NONE ? undefined : Number(v) }))}>
                <SelectTrigger aria-label={f.label}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Not in this file</SelectItem>
                  {headers.map((h, i) => (
                    <SelectItem key={i} value={String(i)}>
                      {h}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {mapping[f.key] !== undefined ? (
                <span className="truncate font-normal text-slate-500">
                  e.g. {parsed!.rows.map((r) => (r[mapping[f.key]!] ?? "").trim()).find(Boolean) ?? "(empty)"}
                  {f.key === "phone" ? (() => {
                    const v = parsed!.rows.map((r) => (r[mapping.phone!] ?? "").trim()).find(Boolean);
                    const p = normalizePhone(v);
                    return p.ok ? ` → ${formatPhone(p.phone)}` : "";
                  })() : null}
                </span>
              ) : "hint" in f && f.hint ? (
                <span className="font-normal text-slate-500">{f.hint}</span>
              ) : null}
            </label>
          ))}
          <label className="grid gap-1 text-meta text-slate-700">
            Dates like 05/12/2026 mean
            <Select value={dateOrder} onValueChange={(v) => setDateOrder(v as DateOrder)}>
              <SelectTrigger aria-label="Date format">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DMY">5 December (day first)</SelectItem>
                <SelectItem value="MDY">May 12 (month first)</SelectItem>
              </SelectContent>
            </Select>
            <span className="font-normal text-slate-500">2026-12-05 and “5 Dec 2026” are always understood.</span>
          </label>
        </div>
        {err ? <p className="text-body text-amber-800">{err}</p> : null}
      </section>

      {check ? (
        <section className="surface grid gap-3 rounded-panel p-5" aria-labelledby="prev-h">
          <h2 id="prev-h" className="text-section text-slate-900">
            2. Check the preview
          </h2>
          <p className="text-body text-slate-700">
            <span className="num font-semibold">{check.ok.toLocaleString()}</span> rows ready for <span className="num font-semibold">{check.customers.toLocaleString()}</span> customers
            {check.badPhone ? (
              <>
                {" "}
                · <span className="num font-semibold text-rose-700">{check.badPhone}</span> invalid phone numbers
              </>
            ) : null}
            {check.notDelivered ? (
              <>
                {" "}
                · <span className="num font-semibold text-slate-900">{check.notDelivered}</span> not delivered (returns, cancellations — skipped)
              </>
            ) : null}
            {check.other ? (
              <>
                {" "}
                · <span className="num font-semibold text-rose-700">{check.other}</span> other problems
              </>
            ) : null}
            . Orders already imported are skipped on the server.
          </p>
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[44rem] text-left text-body">
              <thead className="text-meta text-slate-600">
                <tr className="border-b border-[var(--line)]">
                  <th className="py-1.5 pr-3 font-medium">Row</th>
                  <th className="py-1.5 pr-3 font-medium">Name</th>
                  <th className="py-1.5 pr-3 font-medium">WhatsApp</th>
                  <th className="py-1.5 pr-3 font-medium">Product</th>
                  <th className="py-1.5 pr-3 font-medium">Delivered</th>
                  <th className="py-1.5 pr-3 font-medium">Order ID</th>
                  <th className="py-1.5 font-medium">Check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {check.sample.map((r, i) =>
                  r.ok ? (
                    <tr key={i}>
                      <td className="num py-1.5 pr-3 text-slate-500">{r.line.row}</td>
                      <td className="py-1.5 pr-3">{r.line.fullName ?? r.line.firstName}</td>
                      <td className="num py-1.5 pr-3">{formatPhone(r.line.phone)}</td>
                      <td className="py-1.5 pr-3">
                        {r.line.productName}
                        {r.line.variation ? <span className="text-slate-500"> · {r.line.variation}</span> : null}
                      </td>
                      <td className="num py-1.5 pr-3">{dayText(r.line.deliveredOn)}</td>
                      <td className="num py-1.5 pr-3">{r.line.orderRef ?? "—"}</td>
                      <td className="py-1.5 text-emerald-800">OK</td>
                    </tr>
                  ) : (
                    <tr key={i} className="bg-rose-50/60">
                      <td className="num py-1.5 pr-3 text-slate-500">{r.row}</td>
                      <td colSpan={5} className="py-1.5 pr-3 text-slate-600">
                        {(parsed!.rows[r.row - 2] ?? []).slice(0, 6).join(" · ")}
                      </td>
                      <td className="py-1.5 text-rose-700">{r.reason}</td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!check.ok} onClick={() => run(0)}>
              <UploadIcon /> Import {check.ok.toLocaleString()} row{check.ok === 1 ? "" : "s"}
            </Button>
            {check.badPhone + check.other ? <span className="text-meta font-normal text-slate-500">Rows with problems are listed in the summary and can be downloaded to fix.</span> : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export function Summary({ totals }: { totals: Totals }) {
  const items: [string, number, string?][] = [
    ["CSV rows", totals.rows],
    ["Orders imported", totals.imported, "text-emerald-800"],
    ["New customers", totals.newCustomers],
    ["Existing customers updated", totals.updatedCustomers],
    ["Follow-up sequences started", totals.newFollowups],
    ["Duplicates skipped", totals.duplicates],
    ["Not delivered (skipped)", totals.notDelivered],
    ["Invalid phone numbers", totals.invalidPhones, totals.invalidPhones ? "text-rose-700" : undefined],
    ["Failed rows (incl. invalid phones)", totals.failed, totals.failed ? "text-rose-700" : undefined],
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      {items.map(([label, value, tone]) => (
        <div key={label} className="surface rounded-panel px-3.5 py-3">
          <dt className="text-meta font-normal text-slate-600">{label}</dt>
          <dd className={cn("num mt-1 text-[20px] leading-none font-semibold text-slate-900", tone)}>{value.toLocaleString()}</dd>
        </div>
      ))}
    </dl>
  );
}
