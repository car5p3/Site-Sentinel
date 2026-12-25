import { fireEvent, render, screen } from "@testing-library/react";
import { WebsiteDetail } from "./website-detail";
import { websiteRequest } from "@/lib/websites.client";

jest.mock("@/lib/websites.client", () => ({ websiteRequest: jest.fn(), WebsiteRequestError: class WebsiteRequestError extends Error { constructor(message: string, readonly status: number) { super(message); } } }));
jest.mock("next/link", () => ({ __esModule: true, default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ replace: jest.fn(), refresh: jest.fn() }) }));
jest.mock("@/components/domain-expiration/domain-expiration-dashboard", () => ({ DomainExpirationDashboard: ({ websiteId }: { websiteId: string }) => <div>Domain and certificate records for {websiteId}</div> }));
jest.mock("@/components/monitoring-history/monitoring-history-page", () => ({ MonitoringHistoryPage: ({ websiteId }: { websiteId: string }) => <div>Monitoring history for {websiteId}</div> }));
jest.mock("@/components/websites/visual-capture-panel", () => ({ VisualCapturePanel: () => <div>Visual capture control</div> }));
jest.mock("@/components/uptime/uptime-page-panel", () => ({ UptimePagePanel: () => <div>Uptime check control</div> }));

const requestMock = jest.mocked(websiteRequest);
const id = "fdba7532-cc26-42cc-9db3-2af31669d198";
const website = { id, name: "Example", rootUrl: "https://example.test/", status: "ACTIVE", monitoringEnabled: true, monitoringTimezone: "UTC", pages: [], _count: { uptimeChecks: 0, domainChecks: 0, certificateChecks: 0 } };
const analytics = { generatedAt: "2026-12-24T12:00:00.000Z", range: "7d", website: { id, name: "Example", rootUrl: website.rootUrl, websiteState: "ACTIVE", currentStatus: "UNKNOWN", activelyMonitored: false, uptimePercent: null, latestResponseTimeMs: null, latestVisualChangePercent: null, domainExpiresAt: null, sslExpiresAt: null, lastCheckAt: null, nextScheduledAt: null }, charts: { responseTimeTrend: [], uptimeHistory: [], visualChangeTrend: [], incidentFrequency: [] } };

describe("WebsiteDetail tabs", () => {
  beforeEach(() => requestMock.mockReset().mockImplementation(async (path) => {
    if (path.startsWith(`/websites/${id}`)) return { website } as never;
    if (path.startsWith(`/analytics/websites/${id}`)) return analytics as never;
    if (path.startsWith("/incidents?")) return { incidents: [] } as never;
    return {} as never;
  }));

  it("connects every website tab to its monitoring view or API-backed settings route", async () => {
    render(<WebsiteDetail websiteId={id} />);
    expect(await screen.findByRole("heading", { name: "Example" })).toBeInTheDocument();
    expect(screen.getByText("Current availability")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Pages" }));
    expect(screen.getByText("No pages registered")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Visual monitoring" }));
    expect(screen.getByText("Register a page before running a visual check.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Uptime" }));
    expect(screen.getByText("Register a page before running an HTTP check.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Domain and SSL" }));
    expect(screen.getByText(`Domain and certificate records for ${id}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Incidents" }));
    expect(await screen.findByText("No incidents recorded")).toBeInTheDocument();
    expect(requestMock).toHaveBeenCalledWith(`/incidents?websiteId=${id}&page=1&pageSize=20`);
    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    expect(screen.getByText(`Monitoring history for ${id}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    expect(screen.getByRole("link", { name: "Open full settings" })).toHaveAttribute("href", `/websites/${id}/settings`);
  });
});
