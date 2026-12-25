const minWebsiteQuota = 100n * 1024n * 1024n;
const maxWebsiteQuota = 1024n * 1024n * 1024n * 1024n;

export function defaultWebsiteStorageQuotaFromEnvironment(): bigint {
  const configured = process.env.STORAGE_DEFAULT_WEBSITE_QUOTA_BYTES;
  if (!configured) return 5n * 1024n * 1024n * 1024n;
  if (!/^\d+$/.test(configured)) throw new Error("STORAGE_DEFAULT_WEBSITE_QUOTA_BYTES must be a positive integer.");
  const bytes = BigInt(configured);
  if (bytes < minWebsiteQuota || bytes > maxWebsiteQuota) {
    throw new Error("STORAGE_DEFAULT_WEBSITE_QUOTA_BYTES must be between 100 MiB and 1 TiB.");
  }
  return bytes;
}

export function storageLimitsFromEnvironment() {
  return {
    maximumBytes: positiveInteger(process.env.STORAGE_MAX_OBJECT_BYTES, 20 * 1024 * 1024, "STORAGE_MAX_OBJECT_BYTES"),
    maximumWidth: positiveInteger(process.env.STORAGE_MAX_IMAGE_WIDTH, 4096, "STORAGE_MAX_IMAGE_WIDTH"),
    maximumHeight: positiveInteger(process.env.STORAGE_MAX_IMAGE_HEIGHT, 8192, "STORAGE_MAX_IMAGE_HEIGHT"),
    maximumPixels: positiveInteger(process.env.STORAGE_MAX_IMAGE_PIXELS, 6_000_000, "STORAGE_MAX_IMAGE_PIXELS"),
    signedUrlTtlSeconds: positiveInteger(process.env.STORAGE_SIGNED_URL_TTL_SECONDS, 60, "STORAGE_SIGNED_URL_TTL_SECONDS"),
  };
}

function positiveInteger(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === "") return fallback;
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be a positive integer.`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`${name} must be a positive integer.`);
  return parsed;
}
