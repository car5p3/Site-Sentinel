import { createHash } from "node:crypto";
import { mkdir, open, readdir, writeFile } from "node:fs/promises";
import { resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotEnv } from "dotenv";
import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";

const workspace = resolve(fileURLToPath(new URL("..", import.meta.url)));
if (process.env.NODE_ENV === "test") loadDotEnv({ path: resolve(workspace, ".env.test"), quiet: true });
const destination = process.argv[2] ? resolve(process.argv[2]) : "";
const prefix = process.env.PHASE20_BACKUP_PREFIX ?? "";
if (!destination) throw new Error("Usage: S3_ENDPOINT=... S3_BUCKET=... S3_ACCESS_KEY_ID=... S3_SECRET_ACCESS_KEY=... node scripts/backup-objects.mjs <directory-outside-the-repository>");
if (insideWorkspace(destination)) throw new Error("Object backups must be written outside the repository working tree.");
const bucket = required("S3_BUCKET");
if (process.env.NODE_ENV === "test") {
  const endpoint = new URL(required("S3_ENDPOINT"));
  if (endpoint.hostname !== "127.0.0.1" || endpoint.port !== "8334" || !/(?:^|[-_])test(?:[-_]|$)/i.test(bucket)) throw new Error("Test object backups are restricted to the loopback private test object store and a test bucket.");
}
const client = createClient();
await mkdir(destination, { recursive: true, mode: 0o700 });
if ((await readdir(destination)).length) throw new Error("The object backup destination must be an empty directory.");

const objects = [];
let continuationToken;
do {
  const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix || undefined, ContinuationToken: continuationToken }));
  for (const item of page.Contents ?? []) {
    if (!item.Key || item.Key.endsWith("/")) continue;
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: item.Key }));
    const body = await client.send(new GetObjectCommand({ Bucket: bucket, Key: item.Key }));
    if (!body.Body) throw new Error("The object store returned an empty response stream.");
    const bytes = Buffer.from(await body.Body.transformToByteArray());
    const fileName = `${String(objects.length + 1).padStart(8, "0")}.object`;
    const output = await open(resolve(destination, fileName), "wx", 0o600);
    try { await output.writeFile(bytes); } finally { await output.close(); }
    objects.push({ key: item.Key, fileName, byteSize: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex"), contentType: head.ContentType ?? "application/octet-stream", metadata: head.Metadata ?? {}, cacheControl: head.CacheControl, contentDisposition: head.ContentDisposition, contentEncoding: head.ContentEncoding, contentLanguage: head.ContentLanguage, expiresAt: head.Expires?.toISOString() });
  }
  continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
} while (continuationToken);

const manifest = { format: "sitesentinel-object-backup-v1", sourceBucket: bucket, prefix, createdAt: new Date().toISOString(), objectCount: objects.length, totalBytes: objects.reduce((sum, item) => sum + item.byteSize, 0), objects };
const manifestFile = await open(resolve(destination, "manifest.json"), "wx", 0o600);
try { await manifestFile.writeFile(`${JSON.stringify(manifest, null, 2)}\n`, "utf8"); } finally { await manifestFile.close(); }
console.log(JSON.stringify({ backupDirectory: destination, objectCount: manifest.objectCount, totalBytes: manifest.totalBytes, sourceBucket: bucket, prefix: prefix || null }));

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} for the private object store.`);
  return value;
}

function createClient() {
  return new S3Client({ endpoint: required("S3_ENDPOINT"), region: process.env.S3_REGION ?? "us-east-1", forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false", credentials: { accessKeyId: required("S3_ACCESS_KEY_ID"), secretAccessKey: required("S3_SECRET_ACCESS_KEY") } });
}

function insideWorkspace(target) {
  const path = relative(workspace, target);
  return path === "" || (!path.startsWith(`..${sep}`) && path !== ".." && !path.startsWith(sep));
}
