import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { UptimeHttpChecker, type UptimeOutboundPolicy } from "../../../packages/monitoring/src/uptime-http-check";
import { comparePngImages, type IgnoreRectangle } from "../../../packages/visual-comparison/src/visual-comparison";
import { PlaywrightCaptureEngine, type CaptureEngineConfig } from "../src/capture-engine";
import { startDemoPair, type DemoScenario, type DemoSite } from "./fixtures/demo-sites";

const captureConfig: CaptureEngineConfig = {
  proxyServer: "http://127.0.0.1:1",
  proxyControlUrl: "http://127.0.0.1:1",
  proxyControlToken: "phase22-local-fixture-control-token-only",
  navigationTimeoutMs: 5000,
  captureTimeoutMs: 15_000,
  domStableMilliseconds: 50,
  domStabilityTimeoutMs: 500,
  scrollTimeoutMs: 3000,
  maxWidth: 2048,
  maxHeight: 4096,
  maxPixels: 2_000_000,
  maxRequests: 24,
  chromiumSandbox: false,
};

type LabeledVisualCase = { label: string; expectedChange: boolean; result: ReturnType<typeof comparePngImages> };
type DemoViewport = { id: string; key: string; name: string; width: number; height: number; deviceScaleFactor: number; isMobile: boolean; hasTouch: boolean; isBuiltIn: boolean };

const evaluationViewports: DemoViewport[] = [
  { id: "phase22-desktop", key: "desktop", name: "Desktop", width: 1366, height: 768, deviceScaleFactor: 1, isMobile: false, hasTouch: false, isBuiltIn: false },
  { id: "phase22-tablet", key: "tablet", name: "Tablet", width: 768, height: 1024, deviceScaleFactor: 1, isMobile: true, hasTouch: true, isBuiltIn: false },
  { id: "phase22-mobile", key: "mobile", name: "Mobile", width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true, isBuiltIn: false },
];

