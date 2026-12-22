import type { CaptureEngineConfig } from "./capture-engine";

export interface BrowserServiceConfig extends CaptureEngineConfig {
  host: string;
  port: number;
  serviceToken: string;
  proxyControlToken: string;
  maxRequestBytes: number;
}

function positiveInteger(name: string, value: string | undefined, fallback: number, maximum: number): number {
  const raw = value?.trim();
  if (!raw) return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be a positive integer.`);
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) throw new Error(`${name} is outside its safe range.`);
  return parsed;
}

export function browserServiceConfig(environment: NodeJS.ProcessEnv = process.env): BrowserServiceConfig {
  const serviceToken = environment.BROWSER_SERVICE_TOKEN?.trim() ?? "";
  const proxyServer = environment.BROWSER_PROXY_SERVER?.trim() ?? "";
  const proxyControlToken = environment.BROWSER_PROXY_CONTROL_TOKEN?.trim() ?? "";
  if (serviceToken.length < 32) throw new Error("BROWSER_SERVICE_TOKEN must contain at least 32 characters.");
  if (!/^http:\/\/\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(proxyServer)) throw new Error("A resolved private BROWSER_PROXY_SERVER is required; browser capture fails closed without the isolated proxy.");
  if (proxyControlToken.length < 32) throw new Error("BROWSER_PROXY_CONTROL_TOKEN must contain at least 32 characters.");
  if (environment.NODE_ENV === "production" && [serviceToken, proxyControlToken].some((value) => /replace-with|development|dev_|test/i.test(value))) {
    throw new Error("Production browser service and proxy control tokens must be unique non-development secrets.");
  }
  return {
    host: environment.BROWSER_HOST?.trim() || "0.0.0.0",
    port: positiveInteger("BROWSER_PORT", environment.BROWSER_PORT, 4080, 65535),
    serviceToken,
    proxyServer,
    proxyControlUrl: proxyServer,
    proxyControlToken,
    navigationTimeoutMs: positiveInteger("BROWSER_NAVIGATION_TIMEOUT_MS", environment.BROWSER_NAVIGATION_TIMEOUT_MS, 30_000, 120_000),
    captureTimeoutMs: positiveInteger("BROWSER_CAPTURE_TIMEOUT_MS", environment.BROWSER_CAPTURE_TIMEOUT_MS, 90_000, 180_000),
    domStableMilliseconds: positiveInteger("BROWSER_DOM_STABLE_MS", environment.BROWSER_DOM_STABLE_MS, 400, 5000),
    domStabilityTimeoutMs: positiveInteger("BROWSER_DOM_STABILITY_TIMEOUT_MS", environment.BROWSER_DOM_STABILITY_TIMEOUT_MS, 5000, 15_000),
    scrollTimeoutMs: positiveInteger("BROWSER_SCROLL_TIMEOUT_MS", environment.BROWSER_SCROLL_TIMEOUT_MS, 12_000, 30_000),
    maxWidth: positiveInteger("STORAGE_MAX_IMAGE_WIDTH", environment.STORAGE_MAX_IMAGE_WIDTH, 4096, 4096),
    maxHeight: positiveInteger("STORAGE_MAX_IMAGE_HEIGHT", environment.STORAGE_MAX_IMAGE_HEIGHT, 8192, 8192),
    maxPixels: positiveInteger("STORAGE_MAX_IMAGE_PIXELS", environment.STORAGE_MAX_IMAGE_PIXELS, 6_000_000, 6_000_000),
    maxRequests: positiveInteger("BROWSER_MAX_RESOURCE_REQUESTS", environment.BROWSER_MAX_RESOURCE_REQUESTS, 200, 500),
    maxRequestBytes: positiveInteger("BROWSER_MAX_REQUEST_BYTES", environment.BROWSER_MAX_REQUEST_BYTES, 64 * 1024, 256 * 1024),
    chromiumSandbox: true,
  };
}
