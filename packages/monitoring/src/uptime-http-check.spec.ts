import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { ValidatedUrlTarget } from "./outbound-url-security";
import { UptimeHttpChecker, type UptimeHttpCheckOptions, type UptimeOutboundPolicy } from "./uptime-http-check";

describe("UptimeHttpChecker", () => {
  let server: Server;
  let baseUrl: string;
  let checker: UptimeHttpChecker;
  let policy: UptimeOutboundPolicy;

  beforeEach(async () => {
    server = createServer((request, response) => {
      if (request.url === "/ok") {
        response.writeHead(200, { "content-type": "text/html" });
        response.end("Welcome to the authorized service");
      } else if (request.url === "/error") {
        response.writeHead(500);
        response.end("internal error");
      } else if (request.url === "/redirect") {
        response.writeHead(302, { location: "/ok" });
        response.end();
      } else if (request.url === "/loop") {
        response.writeHead(302, { location: "/loop" });
        response.end();
      } else if (request.url === "/large") {
        response.writeHead(200);
        response.end("response body larger than the configured cap");
      } else if (request.url === "/slow") {
        // The test closes this request when the configured check timeout fires.
      } else {
        response.writeHead(404);
        response.end("missing");
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
    checker = new UptimeHttpChecker();
    policy = {
      validate: async (url) => localTarget(url),
      validateRedirect: async (currentUrl, location) => localTarget(new URL(location, currentUrl).href),
    };
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });

  it("checks a successful response and matches all keywords case-insensitively", async () => {
    const result = await checker.check(options(baseUrl, "/ok", { expectedKeywords: ["welcome", "AUTHORIZED"] }), policy);

    expect(result).toMatchObject({ status: "SUCCESS", httpStatusCode: 200, keywordMatched: true, keywordErrorCode: null, redirectCount: 0 });
  });

  it("records an unexpected HTTP status as an HTTP failure", async () => {
    const result = await checker.check(options(baseUrl, "/error"), policy);

    expect(result).toMatchObject({ status: "FAILURE", httpStatusCode: 500, errorCode: "HTTP_STATUS_500" });
  });

  it("applies the configured connection timeout", async () => {
    const result = await checker.check(options(baseUrl, "/slow", { timeoutMs: 30 }), policy);

    expect(result).toMatchObject({ status: "ERROR", errorCode: "CONNECTION_TIMEOUT" });
  });

  it("tracks redirects and stops a redirect loop at the configured maximum", async () => {
    const followed = await checker.check(options(baseUrl, "/redirect", { maxRedirects: 2 }), policy);
    const loop = await checker.check(options(baseUrl, "/loop", { maxRedirects: 2 }), policy);

    expect(followed).toMatchObject({ status: "SUCCESS", httpStatusCode: 200, redirectCount: 1, redirectChain: [baseUrl + "/redirect", baseUrl + "/ok"] });
    expect(loop).toMatchObject({ status: "ERROR", errorCode: "REDIRECT_LIMIT", redirectCount: 2 });
  });

  it("reports missing keywords independently and supports case-sensitive any-match behavior", async () => {
    const missing = await checker.check(options(baseUrl, "/ok", { expectedKeywords: ["welcome", "renew"] }), policy);
    const caseSensitive = await checker.check(options(baseUrl, "/ok", { expectedKeywords: ["WELCOME", "service"], keywordCaseSensitive: true, keywordMatchMode: "ANY" }), policy);

    expect(missing).toMatchObject({ status: "SUCCESS", keywordMatched: false, keywordErrorCode: "KEYWORDS_NOT_FOUND", errorCode: null });
    expect(caseSensitive).toMatchObject({ status: "SUCCESS", keywordMatched: true, keywordErrorCode: null });
  });

  it("caps in-memory response bodies before keyword evaluation", async () => {
    const result = await checker.check(options(baseUrl, "/large", { maxResponseBytes: 8, expectedKeywords: ["missing"] }), policy);

    expect(result).toMatchObject({ status: "SUCCESS", keywordMatched: null, keywordErrorCode: "RESPONSE_TOO_LARGE" });
  });

  it("classifies DNS and TLS certificate failures separately", async () => {
    const dnsPolicy = { ...policy, validate: async () => { throw Object.assign(new Error("dns unavailable"), { code: "ENOTFOUND" }); } };
    const tlsPolicy = { ...policy, validate: async () => { throw Object.assign(new Error("certificate expired"), { code: "CERT_HAS_EXPIRED" }); } };

    const dns = await checker.check(options(baseUrl, "/ok"), dnsPolicy);
    const tls = await checker.check(options(baseUrl, "/ok"), tlsPolicy);

    expect(dns).toMatchObject({ status: "ERROR", errorCode: "DNS_ERROR" });
    expect(tls).toMatchObject({ status: "ERROR", errorCode: "TLS_CERTIFICATE_ERROR" });
  });

  it("revalidates every redirect target through the injected outbound policy", async () => {
    const validateRedirect = jest.fn(async (currentUrl: string, location: string) => localTarget(new URL(location, currentUrl).href));

    await checker.check(options(baseUrl, "/redirect"), { ...policy, validateRedirect });

    expect(validateRedirect).toHaveBeenCalledTimes(1);
    expect(validateRedirect).toHaveBeenCalledWith(baseUrl + "/redirect", "/ok", expect.any(URL));
  });
});

function options(baseUrl: string, path: string, overrides: Partial<UptimeHttpCheckOptions> = {}): UptimeHttpCheckOptions {
  return {
    url: `${baseUrl}${path}`,
    authorizedRootUrl: new URL(baseUrl),
    timeoutMs: 1000,
    maxRedirects: 5,
    maxResponseBytes: 1024,
    expectedStatusCodes: [200],
    expectedKeywords: [],
    keywordCaseSensitive: false,
    keywordMatchMode: "ALL",
    ...overrides,
  };
}

function localTarget(input: string): ValidatedUrlTarget {
  const url = new URL(input);
  const port = url.port ? Number(url.port) : 80;
  return { url, hostname: url.hostname, port, addresses: [{ address: "127.0.0.1", family: 4 }] };
}
