import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { assertManagedObjectKey, createManagedObjectKey, type ManagedObjectKeyInput } from "./object-key";
import { validatePng } from "./png";

export class ObjectStorageError extends Error {
  constructor(readonly operation: string, message: string, readonly code = "ObjectStorageError", readonly retryable = false) {
    super(message);
    this.name = "ObjectStorageError";
  }
}

export class PrivateS3ObjectStorage {
  private readonly client: S3Client;
  private readonly presignedClient: S3Client;
  private readonly bucket: string;

  constructor(config: Record<string, string | undefined> = process.env) {
    const endpoint = config.S3_ENDPOINT ?? "http://127.0.0.1:8333";
    const presignedEndpoint = config.S3_PRESIGNED_ENDPOINT ?? endpoint;
    const credentials = {
      accessKeyId: config.S3_ACCESS_KEY_ID ?? "sitesentinel_dev",
      secretAccessKey: config.S3_SECRET_ACCESS_KEY ?? "replace-with-a-long-random-s3-secret",
    };
    const common = {
      region: config.S3_REGION ?? "us-east-1",
      credentials,
      forcePathStyle: (config.S3_FORCE_PATH_STYLE ?? "true") === "true",
    };
    this.client = new S3Client({ ...common, endpoint });
    this.presignedClient = presignedEndpoint === endpoint ? this.client : new S3Client({ ...common, endpoint: presignedEndpoint });
    this.bucket = config.S3_BUCKET ?? "sitesentinel-private";
  }

  createKey(input: ManagedObjectKeyInput): string { return createManagedObjectKey(input); }

  async uploadPng(key: string, bytes: Buffer, purpose: ManagedObjectKeyInput["purpose"]): Promise<void> {
    try {
      assertManagedObjectKey(key);
      validatePng(bytes);
      await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: bytes, ContentType: "image/png", Metadata: { purpose: purpose.toLowerCase() } }));
    } catch (error) { throw this.wrap("upload", error); }
  }

  async readPng(key: string): Promise<Buffer> {
    try {
      assertManagedObjectKey(key);
      const response = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      if (!response.Body) throw new ObjectStorageError("download", "The private screenshot object is empty.");
      return Buffer.from(await response.Body.transformToByteArray());
    } catch (error) { throw this.wrap("download", error); }
  }

  async getSignedDownloadUrl(key: string, expiresInSeconds = 60): Promise<string> {
    assertManagedObjectKey(key);
    const expiresIn = Math.min(300, Math.max(1, Math.floor(expiresInSeconds)));
    try { return await getSignedUrl(this.presignedClient, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn }); }
    catch (error) { throw this.wrap("sign", error); }
  }

  async deleteObject(key: string): Promise<void> {
    try {
      assertManagedObjectKey(key);
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (error) { throw this.wrap("delete", error); }
  }

  async objectExists(key: string): Promise<boolean> {
    try {
      assertManagedObjectKey(key);
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (error) {
      if (error && typeof error === "object" && ("$metadata" in error || "name" in error)) {
        const candidate = error as { $metadata?: { httpStatusCode?: number }; name?: string };
        if (candidate.$metadata?.httpStatusCode === 404 || candidate.name === "NotFound" || candidate.name === "NoSuchKey") return false;
      }
      throw this.wrap("head", error);
    }
  }

  async checkReady(): Promise<void> {
    try { await this.client.send(new HeadBucketCommand({ Bucket: this.bucket })); }
    catch (error) { throw this.wrap("readiness", error); }
  }

  close(): void {
    this.client.destroy();
    if (this.presignedClient !== this.client) this.presignedClient.destroy();
  }

  onModuleDestroy(): void { this.close(); }

  private wrap(operation: string, error: unknown): ObjectStorageError {
    if (error instanceof ObjectStorageError) return error;
    const code = error && typeof error === "object" && "name" in error ? String((error as { name: unknown }).name) : "ObjectStorageError";
    return new ObjectStorageError(operation, `Private object storage ${operation} failed.`, code, code === "ServiceUnavailable" || code === "TimeoutError");
  }
}
