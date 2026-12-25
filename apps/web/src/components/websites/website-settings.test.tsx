import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { MonitorConfiguration, ViewportOption, WebsiteRecord } from "@sitesentinel/shared-types";
import { WebsiteSettings } from "./website-settings";

const replaceRoute = jest.fn();
const mockRouter = { replace: replaceRoute };

jest.mock("next/navigation", () => ({ useRouter: () => mockRouter }));

describe("WebsiteSettings monitoring configuration", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  it("accepts a trailing status-code separator and saves the configured successful code", async () => {
    const websiteId = "20000000-0000-4000-8000-000000000001";
    const pageId = "30000000-0000-4000-8000-000000000001";
    const viewport: ViewportOption = {
      id: "40000000-0000-4000-8000-000000000001",
      key: "desktop-default",
      name: "Desktop",
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      isMobile: false,
      hasTouch: false,
      isBuiltIn: true,
    };
    const config: MonitorConfiguration = {
      id: "50000000-0000-4000-8000-000000000001",
      visualEnabled: true,
      visualIntervalMinutes: 60,
      uptimeEnabled: true,
      uptimeIntervalMinutes: 5,
      uptimeTimeoutMs: 10000,
      maxRedirects: 5,
      maxResponseBytes: 1048576,
      keywordEnabled: false,
      keywordIntervalMinutes: 5,
      keywordCaseSensitive: false,
      keywordMatchMode: "ALL",
      fullPage: true,
      waitUntil: "networkidle",
      timeoutMs: 30000,
      pixelThreshold: 0.1,
      diffThreshold: 0.005,
      readinessSelector: null,
      consentBannerSelectors: [],
      expectedStatusCodes: [200],
      requiredKeywords: [],
      notifyVisualChanges: true,
      notifyUptimeIncidents: true,
      notifyKeywordFailures: true,
      ignoreSelectors: [],
      viewports: [{ viewport }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const website = {
      id: websiteId,
      workspaceId: "60000000-0000-4000-8000-000000000001",
      name: "Authorized website",
      rootUrl: "https://example.test/",
      normalizedHost: "example.test",
      description: null,
      authorizationRecord: "Written authorization",
      authorizationAcknowledgedAt: new Date().toISOString(),
      status: "ACTIVE",
      monitoringEnabled: true,
      monitoringTimezone: "UTC",
      domainMonitoringEnabled: false,
      domainIntervalMinutes: 1440,
      certificateMonitoringEnabled: false,
      certificateIntervalMinutes: 1440,
      notifyDomainExpiry: true,
      notifyCertificateExpiry: true,
      domainReminderDays: [60, 30, 14, 7, 1],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      pages: [{
        id: pageId,
        websiteId,
        name: "Health page",
        url: "https://example.test/health",
        normalizedUrl: "https://example.test/health",
        enabled: true,
        sortOrder: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        monitorConfig: config,
        ignoreRegions: [],
      }],
      maintenanceWindows: [],
    } as WebsiteRecord;
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/viewports")) return jsonResponse({ viewports: [viewport] });
      return jsonResponse({ website });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<WebsiteSettings websiteId={websiteId} initialPageId={pageId} />);
    const reminderDays = await screen.findByLabelText(/Domain reminder milestones/);
    fireEvent.change(reminderDays, { target: { value: "90, 14, 3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save website monitoring preferences" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`/websites/${websiteId}/monitoring-settings`), expect.objectContaining({ method: "PATCH", body: expect.stringContaining('"domainReminderDays":[90,14,3]'), credentials: "include" })));

    const statusCodes = await screen.findByLabelText(/Successful HTTP status codes/);
    fireEvent.change(statusCodes, { target: { value: "200," } });
    fireEvent.click(screen.getByRole("button", { name: "Save page configuration" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`/websites/${websiteId}/pages/${pageId}/configuration`), expect.objectContaining({
      method: "PUT",
      body: expect.stringContaining('"expectedStatusCodes":[200]'),
      credentials: "include",
    })));
    expect(await screen.findByRole("status")).toHaveTextContent("Settings saved for Health page");
  });

  it("shows a structured unavailable state when website settings cannot be loaded", async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/viewports")) return jsonResponse({ viewports: [] });
      return { ok: false, status: 404, json: async () => ({ message: "Website not found." }) } as Response;
    }) as unknown as typeof fetch;

    render(<WebsiteSettings websiteId="20000000-0000-4000-8000-000000000001" />);

    expect(await screen.findByRole("heading", { name: "Website settings unavailable" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Website not found.");
    expect(screen.getByRole("link", { name: "Websites" })).toHaveAttribute("href", "/websites");
  });
});

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}