test.describe("local student-controlled demo website evaluation", () => {
  let sites: [DemoSite, DemoSite];
  let engine: PlaywrightCaptureEngine;

  test.beforeAll(async () => {
    sites = await startDemoPair();
    const allowedOrigins = new Set(sites.map((site) => new URL(site.url).origin));
    engine = new PlaywrightCaptureEngine(captureConfig, async (value) => {
      const url = new URL(value);
      if (!allowedOrigins.has(url.origin)) throw new Error("The evaluation capture escaped its loopback fixtures.");
      return url;
    }, {
      register: async () => ({ sessionId: "phase22-fixture-session", server: "http://127.0.0.1:1", username: "fixture", password: "phase22-fixture-proxy-password", bypass: "127.0.0.1" }),
      release: async () => undefined,
    });
    await engine.launch();
  });

  test.afterAll(async () => {
    await engine?.close();
    if (sites) await Promise.all(sites.map((site) => site.close()));
  });

  test("captures both authorized demo websites at desktop, tablet, and mobile viewports", async () => {
    const evidence: Array<{ site: string; viewport: string; width: number; height: number; responseStatus: number | null }> = [];
    for (const site of sites) {
      site.setScenario("normal");
      for (const viewport of evaluationViewports) {
        const result = await capture(site, engine, false, viewport);
        expect(result.metadata.width).toBe(viewport.width);
        expect(result.metadata.height).toBe(viewport.height);
        expect(result.metadata.responseStatus).toBe(200);
        expect(new URL(result.metadata.finalUrl).origin).toBe(new URL(site.url).origin);
        evidence.push({ site: site.name, viewport: viewport.key, width: result.metadata.width, height: result.metadata.height, responseStatus: result.metadata.responseStatus });
      }
    }
    console.log(`PHASE22_ACCEPTANCE_CAPTURE=${JSON.stringify(evidence)}`);
  });

  test("measures labeled true and false positives across alert thresholds", async () => {
    const primary = sites[0]!;
    primary.setScenario("normal");
    const baseline = await capture(primary, engine);
    const cases: Array<{ label: string; scenario: DemoScenario; expectedChange: boolean; fullPage?: boolean }> = [
      { label: "removed button", scenario: "removed-button", expectedChange: true },
      { label: "changed text color", scenario: "changed-text-color", expectedChange: true },
      { label: "shifted section", scenario: "shifted-section", expectedChange: true },
      { label: "different page height", scenario: "different-page-height", expectedChange: true, fullPage: true },
      { label: "unchanged normal layout", scenario: "normal", expectedChange: false },
      { label: "dynamic banner with configured mask", scenario: "dynamic-banner", expectedChange: false },
      { label: "changing timestamp with configured mask", scenario: "ignored-timestamp", expectedChange: false },
    ];
    const labeled: LabeledVisualCase[] = [];
    const captureDurations = [baseline.metadata.durationMs];
    const chromiumRssSamples = [browserProcessTreeRss()];

    for (const item of cases) {
      primary.setScenario(item.scenario);
      const current = await capture(primary, engine, item.fullPage ?? true);
      captureDurations.push(current.metadata.durationMs);
      chromiumRssSamples.push(browserProcessTreeRss());
      const ignoredRegions: IgnoreRectangle[] = [...baseline.metadata.maskedRegions, ...current.metadata.maskedRegions];
      labeled.push({
        label: item.label,
        expectedChange: item.expectedChange,
        result: comparePngImages(baseline.png, current.png, { pixelThreshold: 0.1, alertThresholdPercent: 0, ignoredRegions }),
      });
    }

    const thresholdResults = [0, 0.5, 2, 5].map((threshold) => {
      let truePositive = 0;
      let falsePositive = 0;
      let trueNegative = 0;
      let falseNegative = 0;
      let comparisonDurationMs = 0;
      for (const item of cases) {
        primary.setScenario(item.scenario);
        // Capture inputs are fixed for a given label so thresholds only affect classification.
        const captured = labeled.find((entry) => entry.label === item.label)!;
        const detected = captured.result.result === "SIZE_MISMATCH"
          || (captured.result.changedPixels ?? 0) > 0 && (captured.result.changePercentage ?? 0) > threshold;
        comparisonDurationMs += captured.result.comparisonDurationMs;
        if (item.expectedChange && detected) truePositive += 1;
        else if (item.expectedChange) falseNegative += 1;
        else if (detected) falsePositive += 1;
        else trueNegative += 1;
      }
      const precision = truePositive + falsePositive ? truePositive / (truePositive + falsePositive) : null;
      const recall = truePositive + falseNegative ? truePositive / (truePositive + falseNegative) : null;
      const falsePositiveRate = falsePositive + trueNegative ? falsePositive / (falsePositive + trueNegative) : null;
      return { thresholdPercent: threshold, truePositive, falsePositive, trueNegative, falseNegative, precision, recall, falsePositiveRate, averageComparisonDurationMs: comparisonDurationMs / cases.length };
    });

    const positive = labeled.filter(({ expectedChange }) => expectedChange);
    const negative = labeled.filter(({ expectedChange }) => !expectedChange);
    expect(positive.every(({ result }) => result.result === "SIZE_MISMATCH" || (result.changedPixels ?? 0) > 0)).toBe(true);
    expect(negative.every(({ result }) => result.result === "UNCHANGED")).toBe(true);
    console.log(`PHASE22_VISUAL_ACCURACY=${JSON.stringify({ fixtureCount: sites.length, caseCount: labeled.length, cases: labeled.map(({ label, expectedChange, result }) => ({ label, expectedChange, result: result.result, changedPixels: result.changedPixels, changePercentage: result.changePercentage, dimensions: [result.currentWidth, result.currentHeight], comparisonDurationMs: result.comparisonDurationMs })), thresholdResults, averageCaptureDurationMs: captureDurations.reduce((sum, value) => sum + value, 0) / captureDurations.length, chromiumProcessTreeRssSamplesBytes: chromiumRssSamples, peakChromiumProcessTreeRssBytes: Math.max(...chromiumRssSamples) })}`);
  });

  test("checks missing keywords, temporary downtime, recovery, and fixture isolation", async () => {
    const [primary, secondary] = sites;
    const policy = localFixturePolicy([primary, secondary]);
    const checker = new UptimeHttpChecker();
    const options = (site: DemoSite) => ({
      url: site.url,
      authorizedRootUrl: new URL(site.url),
      timeoutMs: 2000,
      maxRedirects: 0,
      maxResponseBytes: 16_384,
      expectedStatusCodes: [200],
      expectedKeywords: ["Expected service notice"],
      keywordCaseSensitive: true,
      keywordMatchMode: "ANY" as const,
    });

    primary.setScenario("normal");
    await expect(checker.check(options(primary), policy)).resolves.toMatchObject({ status: "SUCCESS", keywordMatched: true });
    primary.setScenario("missing-keyword");
    await expect(checker.check(options(primary), policy)).resolves.toMatchObject({ status: "SUCCESS", keywordMatched: false, keywordErrorCode: "KEYWORDS_NOT_FOUND" });
    primary.setScenario("temporary-downtime");
    await expect(checker.check(options(primary), policy)).resolves.toMatchObject({ status: "FAILURE", httpStatusCode: 503 });
    primary.setScenario("recovery");
    await expect(checker.check(options(primary), policy)).resolves.toMatchObject({ status: "SUCCESS", httpStatusCode: 200, keywordMatched: true });
    secondary.setScenario("missing-keyword");
    await expect(checker.check(options(primary), policy)).resolves.toMatchObject({ status: "SUCCESS", keywordMatched: true });
  });
});

