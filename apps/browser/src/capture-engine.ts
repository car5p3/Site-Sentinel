import { randomBytes, randomUUID } from "node:crypto";
import { chromium, type Browser, type Page } from "playwright";
import { PNG } from "pngjs";
import {
  assertUrlWithinAuthorizedScope,
  signInternalRequest,
  validatePublicHttpUrl,
} from "@sitesentinel/monitoring";
import type { BrowserCaptureMetadata, BrowserCaptureRequest } from "@sitesentinel/shared-types";

export interface CaptureEngineConfig {
  proxyServer: string;
  proxyControlUrl: string;
  proxyControlToken: string;
  navigationTimeoutMs: number;
  captureTimeoutMs: number;
  domStableMilliseconds: number;
  domStabilityTimeoutMs: number;
  scrollTimeoutMs: number;
  maxWidth: number;
  maxHeight: number;
  maxPixels: number;
  maxRequests: number;
  chromiumSandbox?: boolean;
}

export interface CaptureEngineResult {
  png: Buffer;
  metadata: BrowserCaptureMetadata;
}

export class CaptureEngineError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "CaptureEngineError";
  }
}

type RequestValidator = (url: string) => Promise<URL>;
interface CaptureProxySession { sessionId: string; server: string; username: string; password: string; bypass?: string; }
interface CaptureProxySessionProvider {
  register(allowedOrigin: string): Promise<CaptureProxySession>;
  release(sessionId: string): Promise<void>;
}

const defaultRequestValidator: RequestValidator = async (value) => (await validatePublicHttpUrl(value)).url;
const maximumMaskRectangles = 128;

function safeSelectorList(selectors: string[], maximum: number, label: string): string[] {
  if (!Array.isArray(selectors) || selectors.length > maximum || selectors.some((selector) => typeof selector !== "string" || !selector.trim() || selector.length > 1024)) {
    throw new CaptureEngineError("INVALID_CAPTURE_CONFIG", `${label} contains an invalid selector.`);
  }
  return [...new Set(selectors.map((selector) => selector.trim()))];
}

export class PlaywrightCaptureEngine {
  private readonly validateRequest: RequestValidator;
  private browser?: Browser;
  private closing?: Promise<void>;

  constructor(
    private readonly config: CaptureEngineConfig,
    validateRequest: RequestValidator = defaultRequestValidator,
    private readonly proxySessions?: CaptureProxySessionProvider,
  ) {
    this.validateRequest = validateRequest;
  }

  async launch(): Promise<void> {
    if (this.browser?.isConnected()) return;
    this.browser = await chromium.launch({ headless: true, chromiumSandbox: this.config.chromiumSandbox ?? true });
  }

