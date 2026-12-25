import type { ConfigService } from "@nestjs/config";
import type { ExecutionContext } from "@nestjs/common";
import { ApiRateLimitGuard } from "./api-rate-limit.guard";
import { ManualCheckRateLimitService } from "./resource-limits.service";
import { installHttpHardening, shouldExposeApiDocs } from "./http-hardening";
import { sessionCookieName } from "../auth/auth.constants";

describe("security hardening", () => {
  it("adds API security headers and emits HSTS only in production", () => {
    let middleware: ((request: any, response: any, next: () => void) => void) | undefined;
    const app = { disable: jest.fn(), use: jest.fn((handler) => { middleware = handler; }) } as any;
    installHttpHardening(app, true);
    const values = new Map<string, string>();
    const response = { setHeader: (key: string, value: string) => values.set(key, value) };
    const next = jest.fn();
    middleware!({ path: "/api/v1/account" }, response, next);
    expect(Object.fromEntries(values)).toMatchObject({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
      "Strict-Transport-Security": "max-age=31536000",
    });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("keeps Swagger unavailable in production", () => {
    expect(shouldExposeApiDocs("production")).toBe(false);
    expect(shouldExposeApiDocs("development")).toBe(true);
    expect(shouldExposeApiDocs("test")).toBe(true);
  });

  it("uses the host-prefixed cookie name only for secure production cookies", () => {
    expect(sessionCookieName(false)).toBe("sitesentinel_session");
    expect(sessionCookieName(true)).toBe("__Host-sitesentinel_session");
  });

  it("throttles API requests by a hashed client identity and skips liveness probes", async () => {
    const redis = { consumeCounter: jest.fn().mockResolvedValue({ allowed: false, retryAfterMilliseconds: 1200 }) };
    const guard = new ApiRateLimitGuard(redis as any, config());
    const headers = new Map<string, string>();
    const context = requestContext({ method: "GET", path: "/api/v1/private", ip: "203.0.113.10" }, { setHeader: (key: string, value: string) => headers.set(key, value) });
    await expect(guard.canActivate(context)).rejects.toMatchObject({ status: 429 });
    expect(headers.get("Retry-After")).toBe("2");
    expect(redis.consumeCounter.mock.calls[0]?.[0].key).not.toContain("203.0.113.10");

    const health = requestContext({ method: "GET", path: "/api/v1/health", ip: "203.0.113.10" }, {});
    await expect(guard.canActivate(health)).resolves.toBe(true);
    expect(redis.consumeCounter).toHaveBeenCalledTimes(1);
  });

  it("fails closed when Redis is unavailable for a manual check", async () => {
    const service = new ManualCheckRateLimitService({ consumeCounter: jest.fn().mockRejectedValue(new Error("offline")) } as any, config());
    await expect(service.assertAllowed("user-1", "monitoring-check")).rejects.toMatchObject({ status: 503 });
  });

  it("rejects a manual check after the configured per-user window is exhausted", async () => {
    const redis = { consumeCounter: jest.fn().mockResolvedValue({ allowed: false, retryAfterMilliseconds: 2500 }) };
    const service = new ManualCheckRateLimitService(redis as any, config());
    await expect(service.assertAllowed("user-1", "monitoring-check")).rejects.toMatchObject({ status: 429 });
    expect(redis.consumeCounter.mock.calls[0]?.[0].key).not.toContain("user-1");
  });
});

function config(): ConfigService {
  return { get: (_key: string, fallback: unknown) => fallback } as unknown as ConfigService;
}

function requestContext(request: Record<string, unknown>, response: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
  } as unknown as ExecutionContext;
}
