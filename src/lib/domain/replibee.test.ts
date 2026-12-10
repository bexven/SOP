import { describe, expect, it } from "vitest";
import { validateRow } from "./followup";
import { configErrors, deliveryDay, isDeliveredOrder, isReversedOrder, maskKey, orderRows, parseSignature, signPayload, verifySignature, type ReplibeeOrder } from "./replibee";

const order: ReplibeeOrder = {
  order_number: "ORD-261208-K7Q2M",
  status: "delivered",
  customer: { name: "Imran Khan", phone: "+8801787965479", email: null },
  items: [
    { product_name: "Water Pump", variant_title: "Large", quantity: 2 },
    { product_name: "Hose", variant_title: null, quantity: 1 },
  ],
  timestamps: { created_at: "2026-12-05T08:00:00Z", updated_at: "2026-12-09T20:30:00Z" },
};

describe("Replibee orders", () => {
  it("one import row per line, matched like a CSV row", () => {
    const rows = orderRows(order, "TimTom", "2026-12-10");
    expect(rows).toHaveLength(2);
    const v = validateRow(rows[0]!);
    expect(v.ok && v.line).toMatchObject({ phone: "8801787965479", productName: "Water Pump", variation: "Large", orderRef: "ORD-261208-K7Q2M", firstName: "Imran", deliveredOn: "2026-12-10" });
  });
  it("delivery day: webhook's delivered_at, else last update (Dhaka day)", () => {
    expect(deliveryDay(order, "2026-12-08T10:00:00Z")).toBe("2026-12-08");
    expect(deliveryDay(order)).toBe("2026-12-10"); // 20:30 UTC = 02:30 next day in Dhaka
    expect(deliveryDay({ order_number: "x" })).toBeNull();
  });
  it("statuses", () => {
    expect(isDeliveredOrder("delivered") && isDeliveredOrder("partially_delivered")).toBe(true);
    expect(isDeliveredOrder("shipped")).toBe(false);
    expect(isReversedOrder("returned") && isReversedOrder("cancelled")).toBe(true);
    expect(isReversedOrder("delivered")).toBe(false);
  });
});

describe("webhook signature", () => {
  const secret = "whsec_test1234567890";
  const body = JSON.stringify({ id: "evt_1", event: "order.status_changed" });
  const now = new Date("2026-12-10T10:00:00Z");
  const t = Math.floor(now.getTime() / 1000);
  it("accepts a genuine signature from any configured secret", () => {
    const header = `t=${t},v1=${signPayload(secret, t, body)}`;
    expect(parseSignature(header)?.t).toBe(t);
    expect(verifySignature(header, body, ["whsec_other12345", secret], now)).toBeNull();
  });
  it("rejects a changed body, a wrong secret, an old timestamp and a missing header", () => {
    const header = `t=${t},v1=${signPayload(secret, t, body)}`;
    expect(verifySignature(header, body + " ", [secret], now)).toMatch(/does not match/);
    expect(verifySignature(header, body, ["whsec_wrong123456"], now)).toMatch(/does not match/);
    expect(verifySignature(header, body, [secret], new Date(now.getTime() + 6 * 60_000))).toMatch(/timestamp/);
    expect(verifySignature(null, body, [secret], now)).toMatch(/missing/);
  });
});

describe("settings", () => {
  it("checks formats and masks the key", () => {
    expect(configErrors({ apiKey: "api_abcdefghijklmnopqrstuvwxyz123456", brands: [{ hashId: "b1", name: "TimTom" }], webhookSecrets: ["whsec_abcdefgh123"] })).toEqual([]);
    expect(configErrors({ apiKey: "nope", brands: [], webhookSecrets: ["x"] })).toHaveLength(3);
    expect(maskKey("api_abcdefghijklmnopqrstuvwxyz123456")).toBe("api_…3456");
  });
});
