/**
 * WhatsApp follow-up: the business rules (pure). Customers are identified by one normalized WhatsApp number;
 * follow-ups are per customer, open with new purchases, and close when an employee confirms they sent a message.
 * The contact period lasts 30 days from the latest confirmed contact and is worked out from timestamps.
 */

export const CONTACT_PERIOD_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

// ── Phone numbers ────────────────────────────────────────────────────────────────────────────────────────

export type PhoneResult = { ok: true; phone: string } | { ok: false; reason: string };

/**
 * One WhatsApp number per customer, as digits with the country code (8801712345678).
 * Bangladesh mobiles in any common form: +880 1712-345678, 8801712345678, 008801712345678, 01712345678, 1712345678,
 * +88 01712 345678. Other countries only with an explicit + / 00 prefix (8–15 digits).
 */
export function normalizePhone(raw: string | null | undefined): PhoneResult {
  // Bangla digits (০১৭১১…) → ASCII; spreadsheet text markers (a leading ' or =" … "), stray spaces.
  let input = (raw ?? "")
    .replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6))
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .trim()
    .replace(/^=?["'`‘’]+|["'`‘’]+$/g, "")
    .trim();
  if (!input) return { ok: false, reason: "No phone number" };
  // Scientific notation from spreadsheets (8.80171E+12) has lost digits — can't be trusted.
  if (/^\d+(\.\d+)?e\+?\d+$/i.test(input)) return { ok: false, reason: "Phone number was turned into a number by the spreadsheet (e.g. 8.8E+12)" };
  // Two numbers in one cell ("01711-111111 / 01811-222222"): use the first.
  input = input.split(/\s*(?:[/,;|\n]|\bor\b)\s*/i).find((part) => /\d{6}/.test(part.replace(/\D/g, ""))) ?? input;
  // A number stored as 8801711223344.0
  input = input.replace(/\.0+$/, "");
  const international = /^\s*(\+|00)/.test(input);
  let digits = input.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);

  // Bangladesh: 880 + 1[3-9] + 8 digits, from any of: +880 1…, +88 01…, 880 01…, 88 1… (0 dropped), 01…, 1….
  let bd: string | null = null;
  if (/^8800?1\d{9}$/.test(digits)) bd = "880" + digits.replace(/^8800?/, "");
  else if (/^881\d{9}$/.test(digits)) bd = "880" + digits.slice(2);
  else if (/^01\d{9}$/.test(digits)) bd = "88" + digits;
  else if (/^1\d{9}$/.test(digits) && !international) bd = "880" + digits;
  if (bd) {
    return /^8801[3-9]\d{8}$/.test(bd) ? { ok: true, phone: bd } : { ok: false, reason: "Not a valid Bangladesh mobile number" };
  }
  if (international && digits.length >= 8 && digits.length <= 15 && !digits.startsWith("0")) return { ok: true, phone: digits };
  return { ok: false, reason: digits.length ? "Not a valid WhatsApp number" : "No phone number" };
}

/** +880 1712-345678 for Bangladesh numbers, +<digits> otherwise. */
export function formatPhone(phone: string): string {
  const m = /^880(1\d{3})(\d{6})$/.exec(phone);
  return m ? `+880 ${m[1]}-${m[2]}` : `+${phone}`;
}

// ── Dates ────────────────────────────────────────────────────────────────────────────────────────────────

