import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { verifyInternalRequestSignature } from "@sitesentinel/monitoring";
import type { BrowserCaptureErrorResponse, BrowserCaptureRequest } from "@sitesentinel/shared-types";
import { CaptureEngineError, type PlaywrightCaptureEngine } from "./capture-engine";
import type { BrowserServiceConfig } from "./browser-config";

const capturePath = "/v1/captures";
const allowedWaitUntil = new Set(["load", "domcontentloaded", "networkidle", "commit"]);

function sendJson(response: ServerResponse, statusCode: number, value: unknown): void {
  response.writeHead(statusCode, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

function readBody(request: IncomingMessage, maximumBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let length = 0;
    request.on("data", (chunk: Buffer | string) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      length += bytes.length;
      if (length > maximumBytes) {
        reject(new CaptureEngineError("REQUEST_TOO_LARGE", "The capture configuration request is too large."));
        request.destroy();
        return;
      }
      chunks.push(bytes);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function validCaptureRequest(value: unknown): value is BrowserCaptureRequest {
  if (!value || typeof value !== "object") return false;
  const input = value as Partial<BrowserCaptureRequest>;
  return typeof input.url === "string" && input.url.length <= 2048
    && typeof input.authorizedRootUrl === "string" && input.authorizedRootUrl.length <= 2048
    && Boolean(input.viewport && typeof input.viewport.id === "string" && Number.isInteger(input.viewport.width) && Number.isInteger(input.viewport.height))
    && typeof input.fullPage === "boolean"
    && typeof input.timezoneId === "string"
    && typeof input.waitUntil === "string" && allowedWaitUntil.has(input.waitUntil)
    && Number.isInteger(input.navigationTimeoutMs)
    && (input.readinessSelector === null || typeof input.readinessSelector === "string")
    && Array.isArray(input.dynamicMaskSelectors) && input.dynamicMaskSelectors.every((item) => typeof item === "string")
    && Array.isArray(input.consentBannerSelectors) && input.consentBannerSelectors.every((item) => typeof item === "string");
}

export function createBrowserServer(engine: PlaywrightCaptureEngine, config: BrowserServiceConfig): Server {
  const seenNonces = new Map<string, number>();
  let captureActive = false;
  const server = createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/healthz") {
      sendJson(response, 200, { status: "ok", service: "browser" });
      return;
    }
    if (request.method !== "POST" || request.url !== capturePath) {
      sendJson(response, 404, { code: "NOT_FOUND", message: "The browser service endpoint was not found." });
      return;
    }
    const contentType = request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
    if (contentType !== "application/json") {
      sendJson(response, 415, { code: "UNSUPPORTED_MEDIA_TYPE", message: "Capture configuration must use JSON." });
      return;
    }

    try {
      const body = await readBody(request, config.maxRequestBytes);
      const timestamp = request.headers["x-sitesentinel-timestamp"];
      const nonce = request.headers["x-sitesentinel-nonce"];
      const signature = request.headers["x-sitesentinel-signature"];
      const now = Date.now();
      const timestampNumber = typeof timestamp === "string" ? Number(timestamp) : Number.NaN;
      if (typeof timestamp !== "string" || !Number.isSafeInteger(timestampNumber) || Math.abs(now - timestampNumber) > 60_000
        || typeof nonce !== "string" || !/^[0-9a-f-]{36}$/i.test(nonce)
        || typeof signature !== "string"
        || !verifyInternalRequestSignature(config.serviceToken, { method: "POST", path: capturePath, timestamp, nonce, body }, signature)) {
        sendJson(response, 401, { code: "UNAUTHORIZED", message: "The internal browser request is not authenticated." });
        return;
      }
      const previous = seenNonces.get(nonce);
      if (previous && previous > now) {
        sendJson(response, 409, { code: "REPLAYED_REQUEST", message: "The internal capture request was already used." });
        return;
      }
      seenNonces.set(nonce, now + 60_000);
      if (seenNonces.size > 10_000) {
        for (const [key, expiresAt] of seenNonces) if (expiresAt <= now) seenNonces.delete(key);
      }
      let value: unknown;
      try { value = JSON.parse(body.toString("utf8")); }
      catch { sendJson(response, 400, { code: "INVALID_CAPTURE_CONFIG", message: "The capture configuration is not valid JSON." }); return; }
      if (!validCaptureRequest(value)) {
        sendJson(response, 400, { code: "INVALID_CAPTURE_CONFIG", message: "The capture configuration fields are invalid." });
        return;
      }
      if (captureActive) {
        sendJson(response, 429, { code: "BROWSER_BUSY", message: "The isolated browser is processing another capture." });
        return;
      }
      captureActive = true;
      try {
        const result = await engine.capture(value);
        const metadata = Buffer.from(JSON.stringify(result.metadata), "utf8").toString("base64url");
        if (metadata.length > 8192) throw new CaptureEngineError("RESOURCE_LIMIT", "The capture metadata exceeds the internal response limit.");
        response.writeHead(200, {
          "content-type": "image/png",
          "content-length": result.png.length,
          "cache-control": "no-store",
          "x-sitesentinel-capture-metadata": metadata,
        });
        response.end(result.png);
      } finally {
        captureActive = false;
      }
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      const captureError = error instanceof CaptureEngineError ? error : new CaptureEngineError("CAPTURE_FAILED", "The browser service could not process the capture.");
      const statusCode = captureError.code === "URL_BLOCKED" ? 403 : captureError.code === "BROWSER_BUSY" ? 429 : captureError.code === "REQUEST_TOO_LARGE" ? 413 : 422;
      const payload: BrowserCaptureErrorResponse = { code: captureError.code, message: captureError.message };
      sendJson(response, statusCode, payload);
    }
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = config.captureTimeoutMs + 10_000;
  server.keepAliveTimeout = 5_000;
  return server;
}

export async function listen(server: Server, host: string, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

export async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

