import { randomUUID } from "node:crypto";

export type ManagedObjectPurpose = "ORDINARY" | "BASELINE" | "DIFFERENCE" | "TEMPORARY";

export interface ManagedObjectKeyInput {
  userId: string;
  websiteId: string;
  pageId: string;
  viewportId: string;
  purpose: ManagedObjectPurpose;
  capturedAt: Date;
  objectId?: string;
}

const purposeFolders: Record<ManagedObjectPurpose, string> = {
  ORDINARY: "screenshots",
  BASELINE: "baselines",
  DIFFERENCE: "differences",
  TEMPORARY: "processing",
};

export function createManagedObjectKey(input: ManagedObjectKeyInput): string {
  for (const [name, value] of Object.entries({ userId: input.userId, websiteId: input.websiteId, pageId: input.pageId, viewportId: input.viewportId })) {
    if (!isUuid(value)) throw new Error(`${name} must be a UUID.`);
  }
  if (!Number.isFinite(input.capturedAt.getTime())) throw new Error("capturedAt must be a valid date.");
  const objectId = input.objectId ?? randomUUID();
  if (!isUuid(objectId)) throw new Error("objectId must be a UUID.");
  const stamp = input.capturedAt.toISOString().replace(/[:.]/g, "-");
  return `users/${input.userId}/websites/${input.websiteId}/pages/${input.pageId}/viewports/${input.viewportId}/${purposeFolders[input.purpose]}/${stamp}-${objectId}.png`;
}

export function assertManagedObjectKey(key: string): void {
  if (key.length > 1024 || key.startsWith("/") || key.includes("\\") || key.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error("The storage object key is not a managed key.");
  }
  const parts = key.split("/");
  if (parts.length !== 10 || parts[0] !== "users" || parts[2] !== "websites" || parts[4] !== "pages" || parts[6] !== "viewports" || !Object.values(purposeFolders).includes(parts[8] ?? "") || !/^[0-9TzZ-]+-[0-9a-f-]{36}\.png$/i.test(parts[9] ?? "") || ![parts[1], parts[3], parts[5], parts[7]].every((part) => isUuid(part ?? ""))) {
    throw new Error("The storage object key is not a managed key.");
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
