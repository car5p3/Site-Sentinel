import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { UptimeCheckRecord, UptimePageStats } from "@sitesentinel/shared-types";
import { UptimePagePanel } from "./uptime-page-panel";

const replaceRoute = jest.fn();
const mockRouter = { replace: replaceRoute };

jest.mock("next/navigation", () => ({ useRouter: () => mockRouter }));

describe("UptimePagePanel", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it("waits for the exact queued job instead of treating a recent previous check as its result", async () => {
    const websiteId = "20000000-0000-4000-8000-000000000001";
    const pageId = "30000000-0000-4000-8000-000000000001";
    const queuedAt = "2026-12-23T12:00:00.000Z";
    const previousCheck = makeCheck("job-previous", new Date(new Date(queuedAt).getTime() - 500).toISOString());
    const completedCheck = makeCheck("job-current", queuedAt);
    const statsResponses = [makeStats(previousCheck), makeStats(previousCheck), makeStats(completedCheck)];
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") return jsonResponse({ jobId: "job-current", status: "QUEUED", queuedAt, maxAttempts: 3 }, 202);
      return jsonResponse(statsResponses.shift() ?? makeStats(completedCheck));
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<UptimePagePanel websiteId={websiteId} pageId={pageId} configured />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Run uptime check" })).toBeEnabled());

    jest.useFakeTimers({ now: new Date(queuedAt) });
    fireEvent.click(screen.getByRole("button", { name: "Run uptime check" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Waiting for the worker result");

    await act(async () => {
      jest.advanceTimersByTime(800);
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for the worker result");
    expect(screen.getByRole("button", { name: "Checking…" })).toBeDisabled();

    await act(async () => {
      jest.advanceTimersByTime(1500);
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Run uptime check" })).toBeEnabled();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`/websites/${websiteId}/pages/${pageId}/uptime-checks`), expect.objectContaining({ method: "POST", credentials: "include" }));
  });
});

function makeCheck(monitoringJobId: string, checkedAt: string): UptimeCheckRecord {
  return {
    id: `check-${monitoringJobId}`,
    monitoringJobId,
    status: "ERROR",
    httpStatusCode: null,
    responseTimeMs: null,
    keywordMatched: null,
    keywordErrorCode: null,
    errorCode: "CONNECTION_TIMEOUT",
    failureMessage: "The request timed out.",
    redirectCount: 0,
    redirectChain: [],
    checkedAt,
  };
}

function makeStats(latestCheck: UptimeCheckRecord): UptimePageStats {
  return {
    website: { id: "20000000-0000-4000-8000-000000000001", name: "Example" },
    page: { id: "30000000-0000-4000-8000-000000000001", name: "Health", url: "https://example.test/health" },
    currentStatus: "DOWN",
    latestCheck,
    uptime24h: { uptimePercent: 0, successfulChecks: 0, totalChecks: 1, downtimeMs: 0 },
    uptime7d: { uptimePercent: 0, successfulChecks: 0, totalChecks: 1, downtimeMs: 0 },
    uptime30d: { uptimePercent: 0, successfulChecks: 0, totalChecks: 1, downtimeMs: 0 },
    averageResponseTimeMs: null,
    minimumResponseTimeMs: null,
    maximumResponseTimeMs: null,
    p95ResponseTimeMs: null,
    lastSuccessfulCheckAt: null,
    lastFailedCheckAt: latestCheck.checkedAt,
    recentChecks: [latestCheck],
    outages: [],
    configuration: {
      uptimeEnabled: true,
      uptimeIntervalMinutes: 5,
      uptimeTimeoutMs: 10000,
      maxRedirects: 5,
      maxResponseBytes: 1048576,
      expectedStatusCodes: [200],
      keywordEnabled: false,
      keywordIntervalMinutes: 5,
      requiredKeywords: [],
      keywordCaseSensitive: false,
      keywordMatchMode: "ALL",
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}
