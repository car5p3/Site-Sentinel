import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { createPinnedLookup, validatePublicHttpUrl, verifyInternalRequestSignature, type AddressResolver, type ValidatedUrlTarget } from "@sitesentinel/monitoring";

interface ProxySession {
  id: string;
  username: string;
  passwordHash: Buffer;
  allowedOrigin: string;
  expiresAt: number;
}

interface ProxySessionRegistration {
  sessionId: string;
  username: string;
  password: string;
  allowedOrigin: string;
  expiresAt: number;
}

export interface EgressProxyConfig {
  host: string;
  port: number;
  controlToken: string;
  maxResponseBytes: number;
}

const controlPrefix = "/internal/sessions";
const hopByHopHeaders = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"]);

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

function passwordHash(password: string): Buffer {
  return createHash("sha256").update(password).digest();
}

function safeEqual(first: Buffer, second: Buffer): boolean {
  return first.length === second.length && first.length > 0 && timingSafeEqual(first, second);
}

function readControlBody(request: IncomingMessage, maximumBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let length = 0;
    request.on("data", (chunk: Buffer | string) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      length += bytes.length;
      if (length > maximumBytes) {
        reject(new Error("Proxy control request is too large."));
        request.destroy();
      } else chunks.push(bytes);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function cleanedHeaders(headers: IncomingMessage["headers"]): Record<string, string | string[]> {
  const output: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || hopByHopHeaders.has(name.toLowerCase())) continue;
    output[name] = value;
  }
  return output;
}

function sessionAuthorityMatches(origin: string, target: URL): boolean {
  return target.origin === origin;
}

