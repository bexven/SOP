import { describe, expect, it } from "vitest";
import {
  countOrders,
  customerType,
  dhakaDate,
  followupStatus,
  formatPhone,
  guessMapping,
  isDeliveredStatus,
  mappingError,
  normalizePhone,
  opensFollowUp,
  orderDedupeKey,
  parseDeliveryDate,
  renderTemplate,
  splitDuplicates,
  unknownPlaceholders,
  validateRow,
  whatsAppUrl,
} from "./followup";

const phone = (s: string) => {
  const r = normalizePhone(s);
  return r.ok ? r.phone : null;
};

describe("normalizePhone", () => {
  it("gives every Bangladesh format the same number", () => {
    for (const s of ["+880 1712-345678", "8801712345678", "008801712345678", "01712345678", "1712345678", "+88 01712 345678", "880 01712345678", " 017-1234-5678 ", "(+880) 1712 345 678"]) {
      expect(phone(s), s).toBe("8801712345678");
    }
  });
  it("cleans spreadsheet and typing quirks", () => {
    for (const s of ["'+8801787965479", "=\"01787965479\"", "+88 01787-965479", "+88-01787965479", "881787965479", "8801787965479.0", "০১৭৮৭৯৬৫৪৭৯", "01787965479 / 01811223344", "01787965479, 01811223344", "Mobile: 01787 965479", "\u202a+880 1787-965479\u202c"]) {
      expect(phone(s), s).toBe("8801787965479");
    }
  });
  it("rejects invalid and spreadsheet-mangled numbers", () => {
    expect(phone("")).toBeNull();
    expect(phone("0171234567")).toBeNull(); // 10 digits
    expect(phone("01212345678")).toBeNull(); // 012 isn't a mobile prefix
    expect(phone("8.80171E+12")).toBeNull();
    expect(phone("12345")).toBeNull();
  });
  it("accepts other countries only with + or 00", () => {
    expect(phone("+1 415 555 2671")).toBe("14155552671");
    expect(phone("0044 7911 123456")).toBe("447911123456");
    expect(phone("4155552671")).toBeNull();
  });
  it("formats for display", () => {
    expect(formatPhone("8801712345678")).toBe("+880 1712-345678");
    expect(formatPhone("14155552671")).toBe("+14155552671");
  });
});

describe("parseDeliveryDate", () => {
  it("reads common formats, day first by default", () => {
    expect(parseDeliveryDate("2026-12-01")).toBe("2026-12-01");
    expect(parseDeliveryDate("2026-12-01 14:30:00")).toBe("2026-12-01");
    expect(parseDeliveryDate("2026-12-01T08:00:00Z")).toBe("2026-12-01");
    expect(parseDeliveryDate("01/12/2026")).toBe("2026-12-01");
    expect(parseDeliveryDate("1-12-26")).toBe("2026-12-01");
    expect(parseDeliveryDate("1.12.2026")).toBe("2026-12-01");
    expect(parseDeliveryDate("1 Dec 2026")).toBe("2026-12-01");
    expect(parseDeliveryDate("December 1, 2026")).toBe("2026-12-01");
    expect(parseDeliveryDate("12/01/2026", "MDY")).toBe("2026-12-01");
  });
  it("rejects impossible dates", () => {
    expect(parseDeliveryDate("31/02/2026")).toBeNull();
    expect(parseDeliveryDate("13/13/2026")).toBeNull();
    expect(parseDeliveryDate("yesterday")).toBeNull();
    expect(parseDeliveryDate("")).toBeNull();
  });
});

describe("dedupe keys", () => {
  const base = { phone: "8801712345678", productName: "Baby Bag", variation: null, deliveredOn: "2026-12-01" };
  it("uses order ID + product when there is an order ID (case and spacing don't matter)", () => {
    expect(orderDedupeKey({ ...base, orderRef: "1001" })).toBe(orderDedupeKey({ ...base, orderRef: " 1001 ", productName: "baby  bag" }));
    expect(orderDedupeKey({ ...base, orderRef: "1001" })).not.toBe(orderDedupeKey({ ...base, orderRef: "1001", productName: "Toy" }));
  });
  it("falls back to phone + product + delivery day", () => {
    expect(orderDedupeKey({ ...base, orderRef: null })).toBe("nf:8801712345678|baby bag||2026-12-01");
    expect(orderDedupeKey({ ...base, orderRef: null })).not.toBe(orderDedupeKey({ ...base, orderRef: null, deliveredOn: "2026-12-02" }));
  });
  it("splits duplicates already imported or repeated in the file", () => {
    const lines = [{ dedupeKey: "a" }, { dedupeKey: "b" }, { dedupeKey: "a" }, { dedupeKey: "c" }];
    const r = splitDuplicates(lines, new Set(["c"]));
    expect(r.fresh.map((l) => l.dedupeKey)).toEqual(["a", "b"]);
    expect(r.duplicates.map((l) => l.dedupeKey)).toEqual(["a", "c"]);
  });
});

