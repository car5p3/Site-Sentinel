import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { IncidentDetailPage } from "./incident-detail-page";

const replace = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

describe("IncidentDetailPage", () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; jest.clearAllMocks(); });

  it("loads the timeline and submits acknowledgement and resolution actions", async () => {
    let status = "OPEN";
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        status = String(_input).endsWith("/acknowledge") ? "ACKNOWLEDGED" : "RESOLVED";
        return response(detail(status));
      }
      return response(detail(status));
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<IncidentDetailPage incidentId="incident-1" />);
    expect(await screen.findByRole("heading", { name: "Website availability check failed" })).toBeInTheDocument();
    expect(screen.getByText("Three consecutive HTTP checks failed.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Action note/), { target: { value: "Investigating" } });
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/incidents/incident-1/acknowledge"), expect.objectContaining({ method: "POST", credentials: "include" })));
    expect(await screen.findByRole("button", { name: "Resolve incident" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Resolve incident" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/incidents/incident-1/resolve"), expect.objectContaining({ method: "POST" })));
    expect(await screen.findByText("RESOLVED", { selector: "span" })).toBeInTheDocument();
  });

  it("shows API failures without losing the page", async () => {
    global.fetch = jest.fn().mockResolvedValue(response({ message: "Incident not found" }, 404)) as unknown as typeof fetch;
    render(<IncidentDetailPage incidentId="missing" />);
    expect(await screen.findByText("Incident unavailable")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Incident not found");
  });
});

function detail(status: string) {
  return {
    incident: { id: "incident-1", type: "WEBSITE_DOWN", severity: "CRITICAL", status, title: "Website availability check failed", details: "Three consecutive HTTP checks failed.", occurrenceCount: 3, failureCount: 3, detectedAt: "2026-12-23T00:00:00.000Z", lastDetectedAt: "2026-12-23T00:03:00.000Z", acknowledgedAt: status !== "OPEN" ? "2026-12-23T00:04:00.000Z" : null, acknowledgedBy: null, resolvedAt: status === "RESOLVED" ? "2026-12-23T00:05:00.000Z" : null, resolvedBy: null, durationMs: 300000, website: { id: "site-1", name: "Example Shop", rootUrl: "https://example.com" }, page: { id: "page-1", name: "Home", url: "https://example.com" } },
    timeline: [{ id: "event-1", type: "OPENED", summary: "Website availability check failed", details: null, createdAt: "2026-12-23T00:03:00.000Z", actor: null, monitoringJob: null, visualComparison: null, screenshot: null, uptimeCheck: { status: "ERROR", httpStatusCode: null, responseTimeMs: null, errorCode: "CONNECTION_TIMEOUT", keywordMatched: null, checkedAt: "2026-12-23T00:03:00.000Z" }, domainCheck: null, certificateCheck: null }],
  };
}

function response(body: unknown, status = 200): Response { return { ok: status >= 200 && status < 300, status, json: async () => body } as Response; }
