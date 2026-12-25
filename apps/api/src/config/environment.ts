import { plainToInstance } from "class-transformer";
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUrl, Max, Min, MinLength, validateSync } from "class-validator";
import { parseNotificationEncryptionKey } from "@sitesentinel/monitoring";

class EnvironmentVariables {
  @IsIn(["development", "test", "production"]) NODE_ENV: string = "development";
  @IsOptional() @IsInt() @Min(1) API_PORT?: number = 4000;
  @IsOptional() @IsString() API_HOST?: string = "0.0.0.0";
  @IsOptional() @IsInt() @Min(0) API_TRUST_PROXY_HOPS?: number = 0;
  @IsOptional() @IsInt() @Min(1) @Max(100000) API_RATE_LIMIT_REQUESTS?: number = 600;
  @IsOptional() @IsInt() @Min(1000) @Max(3600000) API_RATE_LIMIT_WINDOW_MS?: number = 60000;
  @IsOptional() @IsInt() @Min(1) @Max(1000) MANUAL_CHECK_MAX_PER_WINDOW?: number = 5;
  @IsOptional() @IsInt() @Min(1000) @Max(3600000) MANUAL_CHECK_WINDOW_MS?: number = 60000;
  @IsOptional() @IsInt() @IsIn([1, 5, 10, 15, 30, 60]) MIN_MONITORING_INTERVAL_MINUTES?: number = 5;
  @IsOptional() @IsUrl({ require_tld: false }) API_INTERNAL_URL?: string;
  @IsString() WEB_ORIGIN = "http://localhost:3000";
  @IsString() DATABASE_URL = "postgresql://sitesentinel:sitesentinel_dev_only@127.0.0.1:5432/sitesentinel?schema=public";
  @IsString() REDIS_URL = "redis://:sitesentinel_redis_dev_only@127.0.0.1:6379/0";
  @IsString() @MinLength(32) SESSION_SECRET = "development-only-change-this-session-secret";
  @IsString() @MinLength(32) WORKER_INTERNAL_TOKEN = "development-only-change-this-worker-internal-token";
  @IsOptional() @IsString() NOTIFICATION_ENCRYPTION_KEY?: string;
  @IsString() @MinLength(1) SMTP_HOST = "127.0.0.1";
  @IsInt() @Min(1) SMTP_PORT = 1025;
  @IsBoolean() SMTP_SECURE = false;
  @IsOptional() @IsString() SMTP_USER = "";
  @IsOptional() @IsString() SMTP_PASSWORD = "";
  @IsEmail() SMTP_FROM_EMAIL = "no-reply@sitesentinel.local";
  @IsString() @MinLength(1) SMTP_FROM_NAME = "SiteSentinel";
  @IsString() S3_ENDPOINT = "http://127.0.0.1:8333";
  @IsString() S3_PRESIGNED_ENDPOINT = "http://127.0.0.1:8333";
  @IsString() S3_REGION = "us-east-1";
  @IsString() S3_BUCKET = "sitesentinel-private";
  @IsString() S3_ACCESS_KEY_ID = "sitesentinel_dev";
  @IsString() @MinLength(16) S3_SECRET_ACCESS_KEY = "replace-with-a-long-random-s3-secret";
  @IsOptional() @IsString() S3_FORCE_PATH_STYLE = "true";
}

export function validateEnvironment(config: Record<string, unknown>) {
  const normalizedConfig = { ...config };
  const nodeEnvironment = String(normalizedConfig.NODE_ENV ?? "development");
  if (nodeEnvironment === "production") {
    const required = [
      "DATABASE_URL", "REDIS_URL", "SESSION_SECRET", "WORKER_INTERNAL_TOKEN", "NOTIFICATION_ENCRYPTION_KEY", "SMTP_HOST", "SMTP_PORT", "SMTP_FROM_EMAIL", "SMTP_FROM_NAME",
      "S3_ENDPOINT", "S3_PRESIGNED_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY",
    ];
    const missing = required.filter(name => typeof normalizedConfig[name] !== "string" || !String(normalizedConfig[name]).trim());
    if (missing.length) throw new Error(`Invalid production environment: configure ${missing.join(", ")}`);
    const secret = String(normalizedConfig.SESSION_SECRET);
    if (secret.length < 32 || /replace-with|development-only|test-only/i.test(secret)) {
      throw new Error("Invalid production environment: SESSION_SECRET must be a unique random secret of at least 32 characters");
    }
    const workerToken = String(normalizedConfig.WORKER_INTERNAL_TOKEN ?? "");
    if (workerToken.length < 32 || /replace-with|development|dev_|test/i.test(workerToken)) {
      throw new Error("Invalid production environment: WORKER_INTERNAL_TOKEN must be a unique random secret of at least 32 characters");
    }
    const obviousPlaceholders = ["DATABASE_URL", "REDIS_URL", "WORKER_INTERNAL_TOKEN", "SMTP_PASSWORD", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].filter(name => {
      const value = normalizedConfig[name];
      return typeof value === "string" && /replace-with|dev_only/i.test(value);
    });
    if (obviousPlaceholders.length) throw new Error(`Invalid production environment: replace placeholder values for ${obviousPlaceholders.join(", ")}`);
    try { parseNotificationEncryptionKey(String(normalizedConfig.NOTIFICATION_ENCRYPTION_KEY)); }
    catch { throw new Error("Invalid production environment: NOTIFICATION_ENCRYPTION_KEY must encode exactly 32 random bytes as hex or base64"); }
  }
  try {
    const origin = new URL(String(normalizedConfig.WEB_ORIGIN ?? "http://localhost:3000"));
    if (origin.protocol !== "http:" && origin.protocol !== "https:") throw new Error();
    if (nodeEnvironment === "production" && origin.protocol !== "https:") throw new Error();
    normalizedConfig.WEB_ORIGIN = origin.origin;
  } catch {
    throw new Error(nodeEnvironment === "production" ? "Invalid production environment: WEB_ORIGIN must use HTTPS" : "Invalid environment: WEB_ORIGIN must be an HTTP or HTTPS origin");
  }
  if (typeof normalizedConfig.SMTP_SECURE === "string") {
    const value = normalizedConfig.SMTP_SECURE.trim().toLowerCase();
    if (value !== "true" && value !== "false") throw new Error("Invalid environment: SMTP_SECURE must be true or false");
    normalizedConfig.SMTP_SECURE = value === "true";
  }
  if (typeof normalizedConfig.SMTP_PORT === "string") {
    const value = normalizedConfig.SMTP_PORT.trim();
    if (!/^\d+$/.test(value)) throw new Error("Invalid environment: SMTP_PORT must be a positive integer");
    normalizedConfig.SMTP_PORT = Number(value);
  }
  const smtpUser = String(normalizedConfig.SMTP_USER ?? "");
  const smtpPassword = String(normalizedConfig.SMTP_PASSWORD ?? "");
  if (Boolean(smtpUser) !== Boolean(smtpPassword)) {
    throw new Error("Invalid environment: configure both SMTP_USER and SMTP_PASSWORD, or leave both empty");
  }
  const candidate = plainToInstance(EnvironmentVariables, normalizedConfig, { enableImplicitConversion: true });
  const errors = validateSync(candidate, { skipMissingProperties: false });
  if (errors.length) throw new Error(`Invalid environment: ${errors.map(error => Object.values(error.constraints ?? {}).join(", ")).join("; ")}`);
  return candidate;
}
