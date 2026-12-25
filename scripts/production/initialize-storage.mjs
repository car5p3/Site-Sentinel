import { CreateBucketCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";

const bucket = required("S3_BUCKET");
const client = new S3Client({
  endpoint: required("S3_ENDPOINT"),
  region: process.env.S3_REGION ?? "us-east-1",
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false",
  credentials: {
    accessKeyId: required("S3_ACCESS_KEY_ID"),
    secretAccessKey: required("S3_SECRET_ACCESS_KEY"),
  },
});

try {
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
    console.log(JSON.stringify({ event: "private_storage_bucket_ready", created: false }));
  } catch (error) {
    if (!isMissingBucket(error)) throw error;
    try {
      await client.send(new CreateBucketCommand({ Bucket: bucket }));
    } catch (createError) {
      if (!isAlreadyExists(createError)) throw createError;
    }
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
    console.log(JSON.stringify({ event: "private_storage_bucket_ready", created: true }));
  }
} catch {
  console.error(JSON.stringify({ event: "private_storage_bucket_initialization_failed", reason: "The private S3 bucket could not be verified or created." }));
  process.exitCode = 1;
} finally {
  client.destroy();
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function isMissingBucket(error) {
  const candidate = error && typeof error === "object" ? error : {};
  const statusCode = candidate.$metadata?.httpStatusCode;
  const name = candidate.name ?? candidate.Code;
  return statusCode === 404 || name === "NotFound" || name === "NoSuchBucket";
}

function isAlreadyExists(error) {
  const candidate = error && typeof error === "object" ? error : {};
  const statusCode = candidate.$metadata?.httpStatusCode;
  const name = candidate.name ?? candidate.Code;
  return statusCode === 409 || name === "BucketAlreadyExists" || name === "BucketAlreadyOwnedByYou";
}