  async capture(input: BrowserCaptureRequest): Promise<CaptureEngineResult> {
    const browser = this.browser;
    if (!browser?.isConnected()) throw new CaptureEngineError("BROWSER_UNAVAILABLE", "The isolated Chromium process is not ready.");
    let root: URL;
    let target: URL;
    try {
      root = await this.validateRequest(input.authorizedRootUrl);
      target = await this.validateRequest(input.url);
      assertUrlWithinAuthorizedScope(root, target);
    } catch {
      throw new CaptureEngineError("URL_BLOCKED", "The requested page failed public URL and authorized-scope validation.");
    }

    const viewport = input.viewport;
    if (!Number.isInteger(viewport.width) || !Number.isInteger(viewport.height) || viewport.width < 320 || viewport.width > this.config.maxWidth || viewport.height < 480 || viewport.height > this.config.maxHeight || viewport.width * viewport.height > this.config.maxPixels) {
      throw new CaptureEngineError("RESOURCE_LIMIT", "The selected viewport exceeds the safe screenshot dimensions.");
    }
    if (!Number.isInteger(input.navigationTimeoutMs) || input.navigationTimeoutMs < 1000 || input.navigationTimeoutMs > this.config.navigationTimeoutMs) {
      throw new CaptureEngineError("INVALID_CAPTURE_CONFIG", "The navigation timeout is outside the allowed range.");
    }
    if (input.timezoneId.length > 80 || !this.isTimezone(input.timezoneId)) throw new CaptureEngineError("INVALID_CAPTURE_CONFIG", "The configured timezone is invalid.");
    if (!["load", "domcontentloaded", "networkidle", "commit"].includes(input.waitUntil)) throw new CaptureEngineError("INVALID_CAPTURE_CONFIG", "The configured navigation readiness mode is invalid.");
    const dynamicMasks = safeSelectorList(input.dynamicMaskSelectors, 20, "Dynamic mask selectors");
    const consentSelectors = safeSelectorList(input.consentBannerSelectors, 10, "Consent banner selectors");
    if (input.readinessSelector !== null && (!input.readinessSelector.trim() || input.readinessSelector.length > 1024)) {
      throw new CaptureEngineError("INVALID_CAPTURE_CONFIG", "The page readiness selector is invalid.");
    }

    const startedAt = Date.now();
    const capturedAt = new Date(startedAt).toISOString();
    const proxySession = await this.registerProxySession(root.origin);
    let context;
    let captureOperation: Promise<CaptureEngineResult> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const proxy = {
        server: proxySession.server,
        username: proxySession.username,
        password: proxySession.password,
        ...(proxySession.bypass ? { bypass: proxySession.bypass } : {}),
      };
      context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 1,
        locale: "en-US",
        timezoneId: input.timezoneId,
        colorScheme: "light",
        reducedMotion: "reduce",
        isMobile: viewport.isMobile,
        hasTouch: viewport.hasTouch,
        serviceWorkers: "block",
        acceptDownloads: false,
        proxy,
      });
      const page = await context.newPage();
      page.setDefaultNavigationTimeout(input.navigationTimeoutMs);
      let requestCount = 0;
      const routeState = { mainFrameRedirectBlocked: false };
      await context.route("**/*", async (route) => {
        requestCount += 1;
        const request = route.request();
        if (requestCount > this.config.maxRequests || !["GET", "HEAD"].includes(request.method())) {
          await route.abort("blockedbyclient");
          return;
        }
        try {
          const checkedUrl = await this.validateRequest(request.url());
          // Every main-frame and subresource request must remain inside the
          // authorized path scope. Origin-only checks would let a page under a
          // scoped root fetch sibling paths outside that authorization.
          assertUrlWithinAuthorizedScope(root, checkedUrl);
          // Chromium follows HTTP redirects internally without routing the
          // redirected request through this handler. Fetch one response at a
          // time so a 3xx cannot make an unchecked request. Redirected pages
          // must be registered at their final authorized URL.
          const response = await route.fetch({ maxRedirects: 0 });
          if (response.status() >= 300 && response.status() < 400) {
            if (request.isNavigationRequest() && request.frame() === page.mainFrame()) routeState.mainFrameRedirectBlocked = true;
            await route.abort("blockedbyclient");
            return;
          }
          await route.fulfill({ response });
        } catch {
          await route.abort("blockedbyclient");
        }
      });
      await context.routeWebSocket("**/*", (socket) => socket.close());

      for (const selector of [...dynamicMasks, ...consentSelectors, ...(input.readinessSelector ? [input.readinessSelector] : [])]) {
        try { await page.evaluate((value) => document.querySelector(value), selector); }
        catch { throw new CaptureEngineError("INVALID_CAPTURE_CONFIG", "A configured page selector is not valid CSS."); }
      }

      captureOperation = this.captureOnPage(page, input, target, dynamicMasks, consentSelectors, capturedAt, startedAt, routeState);
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new CaptureEngineError("CAPTURE_TIMEOUT", "The capture exceeded its total processing time.")), this.config.captureTimeoutMs);
      });
      return await Promise.race([captureOperation, timeout]);
    } catch (error) {
      if (error instanceof CaptureEngineError) throw error;
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new CaptureEngineError("NAVIGATION_TIMEOUT", "The page did not reach its configured readiness state before the navigation timeout.");
      }
      throw new CaptureEngineError("CAPTURE_FAILED", "Chromium could not complete this screenshot capture.");
    } finally {
      if (timer) clearTimeout(timer);
      if (context) await context.close().catch(() => undefined);
      if (captureOperation) await captureOperation.catch(() => undefined);
      if (this.proxySessions) await this.proxySessions.release(proxySession.sessionId).catch(() => undefined);
      else await this.releaseProxySession(proxySession.sessionId).catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    if (this.closing) return this.closing;
    const browser = this.browser;
    this.browser = undefined;
    if (browser) this.closing = browser.close().finally(() => { this.closing = undefined; });
    await this.closing;
  }

  private async captureOnPage(
    page: Page,
    input: BrowserCaptureRequest,
    target: URL,
    dynamicMasks: string[],
    consentSelectors: string[],
    capturedAt: string,
    startedAt: number,
    routeState: { mainFrameRedirectBlocked: boolean },
  ): Promise<CaptureEngineResult> {
    let response;
    try {
      response = await page.goto(target.href, { waitUntil: input.waitUntil, timeout: input.navigationTimeoutMs });
    } catch (error) {
      if (routeState.mainFrameRedirectBlocked) {
        throw new CaptureEngineError("REDIRECT_BLOCKED", "The page returned a redirect. Register its final URL inside the authorized website scope before capturing it.");
      }
      if (error instanceof Error && error.name === "TimeoutError") throw new CaptureEngineError("NAVIGATION_TIMEOUT", "The page did not finish loading before the navigation timeout.");
      throw new CaptureEngineError("NAVIGATION_FAILED", "The page could not be reached through the restricted outbound proxy.");
    }

    if (input.readinessSelector) {
      try {
        await page.locator(input.readinessSelector).first().waitFor({ state: "visible", timeout: input.navigationTimeoutMs });
      } catch {
        throw new CaptureEngineError("READINESS_SELECTOR_TIMEOUT", "The configured page readiness selector did not become visible.");
      }
    }

    await page.evaluate(async () => {
      await Promise.race([
        document.fonts.ready.then(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, 5000)),
      ]);
    });
    await this.waitForDomQuiet(page);

    for (const selector of consentSelectors) {
      try {
        await page.locator(selector).evaluateAll((elements) => elements.forEach((element) => {
          (element as HTMLElement).style.setProperty("visibility", "hidden", "important");
        }));
      } catch {
        throw new CaptureEngineError("INVALID_CAPTURE_CONFIG", "A configured consent-banner selector is not valid CSS.");
      }
    }

    const dimensions = input.fullPage ? await this.scrollForLazyContent(page) : await this.readDimensions(page);
    if (dimensions.width > this.config.maxWidth || dimensions.height > this.config.maxHeight || dimensions.width * dimensions.height > this.config.maxPixels) {
      throw new CaptureEngineError("RESOURCE_LIMIT", "The rendered page exceeds the configured screenshot dimension limits.");
    }
    const mask = dynamicMasks.map((selector) => page.locator(selector));
    let png: Buffer;
    try {
      png = await page.screenshot({
        type: "png",
        fullPage: input.fullPage,
        animations: "disabled",
        caret: "hide",
        mask,
        maskColor: "#ff00ff",
        timeout: this.config.captureTimeoutMs,
      });
    } catch {
      throw new CaptureEngineError("SCREENSHOT_FAILED", "Chromium could not encode the rendered page as a PNG.");
    }
    if (png.byteLength > 20 * 1024 * 1024) throw new CaptureEngineError("RESOURCE_LIMIT", "The screenshot exceeds the maximum stored file size.");
    if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47 || png.readUInt32BE(12) !== 0x49484452) {
      throw new CaptureEngineError("SCREENSHOT_INVALID", "Chromium returned an invalid PNG screenshot.");
    }
    const imageWidth = png.readUInt32BE(16);
    const imageHeight = png.readUInt32BE(20);
    if (imageWidth > this.config.maxWidth || imageHeight > this.config.maxHeight || imageWidth * imageHeight > this.config.maxPixels) {
      throw new CaptureEngineError("RESOURCE_LIMIT", "The encoded screenshot exceeds the configured image limits.");
    }
    try {
      PNG.sync.read(png, { checkCRC: true });
    } catch {
      throw new CaptureEngineError("SCREENSHOT_INVALID", "Chromium returned a corrupt PNG screenshot.");
    }
    const maskedRegions: BrowserCaptureMetadata["maskedRegions"] = [];
    for (const selector of dynamicMasks) {
      const rectangles = await page.locator(selector).evaluateAll((elements, fullPage) => elements.flatMap((element) => {
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return [];
        const x = Math.floor(rect.left);
        const scrollOffset = fullPage ? window.scrollY : 0;
        const y = Math.floor(rect.top + scrollOffset);
        return [[x, y, Math.ceil(rect.right) - x, Math.ceil(rect.bottom + scrollOffset) - y] as const];
      }), input.fullPage);
      for (const rectangle of rectangles) {
        if (maskedRegions.length >= maximumMaskRectangles) {
          throw new CaptureEngineError("RESOURCE_LIMIT", "The configured dynamic masks match too many page elements.");
        }
        maskedRegions.push(rectangle);
      }
    }
    return {
      png,
      metadata: {
        width: imageWidth,
        height: imageHeight,
        durationMs: Date.now() - startedAt,
        capturedAt,
        finalUrl: page.url(),
        responseStatus: response?.status() ?? null,
        maskedRegions,
      },
    };
  }

  private async registerProxySession(allowedOrigin: string): Promise<CaptureProxySession> {
    if (this.proxySessions) return this.proxySessions.register(allowedOrigin);
    const sessionId = randomUUID();
    const username = `sitesentinel-${sessionId}`;
    const password = randomBytes(32).toString("base64url");
    const body = Buffer.from(JSON.stringify({ sessionId, username, password, allowedOrigin, expiresAt: Date.now() + this.config.captureTimeoutMs + 30_000 }), "utf8");
    const path = "/internal/sessions";
    const timestamp = String(Date.now());
    const nonce = randomUUID();
    try {
      const response = await fetch(`${this.config.proxyControlUrl}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-sitesentinel-timestamp": timestamp,
          "x-sitesentinel-nonce": nonce,
          "x-sitesentinel-signature": signInternalRequest(this.config.proxyControlToken, { method: "POST", path, timestamp, nonce, body }),
        },
        body,
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) throw new Error("Proxy session registration was rejected.");
      return { sessionId, username, password, server: this.config.proxyServer };
    } catch {
      throw new CaptureEngineError("EGRESS_PROXY_UNAVAILABLE", "The restricted outbound proxy is unavailable; capture was stopped safely.");
    }
  }

  private async releaseProxySession(sessionId: string): Promise<void> {
    const path = `/internal/sessions/${sessionId}`;
    const body = Buffer.alloc(0);
    const timestamp = String(Date.now());
    const nonce = randomUUID();
    await fetch(`${this.config.proxyControlUrl}${path}`, {
      method: "DELETE",
      headers: {
        "x-sitesentinel-timestamp": timestamp,
        "x-sitesentinel-nonce": nonce,
        "x-sitesentinel-signature": signInternalRequest(this.config.proxyControlToken, { method: "DELETE", path, timestamp, nonce, body }),
      },
      signal: AbortSignal.timeout(3000),
    });
  }

  private async waitForDomQuiet(page: Page): Promise<void> {
    await page.evaluate(async ({ quietMs, timeoutMs }) => new Promise<void>((resolve) => {
      let changedAt = performance.now();
      const observer = new MutationObserver(() => { changedAt = performance.now(); });
      observer.observe(document.documentElement, { attributes: true, childList: true, characterData: true, subtree: true });
      const started = performance.now();
      const check = () => {
        if (performance.now() - changedAt >= quietMs || performance.now() - started >= timeoutMs) {
          observer.disconnect();
          resolve();
        } else setTimeout(check, 50);
      };
      check();
    }), { quietMs: this.config.domStableMilliseconds, timeoutMs: this.config.domStabilityTimeoutMs });
  }

  private async readDimensions(page: Page): Promise<{ width: number; height: number }> {
    return page.evaluate(() => ({
      width: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0, window.innerWidth),
      height: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0, window.innerHeight),
    }));
  }

  private async scrollForLazyContent(page: Page): Promise<{ width: number; height: number }> {
    const result = await page.evaluate(async ({ maxHeight, maxMilliseconds }) => {
      const started = performance.now();
      const step = Math.max(200, Math.floor(window.innerHeight * 0.75));
      let currentHeight = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0);
      for (let offset = 0; offset < currentHeight && offset < maxHeight; offset += step) {
        if (performance.now() - started > maxMilliseconds) return { timedOut: true, width: 0, height: currentHeight };
        window.scrollTo(0, offset);
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        currentHeight = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0);
        if (currentHeight > maxHeight) return { timedOut: false, width: document.documentElement.scrollWidth, height: currentHeight };
      }
      window.scrollTo(0, 0);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return {
        timedOut: false,
        width: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0, window.innerWidth),
        height: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0, window.innerHeight),
      };
    }, { maxHeight: this.config.maxHeight, maxMilliseconds: this.config.scrollTimeoutMs });
    if (result.timedOut) throw new CaptureEngineError("SCROLL_TIMEOUT", "Lazy-loaded page content did not settle within the bounded scroll period.");
    return { width: result.width, height: result.height };
  }

  private isTimezone(value: string): boolean {
    try { new Intl.DateTimeFormat("en-US", { timeZone: value }).format(0); return true; } catch { return false; }
  }
}

