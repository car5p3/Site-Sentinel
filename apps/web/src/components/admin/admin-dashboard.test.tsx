import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminDashboard } from "./admin-dashboard";
import { websiteRequest } from "@/lib/websites.client";

jest.mock("@/lib/websites.client", () => ({
  websiteRequest: jest.fn(),
  WebsiteRequestError: class WebsiteRequestError extends Error { constructor(message: string, readonly status: number) { super(message); } },
}));

const api = jest.mocked(websiteRequest);
const user = { id: "user-1", displayName: "Example User", email: "example@example.test", role: "USER" as const, createdAt: "2026-12-01T00:00:00.000Z", disabledAt: null, maxWebsites: 20, maxPagesPerWebsite: 50, maxActiveSchedules: 100, statistics: { activeSessions: 2, websitesCreated: 1, monitoringJobsRequested: 4 } };

describe("AdminDashboard", () => {
  beforeEach(() => { api.mockReset(); window.confirm = jest.fn().mockReturnValue(true); });

  it("shows database-backed summary and service health", async () => {
    api.mockImplementation(async (path) => {
      if (path === "/admin/dashboard") return dashboardFixture as never;
      return { users: [], websites: [], jobs: [], logs: [], pageCount: 0 } as never;
    });
    render(<AdminDashboard />);
    expect(await screen.findByText("Platform operations")).toBeInTheDocument();
    expect(await screen.findByText("Service health")).toBeInTheDocument();
    expect(screen.getByText("Browser service")).toBeInTheDocument();
    expect(screen.getByText(/1\.5 MiB/)).toBeInTheDocument();
    expect(screen.getByText("Open incidents").closest("button")).toBeNull();
    expect(api).toHaveBeenCalledWith("/admin/dashboard");
  });

  it("submits a confirmed suspension and refreshes the user list", async () => {
    api.mockImplementation(async (path, method) => {
      if (path === "/admin/dashboard") return dashboardFixture as never;
      if (path.startsWith("/admin/users?") && method === "GET") return { users: [user], pageCount: 1 } as never;
      if (path === `/admin/users/${user.id}/status` && method === "PATCH") return { user: { ...user, disabledAt: "2026-12-24T00:00:00.000Z" }, revokedSessions: 2 } as never;
      return { users: [user], pageCount: 1 } as never;
    });
    render(<AdminDashboard />);
    fireEvent.click(screen.getByRole("tab", { name: "Users" }));
    const suspend = await screen.findByRole("button", { name: "Suspend" });
    fireEvent.click(suspend);
    await waitFor(() => expect(api).toHaveBeenCalledWith(`/admin/users/${user.id}/status`, "PATCH", { suspended: true }));
    await waitFor(() => expect(api.mock.calls.filter(([path]) => String(path).startsWith("/admin/users?")).length).toBeGreaterThanOrEqual(2));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("This revokes all active sessions."));
  });

  it("submits role, account-limit and session-revocation actions", async () => {
    api.mockImplementation(async (path, method) => {
      if (path === "/admin/dashboard") return dashboardFixture as never;
      if (path.startsWith("/admin/users?") && method === "GET") return { users: [user], pageCount: 1 } as never;
      if (path === `/admin/users/${user.id}/role` && method === "PATCH") return { user: { ...user, role: "ADMIN" } } as never;
      if (path === `/admin/users/${user.id}/limits` && method === "PATCH") return { user: { ...user, maxWebsites: 5 } } as never;
      if (path === `/admin/users/${user.id}/revoke-sessions` && method === "POST") return { revokedSessions: 2 } as never;
      return { users: [user], pageCount: 1 } as never;
    });
    render(<AdminDashboard />);
    fireEvent.click(screen.getByRole("tab", { name: "Users" }));
    const role = await screen.findByRole("combobox", { name: `Role for ${user.email}` });
    fireEvent.change(role, { target: { value: "ADMIN" } });
    await waitFor(() => expect(api).toHaveBeenCalledWith(`/admin/users/${user.id}/role`, "PATCH", { role: "ADMIN" }));

    fireEvent.click(screen.getByRole("button", { name: "Limits" }));
    fireEvent.change(screen.getByLabelText("Websites"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save limits" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith(`/admin/users/${user.id}/limits`, "PATCH", { maxWebsites: 5, maxPagesPerWebsite: 50, maxActiveSchedules: 100 }));

    fireEvent.click(screen.getByRole("button", { name: "Revoke sessions" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith(`/admin/users/${user.id}/revoke-sessions`, "POST"));
  });

  it("renders an API permission error without presenting fake data", async () => {
    api.mockRejectedValue(new Error("Administrator permission is required."));
    render(<AdminDashboard />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Administrator permission is required.");
    expect(screen.queryByText("Service health")).not.toBeInTheDocument();
  });

  it("shows executed job totals and storage attributed to the screenshot creator", async () => {
    api.mockImplementation(async (path) => path === "/admin/dashboard" ? dashboardFixture as never : { users: [], websites: [], jobs: [], logs: [], pageCount: 0 } as never);
    render(<AdminDashboard />);
    expect(await screen.findByText("Monitoring jobs executed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Storage" }));
    expect(await screen.findByText("Storage by user")).toBeInTheDocument();
    expect(screen.getByText("Example User · example@example.test")).toBeInTheDocument();
  });

  it("does not offer a resume action for archived websites", async () => {
    api.mockImplementation(async (path) => {
      if (path === "/admin/dashboard") return dashboardFixture as never;
      if (path.startsWith("/admin/websites?")) return { websites: [archivedWebsite], pageCount: 1 } as never;
      return { users: [], websites: [], jobs: [], logs: [], pageCount: 0 } as never;
    });
    render(<AdminDashboard />);
    fireEvent.click(screen.getByRole("tab", { name: "Websites" }));
    expect(await screen.findByRole("button", { name: "Archived" })).toBeDisabled();
  });

  it("submits website monitoring and storage quota controls", async () => {
    api.mockImplementation(async (path, method) => {
      if (path === "/admin/dashboard") return dashboardFixture as never;
      if (path.startsWith("/admin/websites?") && method === "GET") return { websites: [activeWebsite], pageCount: 1 } as never;
      if (path === `/admin/websites/${activeWebsite.id}/status` && method === "PATCH") return { website: { id: activeWebsite.id, status: "PAUSED" } } as never;
      if (path === `/admin/websites/${activeWebsite.id}/limits` && method === "PATCH") return { website: { id: activeWebsite.id, storageQuotaBytes: "20971520" } } as never;
      return { websites: [activeWebsite], pageCount: 1 } as never;
    });
    render(<AdminDashboard />);
    fireEvent.click(screen.getByRole("tab", { name: "Websites" }));
    fireEvent.click(await screen.findByRole("button", { name: "Suspend monitoring" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith(`/admin/websites/${activeWebsite.id}/status`, "PATCH", { suspended: true }));

    fireEvent.click(screen.getByRole("button", { name: "Storage limit" }));
    fireEvent.change(screen.getByLabelText(/Storage quota/), { target: { value: "20971520" } });
    fireEvent.click(screen.getByRole("button", { name: "Save quota" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith(`/admin/websites/${activeWebsite.id}/limits`, "PATCH", { storageQuotaBytes: "20971520" }));
  });

  it("reviews and confirms a retry for a failed notification delivery", async () => {
    api.mockImplementation(async (path, method) => {
      if (path === "/admin/dashboard") return dashboardFixture as never;
      if (path.startsWith("/admin/notification-deliveries/failed?")) return { deliveries: [failedDelivery], pageCount: 1 } as never;
      if (path === `/admin/notification-deliveries/${failedDelivery.id}/retry` && method === "POST") return { deliveryId: failedDelivery.id, status: "PENDING", retryGeneration: 1 } as never;
      return { jobs: [], pageCount: 0 } as never;
    });
    render(<AdminDashboard />);
    fireEvent.click(screen.getByRole("tab", { name: "Queues" }));
    const retry = await screen.findByRole("button", { name: "Retry delivery" });
    fireEvent.click(retry);
    await waitFor(() => expect(api).toHaveBeenCalledWith(`/admin/notification-deliveries/${failedDelivery.id}/retry`, "POST"));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("a duplicate is possible"));
  });

  it("searches and paginates audit records", async () => {
    api.mockImplementation(async (path) => {
      if (path === "/admin/dashboard") return dashboardFixture as never;
      if (path.startsWith("/admin/audit-logs?")) return { logs: [], pageCount: 2 } as never;
      return { jobs: [], pageCount: 0 } as never;
    });
    render(<AdminDashboard />);
    fireEvent.click(screen.getByRole("tab", { name: "Audit logs" }));
    const input = await screen.findByRole("textbox", { name: "Search Audit logs" });
    fireEvent.change(input, { target: { value: "AUTH_LOGIN_FAILED" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith(expect.stringContaining("search=AUTH_LOGIN_FAILED")));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(api).toHaveBeenCalledWith(expect.stringContaining("page=2")));
  });

  it("confirms and submits a safe failed monitoring-job retry", async () => {
    api.mockImplementation(async (path, method) => {
      if (path === "/admin/dashboard") return dashboardFixture as never;
      if (path.startsWith("/admin/jobs/failed?")) return { jobs: [failedJob], pageCount: 1 } as never;
      if (path === `/admin/jobs/${failedJob.id}/retry` && method === "POST") return { jobId: "retry-job", status: "PENDING" } as never;
      return { deliveries: [], pageCount: 0 } as never;
    });
    render(<AdminDashboard />);
    fireEvent.click(screen.getByRole("tab", { name: "Queues" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Retry$/ }));
    await waitFor(() => expect(api).toHaveBeenCalledWith(`/admin/jobs/${failedJob.id}/retry`, "POST"));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("new retry"));
  });
});

const dashboardFixture = {
  generatedAt: "2026-12-24T00:00:00.000Z",
  summary: { totalUsers: 2, activeUsers: 2, registeredWebsites: 1, activelyMonitoredWebsites: 1, activeMonitoringConfigurations: 3, completedMonitoringJobs: 5, failedMonitoringJobs: 1, executedMonitoringJobs: 6, retryAttemptsOnFailedJobs: 3, openIncidents: 1, screenshotCount: 2, storageUsedBytes: "1572864", baselineScreenshotCount: 1, baselineStorageBytes: "1048576" },
  dependencies: { database: "ok", redis: "ok", worker: "ok", workers: [{ workerId: "worker:1", heartbeatAt: "2026-12-24T00:00:00.000Z", queues: ["visual-capture"] }], browser: "unavailable" },
  queues: [{ name: "visual-capture", status: "ok", counts: { waiting: 0, active: 1, delayed: 0, completed: 2, failed: 1, waitingChildren: 0 } }],
  storage: { byWebsite: [], byUser: [{ user: { id: user.id, email: user.email, displayName: user.displayName }, screenshotCount: 1, storageUsedBytes: "1572864" }], retention: { screenshotDays: 30 }, cleanupHistory: [] },
};

const archivedWebsite = {
  id: "website-archived",
  name: "Archived website",
  rootUrl: "https://archived.example.test/",
  normalizedHost: "archived.example.test",
  status: "ARCHIVED",
  authorizationAcknowledgedAt: "2026-12-24T00:00:00.000Z",
  createdAt: "2026-12-01T00:00:00.000Z",
  storageQuotaBytes: "5368709120",
  workspace: { name: "Archived workspace" },
  createdBy: null,
  _count: { pages: 1, monitoringSchedules: 0 },
  usage: { screenshotCount: 0, storageUsedBytes: "0", jobsLast30Days: 0, attemptsLast30Days: 0 },
};

const failedDelivery = {
  id: "delivery-failed",
  eventType: "WEBSITE_OFFLINE",
  status: "FAILED",
  attemptCount: 5,
  manualRetryCount: 0,
  errorCode: "WEBHOOK_HTTP_503",
  responseCode: 503,
  createdAt: "2026-12-24T00:00:00.000Z",
  updatedAt: "2026-12-24T00:05:00.000Z",
  notificationChannel: { id: "channel-1", name: "Ops channel", provider: "WEBHOOK", enabled: true },
  website: { id: "website-1", name: "Example website" },
};

const activeWebsite = {
  ...archivedWebsite,
  id: "website-active",
  name: "Active website",
  rootUrl: "https://active.example.test/",
  normalizedHost: "active.example.test",
  status: "ACTIVE",
};

const failedJob = {
  id: "job-failed",
  type: "UPTIME",
  queueName: "uptime-check",
  scheduledFor: "2026-12-24T00:00:00.000Z",
  finishedAt: "2026-12-24T00:05:00.000Z",
  attemptCount: 3,
  maxAttempts: 3,
  errorCode: "HTTP_FAILURE",
  errorSummary: "The check failed.",
  website: { id: activeWebsite.id, name: activeWebsite.name, status: "ACTIVE" },
  websitePage: null,
};
