import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { config as loadDotEnv } from "dotenv";
import { CreateBucketCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

if (process.env.NODE_ENV === "test") loadDotEnv({ path: resolve(process.cwd(), ".env.test"), quiet: true });
const backupDirectory = process.argv[2] ? resolve(process.argv[2]) : "";
const targetBucket = process.env.PHASE20_RESTORE_BUCKET;
if (!backupDirectory || !targetBucket) throw new Error("Usage: NODE_ENV=test PHASE20_RESTORE_BUCKET=<new-name-test> node scripts/restore-objects-test.mjs <object-backup-directory>");
if (process.env.NODE_ENV !== "test") throw new Error("Object restore rehearsal only runs with NODE_ENV=test.");
if (!/(?:^|[-_])(?:test|restore)(?:[-_]|$)/i.test(targetBucket)) throw new Error("Restore target bucket must visibly include a test or restore suffix.");
const sourceEndpoint = new URL(process.env.S3_ENDPOINT ?? "");
if (sourceEndpoint.hostname !== "127.0.0.1" || sourceEndpoint.port !== "8334" || !/(?:^|[-_])test(?:[-_]|$)/i.test(process.env.S3_BUCKET ?? "") || targetBucket === process.env.S3_BUCKET) throw new Error("Object restore rehearsals are restricted to a separate bucket on the loopback private test object store.");
const manifest = JSON.parse(await readFile(resolve(backupDirectory, "manifest.json"), "utf8"));
if (manifest.format !== "sitesentinel-object-backup-v1" || manifest.sourceBucket === targetBucket || !Array.isArray(manifest.objects)) throw new Error("The backup manifest is unsupported or targets the source bucket.");
const client = createClient();

try {
  await client.send(new HeadBucketCommand({ Bucket: targetBucket }));
} catch {
  await client.send(new CreateBucketCommand({ Bucket: targetBucket }));
}
const existing = await client.send(new ListObjectsV2Command({ Bucket: targetBucket, MaxKeys: 1 }));
if ((existing.KeyCount ?? 0) !== 0) throw new Error("Restore target bucket must be empty; no object was overwritten.");

for (const object of manifest.objects) {
  const bytes = await readFile(resolve(backupDirectory, object.fileName));
  if (bytes.byteLength !== object.byteSize || createHash("sha256").update(bytes).digest("hex") !== object.sha256) throw new Error(`Backup checksum verification failed for ${object.fileName}.`);
  await client.send(new PutObjectCommand({ Bucket: targetBucket, Key: object.key, Body: bytes, ContentLength: bytes.byteLength, ContentType: object.contentType, Metadata: object.metadata, CacheControl: object.cacheControl, ContentDisposition: object.contentDisposition, ContentEncoding: object.contentEncoding, ContentLanguage: object.contentLanguage, Expires: object.expiresAt ? new Date(object.expiresAt) : undefined }));
}

const restored = [];
for (const object of manifest.objects) {
  const head = await client.send(new HeadObjectCommand({ Bucket: targetBucket, Key: object.key }));
  const response = await client.send(new GetObjectCommand({ Bucket: targetBucket, Key: object.key }));
  if (!response.Body) throw new Error(`Restored object ${object.fileName} has no body.`);
  const bytes = Buffer.from(await response.Body.transformToByteArray());
  const checksum = createHash("sha256").update(bytes).digest("hex");
  if (bytes.byteLength !== object.byteSize || checksum !== object.sha256) throw new Error(`Restored object checksum mismatch for ${object.fileName}.`);
  restored.push({ key: object.key, byteSize: head.ContentLength ?? bytes.byteLength, sha256: checksum });
}
console.log(JSON.stringify({ targetBucket, objectCount: restored.length, totalBytes: restored.reduce((sum, object) => sum + object.byteSize, 0), verifiedObjects: restored.length }));

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} for the private object store.`);
  return value;
}

function createClient() {
  return new S3Client({ endpoint: required("S3_ENDPOINT"), region: process.env.S3_REGION ?? "us-east-1", forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false", credentials: { accessKeyId: required("S3_ACCESS_KEY_ID"), secretAccessKey: required("S3_SECRET_ACCESS_KEY") } });
}
