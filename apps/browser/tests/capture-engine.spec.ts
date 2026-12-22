import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { PlaywrightCaptureEngine, type CaptureEngineConfig } from "../src/capture-engine";

const fixtureFiles = new Map([
  ["/app/static", "static.html"],
  ["/app/dynamic", "dynamic.html"],
  ["/app/lazy", "lazy.html"],
  ["/app/escape-subresource", "scope-escape.html"],
  ["/app/short", "short.html"],
  ["/app/tall", "tall.html"],
  ["/app/oversized", "oversized.html"],
]);

let fixtureServer: Server;
let engine: PlaywrightCaptureEngine;
let rootUrl: string;
let outsideScopeRequestCount = 0;

test.describe("isolated deterministic capture engine", () => {
  test.beforeAll(async () => {
    fixtureServer = createServer(async (request, response) => {
      const pathname = new URL(request.url ?? "/", "http://fixture.invalid").pathname;
      if (pathname === "/app/redirect-escape") {
        response.writeHead(302, { location: "/outside-target" }).end();
        return;
      }
      if (pathname === "/outside.png" || pathname === "/outside-target") {
        outsideScopeRequestCount += 1;
        response.writeHead(200, { "content-type": pathname.endsWith(".png") ? "image/png" : "text/html" }).end(pathname.endsWith(".png") ? Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=", "base64") : "outside scope");
        return;
      }
      const file = fixtureFiles.get(pathname);
      if (!file) { response.writeHead(404).end("not found"); return; }
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(await readFile(`${__dirname}/fixtures/${file}`));
    });
    await new Promise<void>((resolve) => fixtureServer.listen(0, "127.0.0.1", resolve));
    const address = fixtureServer.address() as AddressInfo;
    rootUrl = `http://127.0.0.1:${address.port}/app`;
    const config: CaptureEngineConfig = {
      proxyServer: "http://127.0.0.1:1",
      proxyControlUrl: "http://127.0.0.1:1",
      proxyControlToken: "test-proxy-control-secret-that-is-long-enough",
      navigationTimeoutMs: 5000,
      captureTimeoutMs: 15_000,
      domStableMilliseconds: 100,
      domStabilityTimeoutMs: 700,
      scrollTimeoutMs: 4000,
      maxWidth: 4096,
      maxHeight: 8192,
      maxPixels: 6_000_000,
      maxRequests: 40,
      chromiumSandbox: false,
    };
    const fixtureOrigin = new URL(rootUrl).origin;
    engine = new PlaywrightCaptureEngine(config, async (value) => {
      const url = new URL(value);
      if (url.origin !== fixtureOrigin) throw new Error("Fixture navigation escaped its origin.");
      return url;
    }, {
      register: async () => ({ sessionId: "test-session", server: "http://127.0.0.1:1", username: "fixture", password: "fixture-password-that-is-long-enough", bypass: "127.0.0.1" }),
      release: async () => undefined,
    });
    await engine.launch();
  });

  test.afterAll(async () => {
    await engine?.close();
    await new Promise<void>((resolve, reject) => fixtureServer.close((error) => error ? reject(error) : resolve()));
  });

  test("captures repeated desktop pages identically while masking dynamic content and hiding an authorized consent element", async () => {
    const input = requestFor("/app/dynamic", { width: 800, height: 600, isMobile: false, hasTouch: false }, {
      dynamicMaskSelectors: ["#clock"],
      consentBannerSelectors: ["#consent"],
    });
    const first = await engine.capture(input);
    const second = await engine.capture(input);
    const firstPng = PNG.sync.read(first.png);
    const secondPng = PNG.sync.read(second.png);
    expect(first.metadata).toMatchObject({ width: 800, height: 600, responseStatus: 200 });
    expect(first.metadata.maskedRegions).toHaveLength(1);
    expect(first.metadata.maskedRegions[0]?.[2]).toBeGreaterThan(0);
    expect(pixelmatch(firstPng.data, secondPng.data, null, firstPng.width, firstPng.height, { threshold: 0.1 })).toBe(0);
  });

  test("captures tablet, mobile and custom viewport dimensions with device scale factor one", async () => {
    const tablet = await engine.capture(requestFor("/app/static", { width: 768, height: 1024, isMobile: true, hasTouch: true }));
    const mobile = await engine.capture(requestFor("/app/static", { width: 390, height: 844, isMobile: true, hasTouch: true }));
    const custom = await engine.capture(requestFor("/app/static", { width: 1024, height: 768, isMobile: false, hasTouch: false }));
    expect(tablet.metadata).toMatchObject({ width: 768, height: 1024 });
    expect(mobile.metadata).toMatchObject({ width: 390, height: 844 });
    expect(custom.metadata).toMatchObject({ width: 1024, height: 768 });
  });

  test("captures distinct fixture page heights in full-page mode", async () => {
    const short = await engine.capture(requestFor("/app/short", { width: 800, height: 600, isMobile: false, hasTouch: false }, { fullPage: true }));
    const tall = await engine.capture(requestFor("/app/tall", { width: 800, height: 600, isMobile: false, hasTouch: false }, { fullPage: true }));
    expect(tall.metadata.height).toBeGreaterThan(short.metadata.height);
  });

  test("bounds full-page lazy scrolling and rejects pages beyond screenshot limits", async () => {
    const lazy = await engine.capture(requestFor("/app/lazy", { width: 800, height: 600, isMobile: false, hasTouch: false }, { fullPage: true }));
    expect(lazy.metadata.height).toBeGreaterThanOrEqual(1900);
    await expect(engine.capture(requestFor("/app/oversized", { width: 800, height: 600, isMobile: false, hasTouch: false }, { fullPage: true }))).rejects.toMatchObject({ code: "RESOURCE_LIMIT" });
  });

  test("rejects an invalid target and continues handling later captures after failure", async () => {
    await expect(engine.capture(requestFor("http://127.0.0.1:1/private", { width: 800, height: 600, isMobile: false, hasTouch: false }))).rejects.toMatchObject({ code: "URL_BLOCKED" });
    const valid = await engine.capture(requestFor("/app/static", { width: 800, height: 600, isMobile: false, hasTouch: false }));
    expect(valid.png.length).toBeGreaterThan(100);
  });

  test("revalidates an actual redirect against the authorized path", async () => {
    outsideScopeRequestCount = 0;
    await expect(engine.capture(requestFor("/app/redirect-escape", { width: 800, height: 600, isMobile: false, hasTouch: false }))).rejects.toMatchObject({ code: "REDIRECT_BLOCKED" });
    expect(outsideScopeRequestCount).toBe(0);
  });

  test("blocks same-origin subresources outside the authorized path", async () => {
    outsideScopeRequestCount = 0;
    await engine.capture(requestFor("/app/escape-subresource", { width: 800, height: 600, isMobile: false, hasTouch: false }));
    expect(outsideScopeRequestCount).toBe(0);
  });

  test("fails for invalid configured CSS selectors without leaking a context", async () => {
    await expect(engine.capture(requestFor("/app/static", { width: 800, height: 600, isMobile: false, hasTouch: false }, { readinessSelector: "[" }))).rejects.toMatchObject({ code: "INVALID_CAPTURE_CONFIG" });
    const next = await engine.capture(requestFor("/app/static", { width: 800, height: 600, isMobile: false, hasTouch: false }));
    expect(next.metadata.responseStatus).toBe(200);
  });
});

function requestFor(
  path: string,
  viewport: { width: number; height: number; isMobile: boolean; hasTouch: boolean },
  overrides: Partial<Parameters<PlaywrightCaptureEngine["capture"]>[0]> = {},
) {
  return {
    url: path.startsWith("http") ? path : `${rootUrl}${path.slice("/app".length)}`,
    authorizedRootUrl: rootUrl,
    viewport: { id: "10000000-0000-4000-8000-000000000001", key: "fixture", name: "Fixture", deviceScaleFactor: 1, ...viewport, isBuiltIn: false },
    fullPage: false,
    timezoneId: "Asia/Karachi",
    waitUntil: "domcontentloaded" as const,
    navigationTimeoutMs: 5000,
    readinessSelector: null,
    dynamicMaskSelectors: [],
    consentBannerSelectors: [],
    ...overrides,
  };
}
