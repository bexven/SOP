/**
 * Who may change a product (owner's rule, Nov 2026): everyone can view; only Admins and people
 * assigned to the product can edit — and only what their role allows (capabilities still apply).
 * Assigned = the product's owning Media Buyer, the person who added it, or anyone who has (or had) a task on the product.
 * Reviews (Senior approve / needs changes, Product review), comments and orders are not "edits"
 * and stay open to everyone with the matching permission.
 */
export type ProductAssignment = { mediaBuyerId: string | null; createdById?: string | null; assigneeIds: readonly (string | null)[] };

export function isAssignedToProduct(userId: string, p: ProductAssignment): boolean {
  return p.mediaBuyerId === userId || p.createdById === userId || p.assigneeIds.includes(userId);
}

export function canEditProduct(subject: { id: string; role: string; permissions?: readonly string[] }, p: ProductAssignment): boolean {
  return subject.role === "ADMIN" || Boolean(subject.permissions?.includes("product.editAll")) || isAssignedToProduct(subject.id, p);
}

export const VIEW_ONLY_MESSAGE = "You can view this product, but only Admins and people assigned to it can change it.";

/**
 * Who changes the product details (name, brand, prices, links…) after research was submitted: an Admin, or someone
 * with "Edit product details" who may edit this product (assigned / Edit every product).
 */
export function canEditProductDetails(subject: { id: string; role: string; permissions: readonly string[] }, p: ProductAssignment): boolean {
  if (subject.role === "ADMIN") return true;
  return subject.permissions.includes("product.override") && canEditProduct(subject, p);
}

/** Job roles who keep the research task of a product they add (everyone else's goes to a Researcher). */
export const KEEPS_OWN_RESEARCH = ["RESEARCHER", "IMAGE_DESIGNER"] as const;

export function keepsOwnResearch(jobRole: string): boolean {
  return (KEEPS_OWN_RESEARCH as readonly string[]).includes(jobRole);
}

/**
 * Who fills in and submits a product that is still in Research: the research task's assignee, an Admin, or anyone with
 * "Add products" (so whoever adds products — e.g. a designer — can finish the research even when a researcher has it).
 */
export function canWorkOnResearch(subject: { id: string; role: string; permissions: readonly string[] }, task: { assigneeId: string | null }): boolean {
  return subject.role === "ADMIN" || task.assigneeId === subject.id || subject.permissions.includes("product.create");
}
