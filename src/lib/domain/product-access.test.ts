import { describe, expect, it } from "vitest";
import { canEditProduct, canEditProductDetails, canWorkOnResearch, isAssignedToProduct, keepsOwnResearch } from "./product-access";

const p = { mediaBuyerId: "mb", assigneeIds: ["designer", null, "editor"] };

describe("product edit access", () => {
  it("lets Admins edit any product", () => {
    expect(canEditProduct({ id: "boss", role: "ADMIN" }, p)).toBe(true);
  });
  it("lets the media buyer and anyone with a task on it edit", () => {
    expect(isAssignedToProduct("mb", p)).toBe(true);
    expect(canEditProduct({ id: "designer", role: "IMAGE_DESIGNER" }, p)).toBe(true);
    expect(canEditProduct({ id: "editor", role: "VIDEO_EDITOR" }, p)).toBe(true);
  });
  it("leaves everyone else view-only, even with broad permissions", () => {
    expect(canEditProduct({ id: "reviewer", role: "REVIEWER" }, p)).toBe(false);
    expect(canEditProduct({ id: "other-mb", role: "MEDIA_BUYER" }, { mediaBuyerId: null, assigneeIds: [] })).toBe(false);
  });
  it("lets people with 'Edit every product' edit unassigned products", () => {
    expect(canEditProduct({ id: "reviewer", role: "REVIEWER", permissions: ["product.editAll"] }, p)).toBe(true);
  });
});

describe("canEditProductDetails / keepsOwnResearch", () => {
  const p = { mediaBuyerId: "mb", assigneeIds: ["designer"] };
  it("needs Edit product details and an assignment, unless Admin", () => {
    expect(canEditProductDetails({ id: "a", role: "ADMIN", permissions: [] }, p)).toBe(true);
    expect(canEditProductDetails({ id: "designer", role: "IMAGE_DESIGNER", permissions: ["product.override"] }, p)).toBe(true);
    expect(canEditProductDetails({ id: "designer", role: "IMAGE_DESIGNER", permissions: [] }, p)).toBe(false);
    expect(canEditProductDetails({ id: "other", role: "IMAGE_DESIGNER", permissions: ["product.override"] }, p)).toBe(false);
    expect(canEditProductDetails({ id: "other", role: "IMAGE_DESIGNER", permissions: ["product.override", "product.editAll"] }, p)).toBe(true);
  });
  it("researchers and image designers keep their own research", () => {
    expect(keepsOwnResearch("RESEARCHER")).toBe(true);
    expect(keepsOwnResearch("IMAGE_DESIGNER")).toBe(true);
    expect(keepsOwnResearch("MEDIA_BUYER")).toBe(false);
  });
});

describe("canWorkOnResearch", () => {
  const task = { assigneeId: "researcher" };
  it("assignee, Admin or anyone who can add products", () => {
    expect(canWorkOnResearch({ id: "researcher", role: "RESEARCHER", permissions: [] }, task)).toBe(true);
    expect(canWorkOnResearch({ id: "a", role: "ADMIN", permissions: [] }, task)).toBe(true);
    expect(canWorkOnResearch({ id: "shakil", role: "IMAGE_DESIGNER", permissions: ["product.create"] }, task)).toBe(true);
    expect(canWorkOnResearch({ id: "rony", role: "VIDEO_EDITOR", permissions: [] }, task)).toBe(false);
  });
});

describe("the person who added a product", () => {
  it("counts as assigned", () => {
    expect(isAssignedToProduct("shakil", { mediaBuyerId: "mb", createdById: "shakil", assigneeIds: [] })).toBe(true);
    expect(canEditProduct({ id: "shakil", role: "IMAGE_DESIGNER" }, { mediaBuyerId: "mb", createdById: "shakil", assigneeIds: [] })).toBe(true);
  });
});