describe("validateRow", () => {
  it("builds a clean line, taking the first name from the full name", () => {
    const r = validateRow({ row: 2, fullName: "  Rahima   Akter ", phone: "01712-345678", productName: "Baby Bag", deliveredOn: "05/12/2026", orderRef: "#1001" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.line).toMatchObject({ firstName: "Rahima", fullName: "Rahima Akter", phone: "8801712345678", deliveredOn: "2026-12-05", orderRef: "1001" });
  });
  it("joins first and last name when there's no full name", () => {
    const r = validateRow({ row: 2, firstName: "Karim", lastName: "Uddin", phone: "01811223344", productName: "Toy", deliveredOn: "2026-12-05" });
    expect(r.ok && r.line.fullName).toBe("Karim Uddin");
  });
  it("reports why a row can't be imported", () => {
    expect(validateRow({ row: 3, firstName: "A", phone: "123", productName: "X", deliveredOn: "2026-12-01" })).toMatchObject({ ok: false, invalidPhone: true });
    expect(validateRow({ row: 4, firstName: "A", phone: "01712345678", productName: "", deliveredOn: "2026-12-01" })).toMatchObject({ ok: false, reason: "No product name" });
    expect(validateRow({ row: 5, firstName: "A", phone: "01712345678", productName: "X", deliveredOn: "soon" })).toMatchObject({ ok: false });
    expect(validateRow({ row: 6, phone: "01712345678", productName: "X", deliveredOn: "2026-12-01" })).toMatchObject({ ok: false, reason: "No customer name" });
  });
});

describe("delivered status", () => {
  it("keeps delivered rows and skips returns, cancellations and parcels on the way", () => {
    for (const s of ["", "Delivered", "delivered", "Partial Delivery", "Partial_Delivery", "Paid", "Completed"]) expect(isDeliveredStatus(s), s).toBe(true);
    for (const s of ["Return", "Returned", "Paid Return", "Cancelled", "Pending", "In Transit", "Pickup Requested", "On Hold", "Delivery Failed", "At the Sorting HUB"]) expect(isDeliveredStatus(s), s).toBe(false);
    expect(validateRow({ row: 2, firstName: "A", phone: "01712345678", productName: "X", deliveredOn: "2026-12-01", status: "Return" })).toMatchObject({ ok: false, notDelivered: true });
  });
  it("recognises a Pathao export", () => {
    const m = guessMapping(["Consignment ID", "Merchant Order ID", "Recipient Name", "Recipient Phone", "Recipient Address", "Item Description", "Order Status", "Delivered At"]);
    // Consignment ID is always filled in on Pathao (Merchant Order ID often isn't).
    expect(m).toMatchObject({ orderRef: 0, fullName: 2, phone: 3, productName: 5, status: 6, deliveredOn: 7 });
  });
});

describe("column mapping", () => {
  it("guesses a WooCommerce-style export", () => {
    const m = guessMapping(["Order ID", "Billing First Name", "Billing Last Name", "Billing Phone", "Product Name", "Variation", "Delivered Date", "Order Status", "Email"]);
    expect(m).toMatchObject({ orderRef: 0, firstName: 1, lastName: 2, phone: 3, productName: 4, variation: 5, deliveredOn: 6, status: 7, email: 8 });
    expect(m.fullName).toBeUndefined();
    expect(guessMapping(["Customer Name", "Phone", "Product", "Date"])).toMatchObject({ fullName: 0, phone: 1, productName: 2, deliveredOn: 3 });
    expect(mappingError(m)).toBeNull();
  });
  it("never takes the order number for the phone, and checks the values", () => {
    const headers = ["Order Number", "Customer Name", "Email", "Customer Phone", "Address", "City", "Product", "Delivery Date"];
    expect(guessMapping(headers)).toMatchObject({ orderRef: 0, phone: 3 });
    // Headers give nothing away: the column whose values are phone numbers / dates wins.
    const rows = [
      ["ORD-261208-D2MWG", "Imran Khan", "", "'+8801787965479", "Savar", "Dhaka", "Pump", "08/12/2026"],
      ["ORD-261208-L3FZR", "Sirajum Monira", "", "01708906708", "Banani", "Dhaka", "Lamp", "08/12/2026"],
    ];
    const m = guessMapping(["Ref", "Name", "E", "Contact info", "Addr", "City", "Product", "When"], rows);
    expect(m.phone).toBe(3);
    expect(m.deliveredOn).toBe(7);
    const wrong = guessMapping(["Order Number", "Name", "Number 2", "Phone", "Address", "City", "Product", "Delivery Date"], [["ORD-1", "A", "", "01708906708", "x", "y", "z", "08/12/2026"]]);
    expect(wrong.phone).toBe(3);
  });
  it("asks for the required columns", () => {
    expect(mappingError({})).toMatch(/phone/);
    expect(mappingError({ phone: 0, productName: 1, deliveredOn: 2 })).toMatch(/name/);
  });
});

describe("follow-up rules", () => {
  const now = new Date("2026-12-20T06:00:00Z");
  it("a new purchase opens a follow-up unless they were contacted on or after its delivery day", () => {
    expect(opensFollowUp("2026-12-01", null)).toBe(true);
    // Dec 1 purchase, contacted Dec 3 → an older line imported late stays history only.
    expect(opensFollowUp("2026-12-01", new Date("2026-12-03T05:00:00Z"))).toBe(false);
    // Dec 10 repeat purchase after the Dec 3 contact → new opportunity, even inside the 30 days.
    expect(opensFollowUp("2026-12-10", new Date("2026-12-03T05:00:00Z"))).toBe(true);
  });
  it("uses the Dhaka day of the contact", () => {
    expect(dhakaDate(new Date("2026-12-03T19:00:00Z"))).toBe("2026-12-04");
  });
  it("works out the status from timestamps (30 days from the latest contact)", () => {
    expect(followupStatus({ pendingSince: new Date(), lastContactAt: null }, now)).toBe("PENDING");
    expect(followupStatus({ pendingSince: new Date(), lastContactAt: new Date("2026-12-18T00:00:00Z") }, now)).toBe("PENDING");
    expect(followupStatus({ pendingSince: null, lastContactAt: new Date("2026-11-21T07:00:00Z") }, now)).toBe("RECENT");
    expect(followupStatus({ pendingSince: null, lastContactAt: new Date("2026-11-20T05:00:00Z") }, now)).toBe("EXPIRED");
    expect(followupStatus({ pendingSince: null, lastContactAt: null }, now)).toBe("NONE");
  });
  it("counts orders and customer type", () => {
    expect(countOrders([{ id: "1", orderRef: "A" }, { id: "2", orderRef: "a" }, { id: "3", orderRef: null }, { id: "4", orderRef: null }])).toBe(3);
    expect(customerType(1)).toBe("NEW");
    expect(customerType(2)).toBe("RECURRING");
  });
});

describe("templates and WhatsApp", () => {
  const vars = {
    firstName: "Rahima",
    fullName: null,
    lines: [
      { productName: "Educational Toy", variation: null, deliveredOn: "2026-12-10", orderRef: "1002" },
      { productName: "Baby Protector", variation: null, deliveredOn: "2026-12-01", orderRef: "1001" },
      { productName: "Baby Protector", variation: "Blue", deliveredOn: "2026-12-01", orderRef: "1001" },
    ],
  };
  it("fills every placeholder", () => {
    expect(renderTemplate("Hi {firstname} ({FullName}): {productnames} · {productname} · {deliverydate} · {orderid} · {unknown}", vars)).toBe(
      "Hi Rahima (Rahima): Educational Toy and Baby Protector · Educational Toy · 10 Dec 2026 · 1002, 1001 · {unknown}",
    );
    expect(unknownPlaceholders("{firstname} {unknown} {Other}")).toEqual(["unknown", "other"]);
  });
  it("builds an encoded WhatsApp Web link with digits only", () => {
    expect(whatsAppUrl("8801712345678", "Hi Rahima & co? 😊\nThanks")).toBe(
      "https://web.whatsapp.com/send?phone=8801712345678&text=Hi%20Rahima%20%26%20co%3F%20%F0%9F%98%8A%0AThanks",
    );
    expect(whatsAppUrl("12", "x")).toBeNull();
  });
});