export function createEgressProxyServer(config: EgressProxyConfig, resolver?: AddressResolver): Server {
  const sessions = new Map<string, ProxySession>();
  const usedNonces = new Map<string, number>();

  const authenticate = (request: IncomingMessage): ProxySession | undefined => {
    const header = request.headers["proxy-authorization"];
    if (typeof header !== "string" || !header.startsWith("Basic ")) return undefined;
    let decoded: string;
    try { decoded = Buffer.from(header.slice(6), "base64").toString("utf8"); } catch { return undefined; }
    const separator = decoded.indexOf(":");
    if (separator < 1) return undefined;
    const username = decoded.slice(0, separator);
    const supplied = passwordHash(decoded.slice(separator + 1));
    const session = sessions.get(username);
    if (!session || session.expiresAt <= Date.now() || !safeEqual(session.passwordHash, supplied)) return undefined;
    return session;
  };

  const server = createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/healthz") {
      json(response, 200, { status: "ok", service: "restricted-egress-proxy" });
      return;
    }
    if (request.url?.startsWith(controlPrefix)) {
      await controlRequest(request, response, config, sessions, usedNonces, resolver);
      return;
    }

    const session = authenticate(request);
    if (!session) {
      response.writeHead(407, { "proxy-authenticate": "Basic realm=\"SiteSentinel restricted egress\"", "cache-control": "no-store" });
      response.end("Proxy authentication required.");
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { allow: "GET, HEAD", "cache-control": "no-store" });
      response.end("Only GET and HEAD are allowed through the capture proxy.");
      return;
    }

    let target: ValidatedUrlTarget;
    try {
      if (!request.url || !/^https?:\/\//i.test(request.url)) throw new Error("Absolute HTTP URL required.");
      target = await validatePublicHttpUrl(request.url, resolver);
      if (target.url.protocol !== "http:" || !sessionAuthorityMatches(session.allowedOrigin, target.url)) {
        response.writeHead(403, { "cache-control": "no-store" });
        response.end("The browser session is not authorized for this destination.");
        return;
      }
    } catch {
      response.writeHead(403, { "cache-control": "no-store" });
      response.end("The destination failed public-network validation.");
      return;
    }

    const upstream = httpRequest({
      hostname: target.hostname,
      port: target.port,
      method: request.method,
      path: `${target.url.pathname}${target.url.search}`,
      headers: { ...cleanedHeaders(request.headers), host: target.url.host },
      lookup: createPinnedLookup(target),
      agent: false,
      timeout: 30_000,
    }, (upstreamResponse) => {
      const declaredLength = Number(upstreamResponse.headers["content-length"] ?? 0);
      if (Number.isFinite(declaredLength) && declaredLength > config.maxResponseBytes) {
        upstreamResponse.destroy();
        response.writeHead(502, { "cache-control": "no-store" });
        response.end("The page resource exceeded the capture proxy response limit.");
        return;
      }
      let deliveredBytes = 0;
      upstreamResponse.on("data", (chunk: Buffer) => {
        deliveredBytes += chunk.length;
        if (deliveredBytes > config.maxResponseBytes) {
          upstreamResponse.destroy(new Error("proxy response limit"));
          response.destroy();
        }
      });
      response.writeHead(upstreamResponse.statusCode ?? 502, cleanedHeaders(upstreamResponse.headers));
      upstreamResponse.pipe(response);
    });
    upstream.on("timeout", () => upstream.destroy(new Error("proxy upstream timeout")));
    upstream.on("error", () => {
      if (!response.headersSent) {
        response.writeHead(502, { "cache-control": "no-store" });
        response.end("The public destination could not be reached safely.");
      } else response.destroy();
    });
    request.pipe(upstream);
  });

  server.on("connect", async (request, clientSocket, head) => {
    const session = authenticate(request);
    if (!session) {
      clientSocket.end("HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"SiteSentinel restricted egress\"\r\nConnection: close\r\n\r\n");
      return;
    }
    let target: ValidatedUrlTarget;
    try {
      target = await validatePublicHttpUrl(`https://${request.url ?? ""}/`, resolver);
      if (target.port !== 443 || !sessionAuthorityMatches(session.allowedOrigin, target.url)) throw new Error("Destination is outside the authorized origin.");
    } catch {
      clientSocket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    const address = target.addresses[0]!;
    const upstream = connect({ host: address.address, family: address.family, port: 443 });
    upstream.setTimeout(120_000, () => upstream.destroy(new Error("proxy tunnel timeout")));
    upstream.once("connect", () => {
      clientSocket.write("HTTP/1.1 200 Connection Established\r\nProxy-Agent: SiteSentinel\r\n\r\n");
      if (head.length) upstream.write(head);
      let deliveredBytes = 0;
      upstream.on("data", (chunk: Buffer) => {
        deliveredBytes += chunk.length;
        if (deliveredBytes > config.maxResponseBytes) {
          upstream.destroy(new Error("proxy tunnel response limit"));
          clientSocket.destroy();
        }
      });
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.once("error", () => clientSocket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n"));
    clientSocket.once("close", () => upstream.destroy());
  });

  server.headersTimeout = 10_000;
  server.requestTimeout = 35_000;
  server.keepAliveTimeout = 5_000;
  const reapExpired = setInterval(() => {
    const now = Date.now();
    for (const [username, session] of sessions) if (session.expiresAt <= now) sessions.delete(username);
    for (const [nonce, expiresAt] of usedNonces) if (expiresAt <= now) usedNonces.delete(nonce);
  }, 15_000);
  reapExpired.unref();
  server.once("close", () => clearInterval(reapExpired));
  return server;
}

async function controlRequest(
  request: IncomingMessage,
  response: ServerResponse,
  config: EgressProxyConfig,
  sessions: Map<string, ProxySession>,
  usedNonces: Map<string, number>,
  resolver?: AddressResolver,
): Promise<void> {
  const path = request.url ?? "";
  if (request.method !== "POST" && request.method !== "DELETE") {
    json(response, 405, { code: "METHOD_NOT_ALLOWED", message: "Proxy session method is not allowed." });
    return;
  }
  try {
    const body = await readControlBody(request, 8192);
    const timestamp = request.headers["x-sitesentinel-timestamp"];
    const nonce = request.headers["x-sitesentinel-nonce"];
    const signature = request.headers["x-sitesentinel-signature"];
    const currentTime = Date.now();
    if (typeof timestamp !== "string" || !/^\d{13}$/.test(timestamp) || Math.abs(currentTime - Number(timestamp)) > 60_000
      || typeof nonce !== "string" || !/^[0-9a-f-]{36}$/i.test(nonce)
      || typeof signature !== "string"
      || !verifyInternalRequestSignature(config.controlToken, { method: request.method, path, timestamp, nonce, body }, signature)) {
      json(response, 401, { code: "UNAUTHORIZED", message: "Proxy control request authentication failed." });
      return;
    }
    const lastUse = usedNonces.get(nonce);
    if (lastUse && lastUse > currentTime) {
      json(response, 409, { code: "REPLAYED_REQUEST", message: "Proxy control request was already used." });
      return;
    }
    usedNonces.set(nonce, currentTime + 60_000);

    if (request.method === "POST" && path === controlPrefix) {
      const input = JSON.parse(body.toString("utf8")) as Partial<ProxySessionRegistration>;
      const origin = typeof input.allowedOrigin === "string" ? new URL(input.allowedOrigin) : undefined;
      if (!input.sessionId || !/^[0-9a-f-]{36}$/i.test(input.sessionId) || !input.username || input.username !== `sitesentinel-${input.sessionId}`
        || typeof input.password !== "string" || input.password.length < 40
        || !Number.isSafeInteger(input.expiresAt) || Number(input.expiresAt) < currentTime || Number(input.expiresAt) > currentTime + 180_000
        || !origin || origin.origin !== input.allowedOrigin || (origin.protocol !== "http:" && origin.protocol !== "https:") || origin.pathname !== "/" || origin.search || origin.hash) {
        json(response, 400, { code: "INVALID_PROXY_SESSION", message: "Proxy session registration data is invalid." });
        return;
      }
      await validatePublicHttpUrl(`${origin.origin}/`, resolver);
      if (sessions.size >= 1000) {
        json(response, 503, { code: "PROXY_BUSY", message: "The outbound proxy has reached its temporary session limit." });
        return;
      }
      sessions.set(input.username, { id: input.sessionId, username: input.username, passwordHash: passwordHash(input.password), allowedOrigin: origin.origin, expiresAt: Number(input.expiresAt) });
      json(response, 201, { registered: true });
      return;
    }

    const deleteMatch = /^\/internal\/sessions\/([0-9a-f-]{36})$/i.exec(path);
    if (request.method === "DELETE" && deleteMatch && body.length === 0) {
      for (const [username, session] of sessions) if (session.id === deleteMatch[1]) sessions.delete(username);
      json(response, 200, { deleted: true });
      return;
    }
    json(response, 404, { code: "NOT_FOUND", message: "Proxy control endpoint was not found." });
  } catch {
    json(response, 400, { code: "INVALID_PROXY_SESSION", message: "Proxy control request could not be processed." });
  }
}

export function egressProxyConfig(environment: NodeJS.ProcessEnv = process.env): EgressProxyConfig {
  const controlToken = environment.BROWSER_PROXY_CONTROL_TOKEN?.trim() ?? "";
  if (controlToken.length < 32) throw new Error("BROWSER_PROXY_CONTROL_TOKEN must contain at least 32 characters.");
  if (environment.NODE_ENV === "production" && /replace-with|development|dev_|test/i.test(controlToken)) throw new Error("Production proxy control requires a unique non-development token.");
  const portValue = Number(environment.BROWSER_PROXY_PORT ?? 3128);
  const maxResponseBytes = Number(environment.BROWSER_PROXY_MAX_RESPONSE_BYTES ?? 20 * 1024 * 1024);
  if (!Number.isInteger(portValue) || portValue < 1024 || portValue > 65535) throw new Error("BROWSER_PROXY_PORT is invalid.");
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1024 * 1024 || maxResponseBytes > 32 * 1024 * 1024) throw new Error("BROWSER_PROXY_MAX_RESPONSE_BYTES is invalid.");
  return { host: environment.BROWSER_PROXY_HOST?.trim() || "0.0.0.0", port: portValue, controlToken, maxResponseBytes };
}

