import { toCsv } from "@/lib/domain/csv";
import { can } from "@/lib/domain/permissions";
import { getCurrentUser } from "@/lib/server/auth/current-user";
import { db } from "@/lib/server/db";
import type { FailedRow } from "@/lib/server/services/followup";

/** The rows of an import that weren't imported, as CSV (original columns + Row + Problem) to fix and upload again. */
export async function GET(_request: Request, ctx: RouteContext<"/api/followup/imports/[id]/failed">) {
  const user = await getCurrentUser();
  if (!user || user.mustChangePin) return new Response("Unauthorized", { status: 401 });
  const { id } = await ctx.params;
  const log = await db.followupImport.findUnique({ where: { id }, select: { fileName: true, headers: true, failedRows: true, uploadedById: true } });
  if (!log) return new Response("Not found", { status: 404 });
  const allowed = can(user, "followup.manage") || (can(user, "followup.import") && log.uploadedById === user.id);
  if (!allowed) return new Response("Forbidden", { status: 403 });
  const rows = (log.failedRows as FailedRow[] | null) ?? [];
  const width = Math.max(log.headers.length, ...rows.map((r) => r.cells.length));
  const headers = Array.from({ length: width }, (_, i) => log.headers[i] ?? `Column ${i + 1}`);
  const csv = toCsv([[...headers, "Row", "Problem"], ...rows.map((r) => [...Array.from({ length: width }, (_, i) => r.cells[i] ?? ""), String(r.row), r.reason])]);
  const name = log.fileName.replace(/\.csv$/i, "").replace(/[^\w.-]+/g, "_").slice(0, 80) || "import";
  return new Response("﻿" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}-failed-rows.csv"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
