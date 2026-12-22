import { randomUUID } from "node:crypto";
import { request as httpRequest, type Server } from "node:http";
import { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { signInternalRequest } from "@sitesentinel/monitoring";
import { createEgressProxyServer } from "../src/egress-proxy";

const controlToken = "proxy-control-test-token-with-more-than-32-chars";
let server: Server;
let proxyUrl: string;
const resolver = async (hostname: string) => [{ address: hostname.startsWith("private-") ? "10.1.2.3" : "8.8.8.8", family: 4 as const }];

test.describe("capture egress policy proxy", () => {
  test.beforeAll(async () => {
    server = createEgressProxyServer({ host: "127.0.0.1", port: 0, controlToken, maxResponseBytes: 1024 * 1024 }, resolver);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    proxyUrl = `http://127.0.0.1:${address.port}`;
  });

  test.afterAll(async () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

  test("requires a temporary authenticated browser session and denies unapproved subresources", async () => {
    const noSession = await proxyRequest("http://public-fixture.com/resource");
    expect(noSession.status).toBe(407);
    const session = await registerSession("http://public-fixture.com");
    const otherOrigin = await proxyRequest("http://another-fixture.com/resource", session.authorization);
    expect(otherOrigin.status).toBe(403);
  });

  test("rejects a public hostname that resolves to a private address", async () => {
    const session = await registerSession("http://public-fixture.com");
    const blocked = await proxyRequest("http://private-fixture.com/resource", session.authorization);
    expect(blocked.status).toBe(403);
  });
});

async function registerSession(allowedOrigin: string): Promise<{ authorization: string }> {
  const sessionId = randomUUID();
  const username = `sitesentinel-${sessionId}`;
  const password = "test-session-password-that-is-long-enough-for-proxy";
  const path = "/internal/sessions";
  const body = Buffer.from(JSON.stringify({ sessionId, username, password, allowedOrigin, expiresAt: Date.now() + 60_000 }), "utf8");
  const timestamp = String(Date.now());
  const nonce = randomUUID();
  const response = await fetch(`${proxyUrl}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-sitesentinel-timestamp": timestamp,
      "x-sitesentinel-nonce": nonce,
      "x-sitesentinel-signature": signInternalRequest(controlToken, { method: "POST", path, timestamp, nonce, body }),
    },
    body,
  });
  expect(response.status).toBe(201);
  return { authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}` };
}

function proxyRequest(url: string, authorization?: string): Promise<{ status: number; body: string }> {
  const proxy = new URL(proxyUrl);
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      hostname: proxy.hostname,
      port: Number(proxy.port),
      method: "GET",
      path: url,
      ...(authorization ? { headers: { "proxy-authorization": authorization } } : {}),
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end();
  });
}
