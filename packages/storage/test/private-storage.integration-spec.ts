import { randomUUID } from "node:crypto";
import { PrivateS3ObjectStorage } from "../src/private-s3-object-storage";
import { generatedPng } from "./png-fixture";

describe("private S3-compatible screenshot storage (integration)", () => {
  let storage: PrivateS3ObjectStorage;
  const objectKeys: string[] = [];

  beforeAll(() => { storage = new PrivateS3ObjectStorage(); });
  afterEach(async () => { await Promise.all(objectKeys.splice(0).map((key) => storage.deleteObject(key))); });
  afterAll(() => storage?.close());

  it("keeps objects private and reads only through the authenticated client or a short-lived signed URL", async () => {
    await storage.checkReady();
    const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const key = storage.createKey({ userId: ids[0], websiteId: ids[1], pageId: ids[2], viewportId: ids[3], purpose: "ORDINARY", capturedAt: new Date(), objectId: randomUUID() });
    const bytes = generatedPng(13, 7);
    objectKeys.push(key);

    await storage.uploadPng(key, bytes, "ORDINARY");
    await expect(storage.objectExists(key)).resolves.toBe(true);
    await expect(storage.readPng(key)).resolves.toEqual(bytes);

    const signedUrl = await storage.getSignedDownloadUrl(key, 60);
    expect(new URL(signedUrl).searchParams.get("X-Amz-Expires")).toBe("60");
    const anonymousUrl = new URL(signedUrl);
    anonymousUrl.search = "";
    const anonymousResponse = await fetch(anonymousUrl);
    expect(anonymousResponse.status).toBeGreaterThanOrEqual(400);

    const response = await fetch(signedUrl);
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);

    await storage.deleteObject(key);
    objectKeys.splice(objectKeys.indexOf(key), 1);
    await expect(storage.objectExists(key)).resolves.toBe(false);
  });
});
