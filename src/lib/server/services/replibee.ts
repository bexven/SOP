import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { dhakaDate, normalizePhone, type RawImportRow } from "@/lib/domain/followup";
import { deliveryDay, DELIVERED_STATUSES, isDeliveredOrder, isReversedOrder, orderRows, REPLIBEE_API, ROW_HEADERS, type ReplibeeBrand, type ReplibeeOrder } from "@/lib/domain/replibee";
import { db } from "../db";
import { ActionError } from "../action";
import { importRows, refreshCustomers, refreshFollowups } from "./followup";

type Row = RawImportRow & { cells: string[]; brand: string | null };

export async function getReplibeeConfig() {
  const c = await db.replibeeConfig.findUnique({ where: { id: "default" } });
  return {
    apiKey: c?.apiKey ?? null,
    brands: ((c?.brands as ReplibeeBrand[] | null) ?? []).filter((b) => b && b.hashId),
    webhookSecrets: c?.webhookSecrets ?? [],
    lastSyncAt: c?.lastSyncAt ?? null,
    lastSyncResult: (c?.lastSyncResult as SyncSummary | null) ?? null,
    syncStartedAt: c?.syncStartedAt ?? null,
    connectedById: c?.connectedById ?? null,
  };
}
export type ReplibeeConfigFull = Awaited<ReturnType<typeof getReplibeeConfig>>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One GET to Replibee's merchant API for a brand. Waits and retries once when rate-limited. */
async function replibeeGet(path: string, apiKey: string, brandId: string, params: Record<string, string | number | boolean>): Promise<unknown> {
  // REPLIBEE_API_URL only for local testing against a stand-in server.
  const url = new URL((process.env.REPLIBEE_API_URL || REPLIBEE_API) + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, {
      headers: { "X-API-Key": apiKey, "X-Brand-Id": brandId, Accept: "application/json" },
      signal: AbortSignal.timeout(25_000),
      cache: "no-store",
    });
    if (res.status === 429 && attempt === 0) {
      await sleep(Math.min(30, Number(res.headers.get("retry-after")) || 5) * 1000);
      continue;
    }
    const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } | string; message?: string } | null;
    if (!res.ok) {
      const code = typeof body?.error === "string" ? body.error : (body?.error?.code ?? body?.error?.message ?? body?.message ?? `HTTP ${res.status}`);
      throw new ActionError(`Replibee said: ${code}${res.status === 401 ? " (check the API key)" : res.status === 403 ? " (check the brand ID, the key's permissions, and that external apps are allowed)" : ""}`);
    }
    return body;
  }
  throw new ActionError("Replibee is busy (rate limit). Try again in a minute.");
}

async function listOrders(apiKey: string, brandId: string, status: string, page: number) {
  const body = (await replibeeGet("/orders", apiKey, brandId, { status, page, per_page: 100, total: false })) as { data?: ReplibeeOrder[]; orders?: ReplibeeOrder[]; meta?: { has_more?: boolean } } | null;
  const data = body?.data ?? body?.orders ?? [];
  return { orders: data, hasMore: body?.meta?.has_more ?? data.length === 100 };
}

/** Checks the key against every brand (reads one order). */
export async function testReplibee(c: { apiKey: string; brands: ReplibeeBrand[] }) {
  const results: { brand: string; ok: boolean; message: string }[] = [];
  for (const b of c.brands) {
    try {
      const { orders } = await listOrders(c.apiKey, b.hashId, "delivered", 1);
      const sample = orders[0];
      const phone = sample?.customer?.phone ?? "";
      const masked = Boolean(sample) && !normalizePhone(phone).ok && /[*x•]/i.test(phone);
      results.push({
        brand: b.name,
        ok: !masked,
        message: masked
          ? "Connected, but phone numbers come back hidden — give the key's user the \"Customer phone & address\" permission."
          : sample
            ? `Connected — latest delivered order ${sample.order_number}`
            : "Connected — no delivered orders yet",
      });
    } catch (e) {
      results.push({ brand: b.name, ok: false, message: e instanceof Error ? e.message : "Could not connect" });
    }
  }
  return results;
}