export type DateOrder = "DMY" | "MDY";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function ymd(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null; // 31 Feb
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * A delivery date as YYYY-MM-DD, or null. Understands 2026-12-01 (with or without a time), 01/12/2026 (day first by
 * default, as in Bangladesh; `order = "MDY"` for 12/01/2026), 1-12-2026, 1.12.2026, "1 Dec 2026", "Dec 1, 2026".
 */
export function parseDeliveryDate(raw: string | null | undefined, order: DateOrder = "DMY"): string | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) return ymd(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[T\s,].*)?$/.exec(s);
  if (m) return order === "DMY" ? ymd(+m[3]!, +m[2]!, +m[1]!) : ymd(+m[3]!, +m[1]!, +m[2]!);
  m = /^(\d{1,2})[\s-]+([a-z]{3})[a-z]*\.?[\s-,]+(\d{2,4})/i.exec(s);
  if (m) {
    const mo = MONTHS.indexOf(m[2]!.toLowerCase());
    return mo < 0 ? null : ymd(+m[3]!, mo + 1, +m[1]!);
  }
  m = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{2,4})/i.exec(s);
  if (m) {
    const mo = MONTHS.indexOf(m[1]!.toLowerCase());
    return mo < 0 ? null : ymd(+m[3]!, mo + 1, +m[2]!);
  }
  return null;
}

