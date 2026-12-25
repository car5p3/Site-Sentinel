import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { MonitoringHistoryItem } from "@sitesentinel/shared-types";
import { MonitoringHistoryPage } from "./monitoring-history-page";

describe("MonitoringHistoryPage", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  it("renders job evidence and applies type, status, search and page filters", async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      return jsonResponse({ jobs: [job()], total: 21, page: Number(url.searchParams.get("page") ?? 1), pageSize: 20, pageCount: 2 });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<MonitoringHistoryPage />);

    expect(await screen.findByText("Example Shop")).toBeInTheDocument();
    expect(screen.getByText("HTTP and keyword")).toBeInTheDocument();
    expect(screen.getByText(/Next check:/)).toHaveTextContent("Next check: 1/15/2026");
    expect(screen.getByText(/Duration:/)).toHaveTextContent("Duration: 800 ms");
    expect(screen.getByText(/Worker worker-1/)).toBeInTheDocument();
    expect(screen.getByText("HTTP_500")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Filter by job type"), { target: { value: "UPTIME" } });
    await waitFor(() => expect(requestQueries(fetchMock).some((query) => query.get("type") === "UPTIME")).toBe(true));

    fireEvent.change(screen.getByLabelText("Filter by status"), { target: { value: "FAILED" } });
    fireEvent.change(screen.getByLabelText("Search monitoring history"), { target: { value: "Example Shop" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(requestQueries(fetchMock).some((query) => query.get("type") === "UPTIME" && query.get("status") === "FAILED" && query.get("search") === "Example Shop")).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(requestQueries(fetchMock).some((query) => query.get("page") === "2")).toBe(true));
  });

  it("queues a retry for a failed job and reports the new logical job id", async () => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") return jsonResponse({ jobId: "retry-12345678", status: "PENDING" }, 202);
      return jsonResponse({ jobs: [job({ status: "FAILED" })], total: 1, page: 1, pageSize: 20, pageCount: 1 });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<MonitoringHistoryPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Retry queued (retry-12)");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/monitoring-jobs/job-1/retry"), expect.objectContaining({ method: "POST", credentials: "include" })));
  });

  it("shows loading, API errors and an empty result state", async () => {
    let resolveResponse: ((response: Response) => void) | undefined;
    const fetchMock = jest.fn(() => new Promise<Response>((resolve) => { resolveResponse = resolve; }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const { unmount } = render(<MonitoringHistoryPage />);
    expect(screen.getByText("Loading monitoring history")).toBeInTheDocument();
    await waitFor(() => expect(resolveResponse).toBeDefined());
    resolveResponse!(jsonResponse({ message: "History service unavailable" }, 503));
    expect(await screen.findByRole("alert")).toHaveTextContent("History service unavailable");

    global.fetch = jest.fn().mockResolvedValue(jsonResponse({ jobs: [], total: 0, page: 1, pageSize: 20, pageCount: 0 })) as unknown as typeof fetch;
    unmount();
    render(<MonitoringHistoryPage />);
    expect(await screen.findByText("No monitoring jobs found")).toBeInTheDocument();
  });
});

function job(overrides: Partial<MonitoringHistoryItem> = {}): MonitoringHistoryItem {
  return {
    id: "job-1",
    type: "UPTIME",
    status: "FAILED",
    scheduledFor: "2026-01-15T10:00:00.000Z",
    startedAt: "2026-01-15T10:00:01.000Z",
    finishedAt: "2026-01-15T10:00:01.800Z",
    durationMs: 800,
    attemptCount: 3,
    maxAttempts: 3,
    errorCode: "HTTP_500",
    errorSummary: "The site returned a server error.",
    workerId: "worker-1",
    retryOfJobId: null,
    createdAt: "2026-01-15T10:00:00.000Z",
    nextScheduledAt: "2026-01-15T10:05:00.000Z",
    website: { id: "website-1", name: "Example Shop" },
    page: { id: "page-1", name: "Home", url: "https://example.test/" },
    ...overrides,
  };
}

function requestQueries(fetchMock: jest.Mock): URLSearchParams[] {
  return fetchMock.mock.calls.map(([input]) => new URL(String(input)).searchParams);
}

function jsonResponse(payload: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => payload } as Response;
}