async function capture(site: DemoSite, engine: PlaywrightCaptureEngine, fullPage = true, viewport: DemoViewport = {
  id: "phase22-local-fixture", key: "demo", name: "Demo", width: 800, height: 640, deviceScaleFactor: 1, isMobile: false, hasTouch: false, isBuiltIn: false,
}) {
  const root = new URL(site.url);
  return engine.capture({
    url: site.url,
    authorizedRootUrl: site.url,
    viewport,
    fullPage,
    timezoneId: "UTC",
    waitUntil: "domcontentloaded",
    navigationTimeoutMs: 5000,
    readinessSelector: "#content",
    dynamicMaskSelectors: ["#timestamp", "#dynamic-banner"],
    consentBannerSelectors: [],
  }).then((result) => {
    if (root.hostname !== "127.0.0.1") throw new Error("Demo fixture must stay on loopback.");
    return result;
  });
}

function localFixturePolicy(sites: readonly DemoSite[]): UptimeOutboundPolicy {
  const allowed = new Map(sites.map((site) => [new URL(site.url).href, new URL(site.url)]));
  const validated = (value: string): { url: URL; hostname: string; port: number; addresses: readonly [{ address: string; family: 4 }] } => {
    const url = new URL(value);
    if (!allowed.has(url.href) || url.hostname !== "127.0.0.1") throw new Error("Only the exact local demonstration origins are allowed.");
    return { url, hostname: url.hostname, port: Number(url.port), addresses: [{ address: "127.0.0.1", family: 4 }] };
  };
  return {
    validate: async (value) => validated(value),
    validateRedirect: async (_current, location, root) => {
      const target = new URL(location, root);
      return validated(target.href);
    },
  };
}

function browserProcessTreeRss(): number {
  const output = execFileSync("ps", ["-Ao", "pid=", "-o", "ppid=", "-o", "rss=", "-o", "command="], { encoding: "utf8" });
  const processes = output.split("\n").map((line) => {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
    return match ? { pid: Number(match[1]), parentPid: Number(match[2]), rssKb: Number(match[3]), command: match[4]! } : null;
  }).filter((row): row is { pid: number; parentPid: number; rssKb: number; command: string } => row !== null);
  const children = new Map<number, number[]>();
  for (const process of processes) children.set(process.parentPid, [...(children.get(process.parentPid) ?? []), process.pid]);
  const pending = [process.pid];
  const visited = new Set<number>();
  let bytes = 0;
  while (pending.length) {
    const pid = pending.pop()!;
    if (visited.has(pid)) continue;
    visited.add(pid);
    pending.push(...(children.get(pid) ?? []));
  }
  for (const browserProcess of processes) if (visited.has(browserProcess.pid) && /chrom(e|ium)/i.test(browserProcess.command)) bytes += browserProcess.rssKb * 1024;
  return bytes;
}