/** Imports rows in batches that keep each customer's rows together (one sequence per customer). */
async function importBatch(importId: string, rows: Row[], now: Date) {
  const total = { imported: 0, newCustomers: 0, updatedCustomers: 0, duplicates: 0, invalidPhones: 0, failed: 0, newFollowups: 0, notDelivered: 0 };
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const p = normalizePhone(r.phone);
    const k = p.ok ? p.phone : `x${r.row}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  let chunk: Row[] = [];
  const flush = async () => {
    if (!chunk.length) return;
    const part = chunk;
    chunk = [];
    const r = await db.$transaction((tx) => importRows(tx, importId, part, "DMY", now), { timeout: 60_000, maxWait: 15_000 });
    for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += r[k];
  };
  for (const g of groups.values()) {
    if (chunk.length + g.length > 300) await flush();
    chunk.push(...g);
  }
  await flush();
  return total;
}

async function uploaderId(c: ReplibeeConfigFull, userId?: string) {
  if (userId) return userId;
  if (c.connectedById) return c.connectedById;
  const master = await db.user.findFirst({ where: { isMaster: true }, select: { id: true } });
  if (!master) throw new ActionError("No Master Admin to log the sync under.");
  return master.id;
}

export type SyncSummary = {
  mode: "full" | "recent";
  at: string;
  orders: number;
  imported: number;
  newCustomers: number;
  newFollowups: number;
  duplicates: number;
  failed: number;
  brands: { name: string; orders: number; error?: string }[];
};

/**
 * Sync from Replibee: delivered (and partly delivered) orders of every brand, newest first.
 * "full" reads all pages (first sync); "recent" stops once a whole page was already imported (daily / safety net).
 */
export async function syncReplibee(mode: "full" | "recent", userId?: string): Promise<SyncSummary> {
  const c = await getReplibeeConfig();
  if (!c.apiKey || !c.brands.length) throw new ActionError("Connect Replibee first (API key and brands).");
  const now = new Date();
  const lock = await db.replibeeConfig.updateMany({
    where: { id: "default", OR: [{ syncStartedAt: null }, { syncStartedAt: { lt: new Date(now.getTime() - 20 * 60_000) } }] },
    data: { syncStartedAt: now },
  });
  if (!lock.count) throw new ActionError("A sync is already running. Try again in a few minutes.");
  const summary: SyncSummary = { mode, at: now.toISOString(), orders: 0, imported: 0, newCustomers: 0, newFollowups: 0, duplicates: 0, failed: 0, brands: [] };
  try {
    const log = await db.followupImport.create({
      data: { fileName: mode === "full" ? "Replibee — all delivered orders" : "Replibee — new deliveries", source: "REPLIBEE", headers: ROW_HEADERS, uploadedById: await uploaderId(c, userId) },
      select: { id: true },
    });
    let rowNo = 1;
    for (const b of c.brands) {
      const brandSum = { name: b.name, orders: 0 } as SyncSummary["brands"][number];
      try {
        for (const status of DELIVERED_STATUSES) {
          for (let page = 1; page <= (mode === "full" ? 2000 : 20); page++) {
            const { orders, hasMore } = await listOrders(c.apiKey, b.hashId, status, page);
            if (!orders.length) break;
            const known = new Set(
              (await db.followupOrder.findMany({ where: { orderRef: { in: orders.map((o) => o.order_number) } }, select: { orderRef: true } })).map((o) => o.orderRef),
            );
            const fresh = orders.filter((o) => !known.has(o.order_number));
            const rows = fresh.flatMap((o) => {
              const r = orderRows(o, b.name, deliveryDay(o), rowNo);
              rowNo += r.length;
              return r;
            });
            brandSum.orders += orders.length;
            summary.orders += orders.length;
            summary.duplicates += orders.length - fresh.length;
            if (rows.length) {
              const t = await importBatch(log.id, rows, now);
              summary.imported += t.imported;
              summary.newCustomers += t.newCustomers;
              summary.newFollowups += t.newFollowups;
              summary.failed += t.failed;
              await db.followupImport.update({ where: { id: log.id }, data: { totalRows: { increment: rows.length } } });
            }
            // Daily sync: a page with nothing new means we've reached what's already here.
            if (mode === "recent" && fresh.length === 0) break;
            if (!hasMore) break;
            await sleep(250);
          }
        }
      } catch (e) {
        brandSum.error = e instanceof Error ? e.message : "Sync failed";
      }
      summary.brands.push(brandSum);
    }
    await db.followupImport.update({ where: { id: log.id }, data: { status: "DONE", finishedAt: new Date() } });
    await refreshFollowups();
    return summary;
  } finally {
    await db.replibeeConfig.update({ where: { id: "default" }, data: { syncStartedAt: null, lastSyncAt: new Date(), lastSyncResult: summary as unknown as Prisma.InputJsonValue } });
  }
}

/** The log row webhooks are recorded under: one per Dhaka day. */
async function liveImportId(c: ReplibeeConfigFull, now: Date) {
  const name = `Replibee live — ${dhakaDate(now)}`;
  const found = await db.followupImport.findFirst({ where: { fileName: name, source: "REPLIBEE" }, select: { id: true } });
  if (found) return found.id;
  const created = await db.followupImport.create({
    data: { fileName: name, source: "REPLIBEE", status: "DONE", headers: ROW_HEADERS, uploadedById: await uploaderId(c), finishedAt: now },
    select: { id: true },
  });
  return created.id;
}

type WebhookEnvelope = {
  id: string;
  event: string;
  test?: boolean;
  brand?: { hash_id?: string; name?: string } | null;
  data?: ReplibeeOrder | null;
  changes?: Record<string, { from?: unknown; to?: unknown }> | null;
};

/**
 * One verified webhook delivery. Recorded once per event id (Replibee retries and may send twice). Delivered orders
 * are imported like the sync; an order returned or cancelled after delivery cancels the follow-up messages not yet sent.
 */
export async function handleReplibeeEvent(e: WebhookEnvelope, now = new Date()): Promise<string> {
  const c = await getReplibeeConfig();
  const order = e.data && typeof e.data === "object" && "order_number" in e.data ? e.data : null;
  const brandName = c.brands.find((b) => b.hashId === e.brand?.hash_id)?.name ?? e.brand?.name ?? null;
  const record = async (result: string, detail?: string) => {
    await db.replibeeEvent.create({ data: { id: e.id, event: e.event, brand: brandName, orderNumber: order?.order_number ?? null, result, detail: detail?.slice(0, 500) ?? null } }).catch(() => null);
    return result;
  };
  if (await db.replibeeEvent.findUnique({ where: { id: e.id }, select: { id: true } })) return "duplicate";
  if (e.test) return record("test", "Test delivery received");
  if (!order || !e.event.startsWith("order.")) return record("ignored", "Not an order event");

  try {
    if (isDeliveredOrder(order.status)) {
      const deliveredAt = e.changes?.delivered_at?.to;
      const rows = orderRows(order, brandName, deliveryDay(order, typeof deliveredAt === "string" ? deliveredAt : null));
      const t = await importBatch(await liveImportId(c, now), rows, now);
      await db.followupImport.updateMany({ where: { fileName: `Replibee live — ${dhakaDate(now)}`, source: "REPLIBEE" }, data: { totalRows: { increment: rows.length } } });
      if (t.imported) return record("imported", `${t.imported} line(s)${t.newFollowups ? ", follow-up started" : ""}`);
      if (t.failed) return record("failed", "Couldn't import (phone or product missing) — see Syncs & imports");
      return record("duplicate", "Already imported");
    }
    if (isReversedOrder(order.status)) {
      const lines = await db.followupOrder.findMany({ where: { orderRef: { equals: order.order_number, mode: "insensitive" } }, select: { id: true, customerId: true, cycleId: true } });
      if (!lines.length) return record("ignored", `Status ${order.status} — order not in follow-up`);
      await db.$transaction(async (tx) => {
        await tx.followupOrder.updateMany({ where: { id: { in: lines.map((l) => l.id) } }, data: { status: order.status ?? "returned" } });
        for (const cycleId of new Set(lines.map((l) => l.cycleId).filter((x): x is string => Boolean(x)))) {
          // Only when every product in that follow-up came back.
          const others = await tx.followupOrder.count({ where: { cycleId, NOT: { orderRef: { equals: order.order_number, mode: "insensitive" } } } });
          if (others === 0) {
            await tx.followupStep.updateMany({ where: { cycleId, status: "OPEN" }, data: { status: "CANCELLED", reason: `Order ${order.status?.replace(/_/g, " ")}`, doneAt: now } });
          }
        }
        await refreshCustomers(tx, [...new Set(lines.map((l) => l.customerId))]);
      });
      return record("returned", `Status ${order.status}: unsent follow-ups cancelled`);
    }
    return record("ignored", `Status ${order.status ?? "unknown"}`);
  } catch (err) {
    return record("failed", err instanceof Error ? err.message : "Processing failed");
  }
}

export async function recentReplibeeEvents(take = 12) {
  return db.replibeeEvent.findMany({ orderBy: { receivedAt: "desc" }, take });
}
