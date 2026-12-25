import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SettingsPage } from "./settings-page";

const mockReplace = jest.fn();
const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ replace: mockReplace, refresh: mockRefresh }) }));

const basePreferences = {
  visualIntervalMinutes: 60, uptimeIntervalMinutes: 5, defaultViewportKeys: ["desktop-default"], visualAlertPercent: 0.5, monitoringTimezone: "UTC",
  screenshotFullPage: true, screenshotWaitUntil: "networkidle", screenshotTimeoutMs: 30000, defaultNotificationChannelIds: [] as string[],
  notificationEventPreferences: ["WEBSITE_OFFLINE"], notificationCooldownSeconds: 300, notifyRecovery: true, domainExpiryReminderDays: [60, 30, 14, 7, 1],
  certificateExpiryReminderDays: [60, 30, 14, 7, 1], theme: "SYSTEM", sidebarCollapsed: false,
};
const settings = {
  profile: { id: "user-1", displayName: "Settings User", email: "settings@example.test", pendingEmail: null, emailVerifiedAt: null, createdAt: "2026-12-01T00:00:00.000Z", role: "USER" },
  preferences: basePreferences,
  sessions: [
    { id: "session-current", createdAt: "2026-12-24T00:00:00.000Z", lastActivityAt: "2026-12-24T01:00:00.000Z", expiresAt: "2027-01-01T00:00:00.000Z", ipAddress: "192.0.2.1", userAgent: "Current browser", current: true },
    { id: "session-other", createdAt: "2026-12-23T00:00:00.000Z", lastActivityAt: null, expiresAt: "2026-12-31T00:00:00.000Z", ipAddress: null, userAgent: "Other browser", current: false },
  ],
  notificationChannels: [{ id: "channel-1", name: "Operations", provider: "SLACK", enabled: true, workspace: { id: "workspace-1", name: "Personal workspace" } }],
  account: { websiteCount: 1, limits: { maxWebsites: 20, maxPagesPerWebsite: 50, maxActiveSchedules: 100 }, storageUsedBytes: "1024", storageQuotaBytes: "5368709120", screenshotCount: 2 },
};

