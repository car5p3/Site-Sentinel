import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { VisualCaptureHistoryItem, WebsitePageRecord } from "@sitesentinel/shared-types";
import { VisualCapturePanel } from "./visual-capture-panel";

const replaceRoute = jest.fn();
const mockRouter = { replace: replaceRoute };

jest.mock("next/navigation", () => ({ useRouter: () => mockRouter }));

describe("VisualCapturePanel", () => {
  const originalFetch = global.fetch;
  const websiteId = "20000000-0000-4000-8000-000000000001";
  const page = {
    id: "30000000-0000-4000-8000-000000000001",
    name: "Home",
    url: "https://shop.example.com/",
    enabled: true,
    monitorConfig: {
      viewports: [{ viewport: { id: "40000000-0000-4000-8000-000000000001", name: "Desktop", key: "desktop-default", width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false, isBuiltIn: true } }],
    },
  } as WebsitePageRecord;

  afterEach(() => { global.fetch = originalFetch; jest.clearAllMocks(); });

  it("queues the selected viewport and displays the real queued job state", async () => {
    let jobs: VisualCaptureHistoryItem[] = [];
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        jobs = [{
          id: "job-12345678",
          status: "QUEUED",
          attemptCount: 0,
          maxAttempts: 3,
          errorCode: null,
          errorSummary: null,
          durationMs: null,
          createdAt: new Date().toISOString(),
          startedAt: null,
          finishedAt: null,
          captureConfig: null,
          screenshots: [],
          comparisons: [],
        }];
        return jsonResponse({ jobId: jobs[0]!.id, status: "QUEUED", queuedAt: jobs[0]!.createdAt, maxAttempts: 3 }, 202);
      }
      return jsonResponse({ jobs });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<VisualCapturePanel websiteId={websiteId} page={page} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`/websites/${websiteId}/pages/${page.id}/visual-checks`), expect.objectContaining({ method: "GET" })));
    fireEvent.click(screen.getByRole("button", { name: "Run Visual Check" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Visual check queued (job-1234)");
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`/websites/${websiteId}/pages/${page.id}/visual-checks`), expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ viewportIds: ["40000000-0000-4000-8000-000000000001"] }),
      credentials: "include",
    }));
    expect(screen.getAllByText("QUEUED")).toHaveLength(2);
  });

  it("shows a classified failure and offers a retry action", async () => {
    const failedJob: VisualCaptureHistoryItem = {
      id: "job-failed-1",
      status: "FAILED",
      attemptCount: 3,
      maxAttempts: 3,
      errorCode: "NAVIGATION_TIMEOUT",
      errorSummary: "The page did not finish loading.",
      durationMs: 15_000,
      createdAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      captureConfig: null,
      screenshots: [],
      comparisons: [],
    };
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse({ jobs: [failedJob] }));
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<VisualCapturePanel websiteId={websiteId} page={page} />);

    expect(await screen.findByRole("button", { name: "Retry capture" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("NAVIGATION_TIMEOUT");
    expect(screen.getByRole("alert")).toHaveTextContent("The page did not finish loading.");
  });

  it("loads a private screenshot preview and refreshes its temporary URL", async () => {
    const screenshotId = "screenshot-1";
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("download-url")) return jsonResponse({ url: "https://private-storage.example/signed.png?token=temporary" });
      void init;
      return jsonResponse({ jobs: [{
        id: "job-complete-1",
        status: "COMPLETED",
        attemptCount: 1,
        maxAttempts: 3,
        errorCode: null,
        errorSummary: null,
        durationMs: 1200,
        createdAt: new Date().toISOString(),
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        captureConfig: null,
        screenshots: [{
          id: screenshotId,
          viewportId: "40000000-0000-4000-8000-000000000001",
          width: 800,
          height: 600,
          byteSize: "1234",
          capturedAt: new Date().toISOString(),
          purpose: "ORDINARY",
          storageDeletedAt: null,
        }],
        comparisons: [],
      }] });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<VisualCapturePanel websiteId={websiteId} page={page} />);

    const preview = await screen.findByRole("img", { name: "Latest Home screenshot, 800 by 600 pixels" });
    expect(preview).toHaveAttribute("src", "https://private-storage.example/signed.png?token=temporary");
    expect(await screen.findByText(/Last screenshot/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh preview link" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([input]) => String(input).includes("download-url"))).toHaveLength(2));
    expect(fetchMock.mock.calls.every(([, init]) => init?.credentials === "include")).toBe(true);
  });

  it("shows a persisted change summary and loads its private difference image", async () => {
    const comparisonId = "comparison-1";
    const diffScreenshotId = "diff-screenshot-1";
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("download-url")) return jsonResponse({ url: `https://private-storage.example/${url.includes(diffScreenshotId) ? "diff" : "current"}.png?token=temporary` });
      void init;
      return jsonResponse({ jobs: [{
        id: "job-changed-1",
        status: "COMPLETED",
        attemptCount: 1,
        maxAttempts: 3,
        errorCode: null,
        errorSummary: null,
        durationMs: 1200,
        createdAt: new Date().toISOString(),
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        captureConfig: null,
        screenshots: [],
        comparisons: [{
          id: comparisonId,
          baselineId: "baseline-1",
          actualScreenshotId: "screenshot-1",
          diffScreenshotId,
          overlayScreenshotId: null,
          diffScreenshotAvailable: true,
          overlayScreenshotAvailable: false,
          result: "CHANGED",
          totalPixels: "1200",
          comparedPixels: "1200",
          ignoredPixels: "0",
          changedPixels: "60",
          changePercentage: 5,
          pixelThreshold: 0.1,
          alertThresholdPercent: 0.5,
          comparisonDurationMs: 6,
          boundingBoxes: [{ x: 8, y: 8, width: 24, height: 16 }],
          boundingBoxesTruncated: false,
          errorCode: null,
          errorSummary: null,
          completedAt: new Date().toISOString(),
        }],
      }] });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<VisualCapturePanel websiteId={websiteId} page={page} />);

    expect(await screen.findByText(/5\.00% of compared pixels changed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "View difference" }));
    expect(await screen.findByRole("img", { name: "difference for visual comparison" })).toHaveAttribute("src", "https://private-storage.example/diff.png?token=temporary");
    expect(screen.getByText("Private difference image · temporary access link")).toBeInTheDocument();
    expect(fetchMock.mock.calls.every(([, init]) => init?.credentials === "include")).toBe(true);
  });
});

function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  } as Response;
}
