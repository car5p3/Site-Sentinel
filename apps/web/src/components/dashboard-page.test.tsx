import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DashboardPage } from "./dashboard-page";
import { websiteRequest } from "@/lib/websites.client";
import type { DashboardResponse, WebsiteOverviewResponse } from "@/lib/analytics.types";

jest.mock("@/lib/websites.client", () => ({ websiteRequest: jest.fn(), WebsiteRequestError: class WebsiteRequestError extends Error { constructor(message: string, readonly status: number) { super(message); } } }));
jest.mock("next/link", () => ({ __esModule: true, default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ replace: jest.fn() }) }));

const summary: DashboardResponse = {
  generatedAt: "2026-12-24T12:00:00.000Z", range: "7d",
  summary: { totalWebsites: 1, activelyMonitoredWebsites: 1, onlineWebsites: 1, offlineWebsites: 0, unknownWebsites: 0, openIncidents: 0, pendingVisualChanges: 0, domainsExpiringSoon: 0, sslCertificatesExpiringSoon: 0, averageResponseTimeMs: 120, overallUptimePercent: 100, uptimeSamples: 2 },
  charts: {
    responseTimeTrend: [{ at: "2026-12-24T00:00:00.000Z", responseTimeMs: 120 }],
    uptimeHistory: [{ at: "2026-12-24T00:00:00.000Z", uptimePercent: 100, samples: 2 }],
    visualChangeTrend: [{ at: "2026-12-24T00:00:00.000Z", changePercent: null, samples: 0 }],
    incidentFrequency: [{ at: "2026-12-24T00:00:00.000Z", incidentCount: 0 }],
    expirationOverview: [{ bucket: "UNKNOWN", domains: 0, sslCertificates: 0 }],
  },
  activity: { visualChanges: [], incidents: [], recoveries: [], pendingBaselines: [], upcomingExpirations: [], monitoringFailures: [] },
  definitions: { overallUptime: "sample ratio", websiteUptime: "sample ratio", websiteStatus: "latest check", responseTime: "mean", incidentFrequency: "new incidents", expirySoon: "30 days" },
};
const site: WebsiteOverviewResponse["websites"][number] = {
  id: "b019ddda-9c72-4ea8-999d-6b5b998826ba", name: "Example", rootUrl: "https://example.test/", websiteState: "ACTIVE", currentStatus: "UP", activelyMonitored: true, uptimePercent: 100, latestResponseTimeMs: 120, latestVisualChangePercent: null, domainExpiresAt: null, sslExpiresAt: null, lastCheckAt: "2026-12-24T12:00:00.000Z", nextScheduledAt: null,
};
const websiteRows: WebsiteOverviewResponse = { websites: [site], total: 1, page: 1, pageSize: 10, pageCount: 1, range: "7d" };
const requestMock = jest.mocked(websiteRequest);

describe("DashboardPage", () => {
  beforeEach(() => { requestMock.mockReset().mockImplementation(async (path) => path.startsWith("/analytics/dashboard") ? summary as never : websiteRows as never); });

  it("loads real analytics, the website table, charts and activity empty states", async () => {
    render(<DashboardPage />);
    expect(await screen.findByRole("heading", { name: "Monitoring dashboard" })).toBeInTheDocument();
    expect(screen.getAllByText("100.00%")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Example" })).toHaveAttribute("href", `/websites/${site.id}`);
    expect(screen.getByText("Response time trend")).toBeInTheDocument();
    expect(screen.getByText("Upcoming expirations")).toBeInTheDocument();
    expect(screen.getByText(/Availability totals cover active websites/)).toBeInTheDocument();
    expect(requestMock).toHaveBeenCalledWith("/analytics/dashboard?range=7d");
    expect(requestMock).toHaveBeenCalledWith(expect.stringContaining("/analytics/websites?range=7d&page=1"));
  });

  it("requests the selected date range and retries a failed initial load", async () => {
    requestMock.mockRejectedValueOnce(new Error("Dashboard unavailable"));
    render(<DashboardPage />);
    expect(await screen.findByRole("heading", { name: "Dashboard unavailable" })).toBeInTheDocument();
    requestMock.mockImplementation(async (path) => path.startsWith("/analytics/dashboard") ? { ...summary, range: "24h" } as never : websiteRows as never);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Monitoring dashboard" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "24 hours" }));
    await waitFor(() => expect(requestMock).toHaveBeenCalledWith("/analytics/dashboard?range=24h"));
  });

  it("applies website search, status filtering, sorting, pagination and manual refresh", async () => {
    requestMock.mockImplementation(async (path) => {
      if (path.startsWith("/analytics/dashboard")) return summary as never;
      const params = new URLSearchParams(path.split("?")[1]);
      return { ...websiteRows, page: Number(params.get("page") ?? 1), total: 2, pageCount: 2 } as never;
    });

    render(<DashboardPage />);
    expect(await screen.findByRole("heading", { name: "Monitoring dashboard" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Search websites" }), { target: { value: "Example" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Filter websites by status" }), { target: { value: "DOWN" } });
    await waitFor(() => expect(requestMock).toHaveBeenCalledWith(expect.stringContaining("search=Example&status=DOWN")));

    fireEvent.click(screen.getByRole("button", { name: "Status" }));
    await waitFor(() => expect(requestMock).toHaveBeenCalledWith(expect.stringContaining("sortBy=status&sortOrder=desc")));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(requestMock).toHaveBeenCalledWith(expect.stringContaining("page=2")));

    const dashboardRequestsBeforeRefresh = requestMock.mock.calls.filter(([path]) => String(path).startsWith("/analytics/dashboard")).length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh dashboard" }));
    await waitFor(() => expect(requestMock.mock.calls.filter(([path]) => String(path).startsWith("/analytics/dashboard")).length).toBeGreaterThan(dashboardRequestsBeforeRefresh));
  });
});
