import "reflect-metadata";
import { validateEnvironment } from "./environment";

const productionConfig = {
  NODE_ENV: "production",
  WEB_ORIGIN: "https://sitesentinel.example",
  DATABASE_URL: "postgresql://sitesentinel:unique-db-password@postgres:5432/sitesentinel?schema=public",
  REDIS_URL: "redis://:unique-redis-password@redis:6379/0",
  SESSION_SECRET: "a-unique-production-session-secret-with-at-least-32-chars",
  WORKER_INTERNAL_TOKEN: "a-unique-production-worker-secret-with-at-least-32-chars",
  NOTIFICATION_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  S3_ENDPOINT: "http://object-store:8333",
  S3_PRESIGNED_ENDPOINT: "https://storage.sitesentinel.example",
  S3_BUCKET: "sitesentinel-private",
  S3_ACCESS_KEY_ID: "unique-s3-access-key",
  S3_SECRET_ACCESS_KEY: "unique-production-s3-secret",
  SMTP_HOST: "smtp.sitesentinel.example",
  SMTP_PORT: "587",
  SMTP_SECURE: "false",
  SMTP_USER: "sitesentinel",
  SMTP_PASSWORD: "unique-smtp-password",
  SMTP_FROM_EMAIL: "no-reply@sitesentinel.example",
  SMTP_FROM_NAME: "SiteSentinel",
};

describe("API environment validation", () => {
  it("accepts explicit production credentials and parses SMTP settings", () => {
    const validated = validateEnvironment(productionConfig);
    expect(validated.NODE_ENV).toBe("production");
    expect(validated.SMTP_PORT).toBe(587);
    expect(validated.SMTP_SECURE).toBe(false);
  });

  it("rejects the built-in development session secret in production", () => {
    expect(() => validateEnvironment({ ...productionConfig, SESSION_SECRET: "development-only-change-this-session-secret" })).toThrow(
      "SESSION_SECRET must be a unique random secret of at least 32 characters",
    );
  });

  it("rejects missing or placeholder production infrastructure credentials", () => {
    expect(() => validateEnvironment({ ...productionConfig, SMTP_HOST: undefined })).toThrow("configure SMTP_HOST");
    expect(() => validateEnvironment({ ...productionConfig, REDIS_URL: "redis://:replace-with-random-password@redis:6379/0" })).toThrow(
      "replace placeholder values for REDIS_URL",
    );
  });

  it("requires HTTPS for production dashboard links", () => {
    expect(() => validateEnvironment({ ...productionConfig, WEB_ORIGIN: "http://sitesentinel.example" })).toThrow("WEB_ORIGIN must use HTTPS");
  });

  it("validates resource limit values", () => {
    expect(validateEnvironment({ ...productionConfig, API_RATE_LIMIT_REQUESTS: "900", MANUAL_CHECK_MAX_PER_WINDOW: "8", MIN_MONITORING_INTERVAL_MINUTES: "10" })).toMatchObject({
      API_RATE_LIMIT_REQUESTS: 900,
      MANUAL_CHECK_MAX_PER_WINDOW: 8,
      MIN_MONITORING_INTERVAL_MINUTES: 10,
    });
    expect(() => validateEnvironment({ ...productionConfig, MIN_MONITORING_INTERVAL_MINUTES: "2" })).toThrow("Invalid environment");
  });
});
