import { createHmac, timingSafeEqual } from "node:crypto";
import { dhakaDate, type RawImportRow } from "./followup";

/**
 * Replibee (the shop platform) → WhatsApp follow-up. Delivered orders (set by Pathao) come in by webhook as they happen
 * and by the Sync (API, newest first). Each order line becomes one import row, matched like a CSV row.
 */

export const REPLIBEE_API = "https://replibee.com/api/v1/merchant";

/** The part of a Replibee order we use (API and webhook `data` share this shape). */
export type ReplibeeOrder = {
  order_number: string;
  status?: string | null;
  customer?: { name?: string | null; phone?: string | null; email?: string | null } | null;
  items?: { product_name?: string | null; variant_title?: string | null; quantity?: number | null }[] | null;
  courier?: { provider?: string | null; consignment_id?: string | null; status?: string | null } | null;
  timestamps?: { created_at?: string | null; updated_at?: string | null } | null;
};

export type ReplibeeBrand = { hashId: string; name: string };

export const DELIVERED_STATUSES = ["delivered", "partially_delivered"] as const;
/** After delivery, these mean the customer no longer has the product: unsent follow-ups are cancelled. */
export const REVERSED_STATUSES = ["returned", "partially_returned", "pending_return", "cancelled", "refunded"] as const;

export function isDeliveredOrder(status: string | null | undefined): boolean {
  return (DELIVERED_STATUSES as readonly string[]).includes((status ?? "").toLowerCase());
}

export function isReversedOrder(status: string | null | undefined): boolean {
  return (REVERSED_STATUSES as readonly string[]).includes((status ?? "").toLowerCase());
}

/**
 * Delivery day (Dhaka): the webhook's `changes.delivered_at.to` when there is one; otherwise the order's last update
 * (Replibee's order has no delivered date — for past orders the last change is normally the delivery).
 */
export function deliveryDay(order: ReplibeeOrder, deliveredAt?: string | null): string | null {
  const raw = deliveredAt || order.timestamps?.updated_at || order.timestamps?.created_at;
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : dhakaDate(d);
}

/** One import row per order line (quantity doesn't make extra rows). */
export function orderRows(order: ReplibeeOrder, brand: string | null, day: string | null, firstRow = 1): (RawImportRow & { cells: string[]; brand: string | null })[] {
  const items = order.items?.length ? order.items : [{ product_name: "" }];
  const name = (order.customer?.name ?? "").trim();
  return items.map((it, i) => ({
    row: firstRow + i,
    fullName: name,
    phone: order.customer?.phone ?? "",
    email: order.customer?.email ?? "",
    productName: it.product_name ?? "",
    variation: it.variant_title ?? "",
    deliveredOn: day ?? "",
    orderRef: order.order_number,
    status: order.status ?? "",
    brand,
    cells: [order.order_number, name, order.customer?.phone ?? "", it.product_name ?? "", it.variant_title ?? "", day ?? "", order.status ?? "", brand ?? ""],
  }));
}

export const ROW_HEADERS = ["Order number", "Customer", "Phone", "Product", "Variation", "Delivered", "Status", "Brand"];

// ── Webhook signature ────────────────────────────────────────────────────────────────────────────────────

/** `X-Webhook-Signature: t=<unix seconds>,v1=<hex hmac>` → parts. */
export function parseSignature(header: string | null | undefined): { t: number; v1: string[] } | null {
  if (!header) return null;
  let t = NaN;
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.trim().split("=", 2);
    if (k === "t") t = Number(v);
    if (k === "v1" && v) v1.push(v.trim());
  }
  return Number.isFinite(t) && v1.length ? { t, v1 } : null;
}

export function signPayload(secret: string, t: number, body: string): string {
  return createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
}

/**
 * Checks Replibee's signature: HMAC-SHA256 of `t + "." + raw body` with one of our endpoint secrets, and `t` within
 * 5 minutes of now (no replays). Returns why it failed, or null when it's genuine.
 */
export function verifySignature(header: string | null | undefined, body: string, secrets: readonly string[], now: Date, toleranceSec = 300): string | null {
  const sig = parseSignature(header);
  if (!sig) return "missing or malformed signature";
  if (Math.abs(now.getTime() / 1000 - sig.t) > toleranceSec) return "timestamp too old or in the future";
  for (const secret of secrets) {
    if (!secret) continue;
    const expected = Buffer.from(signPayload(secret, sig.t, body), "hex");
    for (const v of sig.v1) {
      const given = Buffer.from(v, "hex");
      if (given.length === expected.length && timingSafeEqual(given, expected)) return null;
    }
  }
  return "signature does not match";
}

/** Valid-looking key / brand id / secret (format checks only; the connection test is the real check). */
export function configErrors(c: { apiKey: string | null; brands: ReplibeeBrand[]; webhookSecrets: string[] }): string[] {
  const errors: string[] = [];
  if (!c.apiKey || !/^api_[A-Za-z0-9]{16,64}$/.test(c.apiKey)) errors.push("The API key looks like api_ followed by letters and digits.");
  if (!c.brands.length) errors.push("Add at least one brand (its ID from Replibee's API tab).");
  for (const b of c.brands) if (!b.hashId.trim() || !b.name.trim()) errors.push("Every brand needs its ID and a name.");
  for (const s of c.webhookSecrets) if (!/^whsec_\S{8,}$/.test(s)) errors.push("Webhook secrets start with whsec_.");
  return errors;
}

/** Shows a stored key without revealing it: api_…a1b2. */
export function maskKey(key: string | null | undefined): string | null {
  return key ? `${key.slice(0, 4)}…${key.slice(-4)}` : null;
}