/** Calendar day (YYYY-MM-DD) of a moment in Asia/Dhaka (UTC+6, no DST). */
export function dhakaDate(at: Date): string {
  return new Date(at.getTime() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// ── Order lines ──────────────────────────────────────────────────────────────────────────────────────────

const key = (s: string | null | undefined) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/**
 * What makes an order line unique. With an order ID: the order + product + variation (an order with three products is
 * three lines). Without one: phone + product + variation + delivery day — so the same file never imports twice, and a
 * same-day repeat of the same product without an order ID is treated as the same purchase (reported as a duplicate).
 */
export function orderDedupeKey(line: { orderRef: string | null; phone: string; productName: string; variation: string | null; deliveredOn: string }): string {
  if (line.orderRef && line.orderRef.trim()) return `id:${key(line.orderRef)}|${key(line.productName)}|${key(line.variation)}`;
  return `nf:${line.phone}|${key(line.productName)}|${key(line.variation)}|${line.deliveredOn}`;
}

// ── CSV rows → validated lines ───────────────────────────────────────────────────────────────────────────

export const IMPORT_FIELDS = [
  { key: "firstName", label: "First name", required: false, hint: "Or map Full name — its first word is used" },
  { key: "lastName", label: "Last name", required: false, hint: "Joined with the first name when there's no full-name column" },
  { key: "fullName", label: "Full name", required: false },
  { key: "phone", label: "WhatsApp / phone number", required: true },
  { key: "productName", label: "Product name", required: true },
  { key: "deliveredOn", label: "Delivery date", required: true },
  { key: "orderRef", label: "Order ID", required: false, hint: "Strongly recommended: stops the same order importing twice" },
  { key: "variation", label: "Product variation", required: false },
  { key: "email", label: "Email", required: false },
  { key: "status", label: "Order status", required: false },
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number]["key"];
export type ColumnMapping = Partial<Record<ImportField, number>>;

const GUESSES: Record<ImportField, RegExp[]> = {
  firstName: [/^first[\s_-]*name$/, /^billing[\s_-]*first[\s_-]*name$/, /^fname$/, /first/],
  lastName: [/^(billing[\s_-]*|shipping[\s_-]*)?(last|sur)[\s_-]*name$/, /^lname$/, /last[\s_-]*name|surname/],
  fullName: [/^(customer|full|billing|shipping|recipient|receiver)?[\s_-]*name$/, /^customer([\s_-]*name)?$/, /^(?!.*\b(first|last|sur|product|item|file|user)).*name/],
  phone: [/whats\s*app/, /^(billing[\s_-]*|shipping[\s_-]*|customer[\s_-]*|recipient[\s_-]*|receiver[\s_-]*)?(phone|mobile|contact|cell)/, /phone|mobile|cell|contact/, /^(?!.*\b(order|invoice|id|tracking|zip|post)).*(number|no\.?)$/],
  productName: [/^product[\s_-]*(name|title)?$/, /^item[\s_-]*(name|desc(ription)?)?$/, /^(line[\s_-]*)?item/, /product|item|parcel[\s_-]*desc|description/],
  deliveredOn: [/deliver/, /^(completed|fulfil+ed)[\s_-]*(date|at|on)?$/, /^date$/, /date/],
  orderRef: [/^order[\s_-]*(id|no|number|#)$/, /^consignment[\s_-]*(id|no)?$/, /^merchant[\s_-]*order[\s_-]*(id|no)?$/, /^(order|invoice)$/, /^#$/, /order|consignment/],
  variation: [/variation|variant|size|colou?r|option/],
  email: [/e-?mail/],
  status: [/^(order[\s_-]*|delivery[\s_-]*|parcel[\s_-]*)?status$/, /status/],
};

/** Share of a column's non-empty sample values that pass `test` (0 when the column is empty). */
function columnScore(rows: readonly (readonly string[])[], col: number, test: (v: string) => boolean): number {
  const values = rows.map((r) => (r[col] ?? "").trim()).filter(Boolean);
  return values.length ? values.filter(test).length / values.length : 0;
}

/**
 * Best guess of which CSV column holds each field (each column used once): by header name, then checked against the
 * values — the phone column is the one whose values really are phone numbers, the delivery date the one with dates.
 */
export function guessMapping(headers: readonly string[], sampleRows: readonly (readonly string[])[] = []): ColumnMapping {
  const norm = headers.map((h) => key(h));
  const used = new Set<number>();
  const out: ColumnMapping = {};
  const order: ImportField[] = ["orderRef", "firstName", "lastName", "phone", "deliveredOn", "email", "status", "variation", "productName", "fullName"];
  for (const field of order) {
    for (const re of GUESSES[field]) {
      const i = norm.findIndex((h, idx) => !used.has(idx) && re.test(h));
      if (i >= 0) {
        out[field] = i;
        used.add(i);
        break;
      }
    }
  }
  if (sampleRows.length) {
    const sample = sampleRows.slice(0, 200);
    const checks: [ImportField, (v: string) => boolean][] = [
      ["phone", (v) => normalizePhone(v).ok],
      ["deliveredOn", (v) => parseDeliveryDate(v) !== null],
    ];
    for (const [field, test] of checks) {
      const current = out[field];
      const currentScore = current === undefined ? 0 : columnScore(sample, current, test);
      if (currentScore >= 0.6) continue;
      // Pick the column whose values fit best (taking it from a weaker guess for another field if needed).
      let best = -1;
      let bestScore = 0;
      for (let c = 0; c < headers.length; c++) {
        const sc = columnScore(sample, c, test);
        if (sc > bestScore) {
          best = c;
          bestScore = sc;
        }
      }
      if (best >= 0 && bestScore >= 0.5 && bestScore > currentScore) {
        for (const f of Object.keys(out) as ImportField[]) if (out[f] === best) delete out[f];
        out[field] = best;
      }
    }
  }
  return out;
}

export function mappingError(mapping: ColumnMapping): string | null {
  if (mapping.phone === undefined) return "Choose the column with the WhatsApp / phone number.";
  if (mapping.productName === undefined) return "Choose the column with the product name.";
  if (mapping.deliveredOn === undefined) return "Choose the column with the delivery date.";
  if (mapping.firstName === undefined && mapping.fullName === undefined) return "Choose the column with the customer's first name or full name.";
  return null;
}

/** One CSV row as the importer sends it to the server: the mapped values (still raw text) and the original cells. */
export type RawImportRow = {
  row: number;
  firstName?: string;
  lastName?: string;
  fullName?: string;
  phone?: string;
  productName?: string;
  deliveredOn?: string;
  orderRef?: string;
  variation?: string;
  email?: string;
  status?: string;
  /** Shop brand (Replibee sync). */
  brand?: string | null;
};

export type ImportLine = {
  row: number;
  phone: string;
  phoneRaw: string;
  firstName: string;
  fullName: string | null;
  email: string | null;
  productName: string;
  variation: string | null;
  deliveredOn: string;
  orderRef: string | null;
  status: string | null;
  brand: string | null;
  dedupeKey: string;
};

export type RowResult = { ok: true; line: ImportLine } | { ok: false; row: number; reason: string; invalidPhone?: boolean; notDelivered?: boolean };

/**
 * Only delivered parcels get follow-ups. An empty status counts as delivered (a "delivered orders" file); Pathao's
 * Delivered / Partial Delivery / Paid count; Return, Cancelled, Pending, In transit, On hold and the like don't.
 */
export function isDeliveredStatus(status: string | null | undefined): boolean {
  const s = (status ?? "").trim().toLowerCase();
  if (!s) return true;
  if (/return|cancel|fail|reject|hold|pending|transit|pick|hub|assign|request|lost|damage/.test(s)) return false;
  return /deliver|complete|paid|success|done|fulfil/.test(s);
}

const clean = (v: string | undefined, max = 300) => {
  const t = (v ?? "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

/** Validates one row (the server re-runs this on every row it receives). */
export function validateRow(r: RawImportRow, order: DateOrder = "DMY"): RowResult {
  if (!isDeliveredStatus(r.status)) return { ok: false, row: r.row, reason: `Not delivered (status: ${(r.status ?? "").trim().slice(0, 40)})`, notDelivered: true };
  const phone = normalizePhone(r.phone);
  if (!phone.ok) return { ok: false, row: r.row, reason: phone.reason, invalidPhone: true };
  const productName = clean(r.productName);
  if (!productName) return { ok: false, row: r.row, reason: "No product name" };
  const deliveredOn = parseDeliveryDate(r.deliveredOn, order);
  if (!deliveredOn) return { ok: false, row: r.row, reason: r.deliveredOn?.trim() ? `Delivery date not understood: "${r.deliveredOn.trim()}"` : "No delivery date" };
  const first = clean(r.firstName, 60);
  const last = clean(r.lastName, 60);
  const fullName = clean(r.fullName, 120) ?? (first && last ? `${first} ${last}` : null);
  const firstName = first ?? (fullName ? fullName.split(" ")[0]! : null);
  if (!firstName) return { ok: false, row: r.row, reason: "No customer name" };
  const orderRef = clean(r.orderRef, 80)?.replace(/^#/, "") || null;
  const variation = clean(r.variation, 120);
  const email = clean(r.email, 160);
  return {
    ok: true,
    line: {
      row: r.row,
      phone: phone.phone,
      phoneRaw: (r.phone ?? "").trim().slice(0, 40),
      firstName,
      fullName,
      email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
      productName,
      variation,
      deliveredOn,
      orderRef,
      status: clean(r.status, 40),
      brand: clean(r.brand ?? undefined, 60),
      dedupeKey: orderDedupeKey({ orderRef, phone: phone.phone, productName, variation, deliveredOn }),
    },
  };
}

/**
 * Splits validated lines of one batch into new lines and duplicates (already imported, or repeated inside the file).
 */
export function splitDuplicates<T extends { dedupeKey: string }>(lines: readonly T[], existingKeys: ReadonlySet<string>): { fresh: T[]; duplicates: T[] } {
  const seen = new Set<string>();
  const fresh: T[] = [];
  const duplicates: T[] = [];
  for (const l of lines) {
    if (existingKeys.has(l.dedupeKey) || seen.has(l.dedupeKey)) duplicates.push(l);
    else {
      seen.add(l.dedupeKey);
      fresh.push(l);
    }
  }
  return { fresh, duplicates };
}

// ── Follow-up rules ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Does a newly imported purchase open (or join) a follow-up? Yes, unless the customer was already contacted on or after
 * the day it was delivered — then the conversation happened after they had it, and it only goes into their history.
 */
export function opensFollowUp(deliveredOn: string, lastContactAt: Date | null): boolean {
  if (!lastContactAt) return true;
  return deliveredOn > dhakaDate(lastContactAt);
}

export type FollowupStatus = "PENDING" | "RECENT" | "EXPIRED" | "NONE";

export function contactExpiresAt(lastContactAt: Date): Date {
  return new Date(lastContactAt.getTime() + CONTACT_PERIOD_DAYS * DAY_MS);
}

export function isWithinContactPeriod(lastContactAt: Date | null, now: Date): boolean {
  return Boolean(lastContactAt) && now < contactExpiresAt(lastContactAt!);
}

/**
 * PENDING: new purchases are waiting for a message (even if contacted recently — check `recentlyContacted`).
 * RECENT: contacted within the last 30 days, nothing new since. EXPIRED: last contact more than 30 days ago, nothing new.
 */
export function followupStatus(c: { pendingSince: Date | null; lastContactAt: Date | null }, now: Date): FollowupStatus {
  if (c.pendingSince) return "PENDING";
  if (!c.lastContactAt) return "NONE";
  return isWithinContactPeriod(c.lastContactAt, now) ? "RECENT" : "EXPIRED";
}

/** Database filters for each status, as moments to compare `lastContactAt` with. */
export function contactPeriodStart(now: Date): Date {
  return new Date(now.getTime() - CONTACT_PERIOD_DAYS * DAY_MS);
}

export function customerType(orderCount: number): "NEW" | "RECURRING" {
  return orderCount > 1 ? "RECURRING" : "NEW";
}

/** Distinct orders among lines: lines sharing an order ID are one order; lines without one count one each. */
export function countOrders(lines: readonly { id: string; orderRef: string | null }[]): number {
  return new Set(lines.map((l) => (l.orderRef ? `ref:${l.orderRef.toLowerCase()}` : `line:${l.id}`))).size;
}

// ── Templates ────────────────────────────────────────────────────────────────────────────────────────────

export const PLACEHOLDERS = [
  { token: "{firstname}", hint: "Customer's first name" },
  { token: "{fullname}", hint: "Full name (first name when unknown)" },
  { token: "{productname}", hint: "The latest product" },
  { token: "{productnames}", hint: "Every product this follow-up covers" },
  { token: "{deliverydate}", hint: "Latest delivery date, e.g. 5 Dec 2026" },
  { token: "{orderid}", hint: "Order ID(s)" },
  { token: "{brand}", hint: "Shop brand, e.g. Mr.WOW" },
] as const;

export type TemplateVars = {
  firstName: string;
  fullName: string | null;
  /** Lines this message is about, newest first. */
  lines: { productName: string; variation: string | null; deliveredOn: string; orderRef: string | null; brand?: string | null }[];
};

export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function formatDay(ymdText: string): string {
  const [y, m, d] = ymdText.split("-").map(Number);
  return `${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m! - 1]} ${y}`;
}

/** Fills {placeholders} (case-insensitive). Unknown ones are left as typed. */
export function renderTemplate(body: string, v: TemplateVars): string {
  const products = [...new Set(v.lines.map((l) => l.productName))];
  const refs = [...new Set(v.lines.map((l) => l.orderRef).filter((r): r is string => Boolean(r)))];
  const latest = v.lines.map((l) => l.deliveredOn).sort().at(-1);
  const values: Record<string, string> = {
    firstname: v.firstName,
    fullname: v.fullName || v.firstName,
    productname: v.lines[0]?.productName ?? "",
    productnames: joinNames(products),
    deliverydate: latest ? formatDay(latest) : "",
    orderid: refs.join(", "),
    brand: joinNames([...new Set(v.lines.map((l) => l.brand).filter((b): b is string => Boolean(b)))]),
  };
  return body.replace(/\{(\w+)\}/g, (all, name: string) => values[name.toLowerCase()] ?? all);
}

/** Placeholders in a template that the system doesn't know (shown as a warning while editing). */
export function unknownPlaceholders(body: string): string[] {
  const known = new Set(PLACEHOLDERS.map((p) => p.token.slice(1, -1)));
  return [...new Set([...body.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!.toLowerCase()).filter((n) => !known.has(n)))];
}

/** WhatsApp Web click-to-chat link. The employee reviews and sends the message themselves. */
export function whatsAppUrl(phone: string, text: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  return `https://web.whatsapp.com/send?phone=${digits}&text=${encodeURIComponent(text)}`;
}