describe("SettingsPage", () => {
  const originalFetch = global.fetch;
  const originalConfirm = window.confirm;
  let calls: Array<{ url: string; init?: RequestInit }>;
  let settingsResponse: typeof settings;
  let settingsFailuresRemaining: number;

  beforeEach(() => {
    calls = [];
    settingsResponse = settings;
    settingsFailuresRemaining = 0;
    mockReplace.mockClear(); mockRefresh.mockClear();
    window.confirm = jest.fn().mockReturnValue(true);
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.endsWith("/settings")) {
        if (settingsFailuresRemaining > 0) {
          settingsFailuresRemaining -= 1;
          return { ok: false, status: 503, json: async () => ({ message: "Settings temporarily unavailable." }) } as Response;
        }
        return json(settingsResponse) as Response;
      }
      if (url.endsWith("/viewports")) return json({ viewports: [{ id: "viewport-desktop", key: "desktop-default", name: "Desktop", width: 1440, height: 900, deviceScaleFactor: 1 }, { id: "viewport-mobile", key: "mobile-default", name: "Mobile", width: 390, height: 844, deviceScaleFactor: 1 }] }) as Response;
      if (url.endsWith("/settings/profile")) return json({ profile: { displayName: "Settings User", email: settings.profile.email, pendingEmail: "verified@example.test" }, message: "Check the new address to confirm the change." }) as Response;
      if (url.endsWith("/settings/preferences")) return json({ preferences: JSON.parse(String(init?.body ?? "{}")) }) as Response;
      if (url.endsWith("/settings/sessions/session-other")) return json({ revoked: true, currentSession: false }) as Response;
      if (url.endsWith("/settings/account")) return json({ deleted: true }) as Response;
      return json({}) as Response;
    }) as typeof fetch;
  });

  afterEach(() => { global.fetch = originalFetch; window.confirm = originalConfirm; });

  it("shows loading and API failure states and recovers when retried", async () => {
    settingsFailuresRemaining = 1;
    render(<SettingsPage />);
    expect(screen.getByRole("status", { name: "Loading settings" })).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("Settings temporarily unavailable.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("heading", { name: "User settings" });
  });

  it("saves monitoring and notification defaults and applies appearance immediately", async () => {
    const preferenceEvent = jest.fn();
    window.addEventListener("sitesentinel:settings-updated", preferenceEvent);
    render(<SettingsPage />);
    await screen.findByRole("heading", { name: "User settings" });
    fireEvent.change(screen.getByLabelText("Default visual interval"), { target: { value: "180" } });
    fireEvent.click(screen.getByLabelText("Mobile · 390×844"));
    fireEvent.click(screen.getByText("Operations · SLACK").closest("label")!);
    fireEvent.click(screen.getByLabelText("Dark"));
    fireEvent.click(screen.getByLabelText("Send recovery notifications"));
    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/settings/preferences") && call.init?.method === "PATCH")).toBe(true));
    const savedCall = calls.find((call) => call.url.endsWith("/settings/preferences") && call.init?.method === "PATCH");
    expect(JSON.parse(String(savedCall?.init?.body))).toMatchObject({ visualIntervalMinutes: 180, defaultViewportKeys: ["desktop-default", "mobile-default"], defaultNotificationChannelIds: ["channel-1"], theme: "DARK", notifyRecovery: false });
    expect(await screen.findByRole("status")).toHaveTextContent("Monitoring defaults apply to websites created from now on.");
    expect(preferenceEvent).toHaveBeenCalledWith(expect.objectContaining({ detail: expect.objectContaining({ theme: "DARK", sidebarCollapsed: false }) }));
    window.removeEventListener("sitesentinel:settings-updated", preferenceEvent);
  });

  it("requires current password when requesting an email change and lists per-session controls", async () => {
    render(<SettingsPage />);
    await screen.findByRole("heading", { name: "User settings" });
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "verified@example.test" } });
    fireEvent.change(screen.getByLabelText("Current password for email change"), { target: { value: "Correct!Horse42" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/settings/profile") && call.init?.method === "PATCH")).toBe(true));
    const emailCall = calls.find((call) => call.url.endsWith("/settings/profile"));
    expect(JSON.parse(String(emailCall?.init?.body))).toMatchObject({ email: "verified@example.test", currentPassword: "Correct!Horse42" });
    expect(await screen.findByText(/Verification is pending for verified@example.test/)).toBeInTheDocument();
    expect(screen.getByText(/Other browser/)).toBeInTheDocument();
    const otherSession = screen.getByText("Other browser").closest("li")!;
    fireEvent.click(within(otherSession).getByRole("button", { name: "Revoke session" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/settings/sessions/session-other") && call.init?.method === "DELETE")).toBe(true));
  });

  it("keeps one default viewport selected and lets users remove a disabled notification channel", async () => {
    settingsResponse = {
      ...settings,
      preferences: { ...basePreferences, defaultNotificationChannelIds: ["channel-disabled"] },
      notificationChannels: [
        ...settings.notificationChannels,
        { id: "channel-disabled", name: "Paused alerts", provider: "WEBHOOK", enabled: false, workspace: { id: "workspace-1", name: "Personal workspace" } },
        { id: "channel-unselected", name: "Unavailable alerts", provider: "SLACK", enabled: false, workspace: { id: "workspace-1", name: "Personal workspace" } },
      ],
    };
    render(<SettingsPage />);
    await screen.findByRole("heading", { name: "User settings" });

    const desktop = screen.getByLabelText("Desktop · 1440×900") as HTMLInputElement;
    const mobile = screen.getByLabelText("Mobile · 390×844") as HTMLInputElement;
    expect(desktop).toBeChecked();
    expect(desktop).toBeDisabled();
    fireEvent.click(mobile);
    expect(desktop).toBeEnabled();
    fireEvent.click(desktop);
    expect(desktop).not.toBeChecked();
    expect(mobile).toBeChecked();
    expect(mobile).toBeDisabled();

    const selectedDisabledChannel = screen.getByText("Paused alerts · WEBHOOK").closest("label");
    const selectedDisabledCheckbox = within(selectedDisabledChannel!).getByRole("checkbox");
    expect(selectedDisabledCheckbox).toBeChecked();
    expect(selectedDisabledCheckbox).toBeEnabled();
    fireEvent.click(selectedDisabledCheckbox);
    const unavailableChannel = screen.getByText("Unavailable alerts · SLACK").closest("label");
    expect(within(unavailableChannel!).getByRole("checkbox")).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/settings/preferences") && call.init?.method === "PATCH")).toBe(true));
    const savedCall = calls.find((call) => call.url.endsWith("/settings/preferences") && call.init?.method === "PATCH");
    expect(JSON.parse(String(savedCall?.init?.body))).toMatchObject({ defaultViewportKeys: ["mobile-default"], defaultNotificationChannelIds: [] });
  });

  it("requires typed confirmation and current password before account deletion", async () => {
    render(<SettingsPage />);
    await screen.findByRole("heading", { name: "User settings" });
    const button = screen.getByRole("button", { name: "Delete account" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Account deletion password"), { target: { value: "Correct!Horse42" } });
    fireEvent.change(screen.getByLabelText("Account deletion confirmation"), { target: { value: "DELETE MY ACCOUNT" } });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/settings/account") && call.init?.method === "DELETE")).toBe(true));
    const deletion = calls.find((call) => call.url.endsWith("/settings/account"));
    expect(JSON.parse(String(deletion?.init?.body))).toEqual({ currentPassword: "Correct!Horse42", confirmation: "DELETE MY ACCOUNT" });
    expect(mockReplace).toHaveBeenCalledWith("/login?account=deleted");
  });
});

function json(body: unknown) { return { ok: true, status: 200, json: async () => body }; }
