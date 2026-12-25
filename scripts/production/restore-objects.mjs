import { createHash } from "node:crypto";
import { readFile, resolve, sep } from "node:fs";
import { promisify } from "node:util";
import { config as loadDotEnv } from "dotenv";
import { CreateBucketCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const readFileAsync = promisify(readFile);
const backupDirectory = process.argv[2] ? resolve(process.argv[2]) : "";
const targetBucket = process.argv[3] ?? "";
if (!backupDirectory || !targetBucket) throw new Error("Usage: restore-objects.mjs <object-backup-directory> <new-empty-bucket>");

const values = process.env;
if (!values.S3_ENDPOINT || !values.S3_BUCKET || !values.S3_ACCESS_KEY_ID || !values.S3_SECRET_ACCESS_KEY) {
  loadDotEnv({ path: resolve(process.cwd(), ".env.production"), quiet: true });
}
const sourceBucket = process.env.S3_BUCKET ?? "";
const endpoint = new URL(process.env.S3_ENDPOINT ?? "");
if (targetBucket === sourceBucket) throw new Error("The restore target must differ from the current source bucket.");
if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(targetBucket)) throw new Error("The restore target bucket name is invalid.");
if (!endpoint.hostname || !process.env.S3_ACCESS_KEY_ID || !process.env.S3_SECRET_ACCESS_KEY) throw new Error("Private S3-compatible storage settings are incomplete.");

const manifest = JSON.parse(await readFileAsync(resolve(backupDirectory, "manifest.json"), "utf8"));
if (manifest.format !== "sitesentinel-object-backup-v1" || manifest.sourceBucket === targetBucket || !Array.isArray(manifest.objects)) {
  throw new Error("The object backup manifest is unsupported or targets its source bucket.");
}
const client = new S3Client({
  endpoint: endpoint.toString(),
  region: process.env.S3_REGION ?? "us-east-1",
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false",
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY },
});

try {
  try {
    await client.send(new HeadBucketCommand({ Bucket: targetBucket }));
  } catch {
    await client.send(new CreateBucketCommand({ Bucket: targetBucket }));
  }
  const existing = await client.send(new ListObjectsV2Command({ Bucket: targetBucket, MaxKeys: 1 }));
  if ((existing.KeyCount ?? 0) !== 0) throw new Error("The restore target bucket is not empty; no object was overwritten.");

  for (const object of manifest.objects) {
    if (typeof object.fileName !== "string" || !/^[0-9]{8}\.object$/.test(object.fileName) || typeof object.key !== "string") {
      throw new Error("The backup manifest contains an invalid object entry.");
    }
    const sourcePath = resolve(backupDirectory, object.fileName);
    if (!sourcePath.startsWith(`${backupDirectory}${sep}`)) throw new Error("An object backup path escaped its directory.");
    const bytes = await readFileAsync(sourcePath);
    const checksum = createHash("sha256").update(bytes).digest("hex");
    if (bytes.byteLength !== object.byteSize || checksum !== object.sha256) throw new Error(`Backup checksum verification failed for ${object.fileName}.`);
    await client.send(new PutObjectCommand({
      Bucket: targetBucket,
      Key: object.key,
      Body: bytes,
      ContentLength: bytes.byteLength,
      ContentType: object.contentType,
      Metadata: object.metadata,
      CacheControl: object.cacheControl,
      ContentDisposition: object.contentDisposition,
      ContentEncoding: object.contentEncoding,
      ContentLanguage: object.contentLanguage,
      Expires: object.expiresAt ? new Date(object.expiresAt) : undefined,
    }));
  }

  let restoredBytes = 0;
  for (const object of manifest.objects) {
    const head = await client.send(new HeadObjectCommand({ Bucket: targetBucket, Key: object.key }));
    const response = await client.send(new GetObjectCommand({ Bucket: targetBucket, Key: object.key }));
    if (!response.Body) throw new Error(`Restored object ${object.fileName} has no body.`);
    const bytes = Buffer.from(await response.Body.transformToByteArray());
    if (bytes.byteLength !== object.byteSize || createHash("sha256").update(bytes).digest("hex") !== object.sha256) {
      throw new Error(`Restored object checksum mismatch for ${object.fileName}.`);
    }
    restoredBytes += head.ContentLength ?? bytes.byteLength;
  }
  console.log(JSON.stringify({ targetBucket, objectCount: manifest.objects.length, restoredBytes, checksumsVerified: manifest.objects.length }));
} finally {
  client.destroy();
}
