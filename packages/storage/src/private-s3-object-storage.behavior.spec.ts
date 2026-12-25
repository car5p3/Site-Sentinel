import { GetObjectCommand, HeadBucketCommand, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { PNG } from "pngjs";
import { defaultWebsiteStorageQuotaFromEnvironment, storageLimitsFromEnvironment } from "./config";
import { assertManagedObjectKey, createManagedObjectKey } from "./object-key";
import { ObjectStorageError, PrivateS3ObjectStorage } from "./private-s3-object-storage";
import { validatePng } from "./png";

jest.mock("@aws-sdk/client-s3", () => {
  const instances: Array<{ send: jest.Mock; destroy: jest.Mock; options: unknown }> = [];
  const MockS3Client = jest.fn().mockImplementation((options: unknown) => {
    const instance = { send: jest.fn(), destroy: jest.fn(), options };
    instances.push(instance);
    return instance;
  });
  class MockCommand { constructor(readonly input: unknown) {} }
  return { __instances: instances, S3Client: MockS3Client, DeleteObjectCommand: MockCommand, GetObjectCommand: MockCommand, HeadBucketCommand: MockCommand, HeadObjectCommand: MockCommand, PutObjectCommand: MockCommand };
});

jest.mock("@aws-sdk/s3-request-presigner", () => ({ getSignedUrl: jest.fn() }));

const sdk = jest.requireMock("@aws-sdk/client-s3") as {
  __instances: Array<{ send: jest.Mock; destroy: jest.Mock; options: unknown }>;
  S3Client: jest.Mock;
};
const keyInput = {
  userId: "10000000-0000-4000-8000-000000000001",
  websiteId: "20000000-0000-4000-8000-000000000001",
  pageId: "30000000-0000-4000-8000-000000000001",
  viewportId: "40000000-0000-4000-8000-000000000001",
  purpose: "ORDINARY" as const,
  capturedAt: new Date("2026-12-23T12:00:00.000Z"),
  objectId: "50000000-0000-4000-8000-000000000001",
};

describe("private S3 screenshot storage behavior", () => {
  const environmentKeys = ["STORAGE_DEFAULT_WEBSITE_QUOTA_BYTES", "STORAGE_MAX_OBJECT_BYTES", "STORAGE_MAX_IMAGE_WIDTH", "STORAGE_MAX_IMAGE_HEIGHT", "STORAGE_MAX_IMAGE_PIXELS", "STORAGE_SIGNED_URL_TTL_SECONDS"] as const;
  const originalEnvironment = new Map(environmentKeys.map((key) => [key, process.env[key]]));

  beforeEach(() => {
    sdk.__instances.length = 0;
    sdk.S3Client.mockClear();
    jest.mocked(getSignedUrl).mockReset();
    for (const key of environmentKeys) delete process.env[key];
  });

  afterEach(() => restoreEnvironment());

  it("uses defaults, accepts bounded positive limits, and rejects malformed quotas and limits", () => {
    expect(defaultWebsiteStorageQuotaFromEnvironment()).toBe(5n * 1024n * 1024n * 1024n);
    expect(storageLimitsFromEnvironment()).toMatchObject({ maximumBytes: 20 * 1024 * 1024, maximumWidth: 4096, maximumHeight: 8192, maximumPixels: 6_000_000, signedUrlTtlSeconds: 60 });

    process.env.STORAGE_DEFAULT_WEBSITE_QUOTA_BYTES = String(100n * 1024n * 1024n);
    process.env.STORAGE_MAX_OBJECT_BYTES = "2048";
    process.env.STORAGE_MAX_IMAGE_WIDTH = "1200";
    process.env.STORAGE_MAX_IMAGE_HEIGHT = "900";
    process.env.STORAGE_MAX_IMAGE_PIXELS = "1000000";
    process.env.STORAGE_SIGNED_URL_TTL_SECONDS = "300";
    expect(defaultWebsiteStorageQuotaFromEnvironment()).toBe(100n * 1024n * 1024n);
    expect(storageLimitsFromEnvironment()).toMatchObject({ maximumBytes: 2048, maximumWidth: 1200, maximumHeight: 900, maximumPixels: 1_000_000, signedUrlTtlSeconds: 300 });

    process.env.STORAGE_DEFAULT_WEBSITE_QUOTA_BYTES = "invalid";
    expect(() => defaultWebsiteStorageQuotaFromEnvironment()).toThrow("positive integer");
    process.env.STORAGE_DEFAULT_WEBSITE_QUOTA_BYTES = "1";
    expect(() => defaultWebsiteStorageQuotaFromEnvironment()).toThrow("between 100 MiB and 1 TiB");
    process.env.STORAGE_DEFAULT_WEBSITE_QUOTA_BYTES = String(1024n * 1024n * 1024n * 1024n + 1n);
    expect(() => defaultWebsiteStorageQuotaFromEnvironment()).toThrow("between 100 MiB and 1 TiB");
    process.env.STORAGE_MAX_OBJECT_BYTES = "0";
    expect(() => storageLimitsFromEnvironment()).toThrow("positive integer");
    process.env.STORAGE_MAX_OBJECT_BYTES = "not-a-number";
    expect(() => storageLimitsFromEnvironment()).toThrow("positive integer");
    process.env.STORAGE_MAX_OBJECT_BYTES = "9007199254740992";
    expect(() => storageLimitsFromEnvironment()).toThrow("positive integer");
  });

  it("creates scoped keys and rejects invalid IDs, dates, object IDs, and path forms", () => {
    const key = createManagedObjectKey(keyInput);
    expect(key).toContain("/screenshots/");
    expect(() => assertManagedObjectKey(key)).not.toThrow();
    expect(() => createManagedObjectKey({ ...keyInput, userId: "not-a-uuid" })).toThrow("userId must be a UUID");
    expect(() => createManagedObjectKey({ ...keyInput, capturedAt: new Date("bad-date") })).toThrow("capturedAt must be a valid date");
    expect(() => createManagedObjectKey({ ...keyInput, objectId: "bad-id" })).toThrow("objectId must be a UUID");
    for (const unsafe of ["../../outside.png", "/root/file.png", "users\\outside", "users//websites", `users/${keyInput.userId}/bad`]) {
      expect(() => assertManagedObjectKey(unsafe)).toThrow("managed key");
    }
    expect(() => assertManagedObjectKey("a".repeat(1025))).toThrow("managed key");
  });

  it("validates PNG signatures, decoding, byte limits, dimensions, and pixel limits", () => {
    const bytes = createPng(3, 2);
    expect(validatePng(bytes)).toEqual({ width: 3, height: 2 });
    expect(() => validatePng(Buffer.alloc(32))).toThrow("file size");
    expect(() => validatePng(bytes, { maximumBytes: bytes.byteLength - 1, maximumWidth: 4096, maximumHeight: 8192, maximumPixels: 6_000_000, signedUrlTtlSeconds: 60 })).toThrow("file size");
    expect(() => validatePng(Buffer.concat([Buffer.from([0, 1, 2, 3, 4, 5, 6, 7]), bytes.subarray(8)]))).toThrow("Only valid PNG");
    expect(() => validatePng(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(40)]))).toThrow("corrupt or invalid");
    expect(() => validatePng(bytes, { maximumBytes: 1000, maximumWidth: 2, maximumHeight: 8192, maximumPixels: 6_000_000, signedUrlTtlSeconds: 60 })).toThrow("dimensions");
    expect(() => validatePng(bytes, { maximumBytes: 1000, maximumWidth: 4096, maximumHeight: 1, maximumPixels: 6_000_000, signedUrlTtlSeconds: 60 })).toThrow("dimensions");
    expect(() => validatePng(bytes, { maximumBytes: 1000, maximumWidth: 4096, maximumHeight: 8192, maximumPixels: 5, signedUrlTtlSeconds: 60 })).toThrow("dimensions");
  });

  it("uploads and reads a valid private PNG while wrapping storage errors without exposing provider messages", async () => {
    const { storage, client, key } = createStorage();
    const bytes = createPng(3, 2);
    await expect(storage.uploadPng(key, bytes, "BASELINE")).resolves.toBeUndefined();
    expect(client.send.mock.calls[0]?.[0]).toBeInstanceOf(PutObjectCommand);
    expect((client.send.mock.calls[0]?.[0] as PutObjectCommand).input).toMatchObject({ Bucket: "sitesentinel-test-private", Key: key, ContentType: "image/png", Metadata: { purpose: "baseline" } });
    client.send.mockResolvedValueOnce({ Body: { transformToByteArray: async () => bytes } });
    await expect(storage.readPng(key)).resolves.toEqual(bytes);
    client.send.mockRejectedValueOnce(Object.assign(new Error("private provider token"), { name: "ServiceUnavailable" }));
    await expect(storage.readPng(key)).rejects.toMatchObject({ operation: "download", retryable: true, message: "Private object storage download failed." });
    client.send.mockResolvedValueOnce({});
    await expect(storage.readPng(key)).rejects.toBeInstanceOf(ObjectStorageError);
    await expect(storage.uploadPng("../escape.png", bytes, "ORDINARY")).rejects.toMatchObject({ operation: "upload", retryable: false });
    expect(client.send.mock.calls.map(([command]) => command)).not.toContainEqual(expect.objectContaining({ input: expect.objectContaining({ Key: "../escape.png" }) }));
  });

  it("clamps signed-link lifetime, supports separate signing endpoints, and handles signing failures", async () => {
    const { storage, key, clients } = createStorage({ S3_PRESIGNED_ENDPOINT: "http://127.0.0.1:8335", S3_ENDPOINT: "http://127.0.0.1:8334" });
    jest.mocked(getSignedUrl).mockResolvedValue("https://private.invalid/signed");
    await expect(storage.getSignedDownloadUrl(key, -5)).resolves.toBe("https://private.invalid/signed");
    expect(getSignedUrl).toHaveBeenCalledWith(clients[1], expect.any(GetObjectCommand), { expiresIn: 1 });
    await storage.getSignedDownloadUrl(key, 900);
    expect(getSignedUrl).toHaveBeenLastCalledWith(clients[1], expect.any(GetObjectCommand), { expiresIn: 300 });
    await expect(storage.getSignedDownloadUrl("bad/key")).rejects.toThrow("managed key");
    jest.mocked(getSignedUrl).mockRejectedValueOnce(Object.assign(new Error("signature secret"), { name: "TimeoutError" }));
    await expect(storage.getSignedDownloadUrl(key, 60)).rejects.toMatchObject({ operation: "sign", retryable: true, message: "Private object storage sign failed." });
  });

  it("deletes objects, distinguishes missing objects from provider failures, and checks readiness", async () => {
    const { storage, client, key } = createStorage();
    await expect(storage.deleteObject(key)).resolves.toBeUndefined();
    expect(client.send.mock.calls[0]?.[0]).toBeInstanceOf(DeleteObjectCommand);
    await expect(storage.objectExists(key)).resolves.toBe(true);
    client.send.mockRejectedValueOnce(Object.assign(new Error("missing"), { name: "NotFound", $metadata: { httpStatusCode: 404 } }));
    await expect(storage.objectExists(key)).resolves.toBe(false);
    client.send.mockRejectedValueOnce(Object.assign(new Error("missing"), { name: "NoSuchKey" }));
    await expect(storage.objectExists(key)).resolves.toBe(false);
    client.send.mockRejectedValueOnce(Object.assign(new Error("provider detail"), { name: "AccessDenied" }));
    await expect(storage.objectExists(key)).rejects.toMatchObject({ operation: "head", retryable: false, message: "Private object storage head failed." });
    await expect(storage.checkReady()).resolves.toBeUndefined();
    expect(client.send.mock.calls.at(-1)?.[0]).toBeInstanceOf(HeadBucketCommand);
    client.send.mockRejectedValueOnce(Object.assign(new Error("provider detail"), { name: "TimeoutError" }));
    await expect(storage.checkReady()).rejects.toMatchObject({ operation: "readiness", retryable: true, message: "Private object storage readiness failed." });
    await expect(storage.deleteObject("../escape.png")).rejects.toMatchObject({ operation: "delete", retryable: false });
  });

  it("closes both clients when signing uses a separate endpoint", () => {
    const { storage, clients } = createStorage({ S3_PRESIGNED_ENDPOINT: "http://127.0.0.1:8335", S3_ENDPOINT: "http://127.0.0.1:8334" });
    storage.onModuleDestroy();
    expect(clients).toHaveLength(2);
    expect(clients.every((client) => client.destroy.mock.calls.length === 1)).toBe(true);
  });

  function restoreEnvironment() {
    for (const [key, value] of originalEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

function createStorage(config: Record<string, string> = {}) {
  const storage = new PrivateS3ObjectStorage({ S3_ENDPOINT: "http://127.0.0.1:8334", S3_BUCKET: "sitesentinel-test-private", ...config });
  const clients = sdk.__instances.slice(-sdk.S3Client.mock.results.length).map((instance) => instance);
  const client = clients[0]!;
  const key = createManagedObjectKey(keyInput);
  return { storage, client, clients, key };
}

function createPng(width: number, height: number): Buffer {
  const png = new PNG({ width, height });
  png.data.fill(255);
  return PNG.sync.write(png);
}
