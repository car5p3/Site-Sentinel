import { PNG } from "pngjs";
import { assertManagedObjectKey, createManagedObjectKey } from "./object-key";
import { validatePng } from "./png";

const keyInput = {
  userId: "10000000-0000-4000-8000-000000000001",
  websiteId: "20000000-0000-4000-8000-000000000001",
  pageId: "30000000-0000-4000-8000-000000000001",
  viewportId: "40000000-0000-4000-8000-000000000001",
  purpose: "ORDINARY" as const,
  capturedAt: new Date("2026-12-23T12:00:00.000Z"),
  objectId: "50000000-0000-4000-8000-000000000001",
};

describe("private screenshot storage helpers", () => {
  it("creates purpose-scoped object keys and rejects arbitrary paths", () => {
    const key = createManagedObjectKey(keyInput);
    expect(key).toContain(`/screenshots/`);
    expect(() => assertManagedObjectKey(key)).not.toThrow();
    expect(() => assertManagedObjectKey("../../public/screenshot.png")).toThrow("managed key");
  });

  it("accepts a real bounded PNG and rejects malformed screenshot data", () => {
    const png = new PNG({ width: 3, height: 2 });
    png.data.fill(255);
    const bytes = PNG.sync.write(png);
    expect(validatePng(bytes)).toEqual({ width: 3, height: 2 });
    expect(() => validatePng(Buffer.from("not a PNG"))).toThrow("PNG");
  });
});
