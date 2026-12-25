import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NotificationsPage } from "./notifications-page";

const mockReplace = jest.fn();
const mockRouter = { replace: mockReplace };
jest.mock("next/navigation", () => ({ useRouter: () => mockRouter }));

describe("NotificationsPage", () => {
  const originalFetch = global.fetch;
  const channelId = "channel-0001";
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/notifications/deliveries")) return json({ deliveries: [{ id: "delivery-1", status: "FAILED", eventType: "WEBSITE_OFFLINE", attemptCount: 5, errorCode: "SMTP_TEMPORARY_FAILURE", responseCode: null, createdAt: "2026-12-23T12:00:00.000Z", sentAt: null, channel: { id: channelId, name: "Operations", provider: "EMAIL" }, website: { id: "website-1", name: "Store" }, lastAttempt: null }], total: 1, page: 1, pageCount: 1 });
      if (url.endsWith("/notifications")) return json({ workspaces: [{ id: "workspace-1", name: "Primary", role: "OWNER", websites: [{ id: "website-1", name: "Store", rootUrl: "https://store.example.com" }] }], channels: [{ id: channelId, workspaceId: "workspace-1", workspaceName: "Primary", name: "Operations", provider: "EMAIL", enabled: true, eventTypes: ["WEBSITE_OFFLINE"], cooldownSeconds: 300, websites: [{ id: "website-1", name: "Store", rootUrl: "https://store.example.com" }], configSummary: { host: "smtp.example.com", port: 587, fromEmail: "alerts@example.com", toEmail: "ops@example.com", usernameConfigured: true, passwordConfigured: true }, configurationUnavailable: false }] });
      if (init?.method === "PATCH") return json({});
      return json({ deliveryId: "test-delivery-1", status: "PENDING" }, 202);
    }) as unknown as jest.Mock;
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks(); jest.clearAllMocks(); });

  it("shows masked channel settings and only sends a test after the explicit action", async () => {
    render(<NotificationsPage />);
    expect(await screen.findByRole("heading", { name: "Operations" })).toBeInTheDocument();
    expect(screen.queryByText(/private-token|SMTP password value/)).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: /Test send/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`/notifications/channels/${channelId}/test`), expect.objectContaining({ method: "POST" })));
    expect(await screen.findByRole("status")).toHaveTextContent("Test delivery test-delivery-1 queued");
  });

  it("shows a loading state and offers recovery after settings fail to load", async () => {
    fetchMock.mockRejectedValueOnce(new Error("API unavailable"));
    render(<NotificationsPage />);
    expect(screen.getByText("Loading notification settings")).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("could not reach the API");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Operations" })).toBeInTheDocument();
  });

  it("shows failed delivery reason and requests a manual retry", async () => {
    const confirmation = jest.spyOn(window, "confirm").mockReturnValue(true);
    render(<NotificationsPage />);
    expect(await screen.findByText("SMTP_TEMPORARY_FAILURE")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(confirmation).toHaveBeenCalledWith(expect.stringContaining("can send a duplicate"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/notifications/deliveries/delivery-1/retry"), expect.objectContaining({ method: "POST" })));
  });

  it("allows a user to explicitly clear saved SMTP credentials", async () => {
    render(<NotificationsPage />);
    expect(await screen.findByRole("heading", { name: "Operations" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Remove saved SMTP credentials" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([input, init]) => String(input).includes(`/notifications/channels/${channelId}`) && (init as RequestInit | undefined)?.method === "PATCH")).toBe(true));
    const call = fetchMock.mock.calls.find(([input, init]) => String(input).includes(`/notifications/channels/${channelId}`) && (init as RequestInit | undefined)?.method === "PATCH");
    const body = JSON.parse(String((call?.[1] as RequestInit).body)) as { config: Record<string, unknown> };
    expect(body.config).toMatchObject({ username: null, password: null });
  });

  it("does not retry when duplicate-delivery confirmation is cancelled", async () => {
    jest.spyOn(window, "confirm").mockReturnValue(false);
    render(<NotificationsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/notifications/deliveries/delivery-1/retry"), expect.anything());
  });

  it("preserves saved generic webhook headers when editing unrelated channel settings", async () => {
    const patchBodies: Record<string, unknown>[] = [];
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/notifications/deliveries")) return json({ deliveries: [], total: 0, page: 1, pageCount: 1 });
      if (url.endsWith("/notifications")) return json({
        workspaces: [{ id: "workspace-1", name: "Primary", role: "OWNER", websites: [{ id: "website-1", name: "Store", rootUrl: "https://store.example.com" }] }],
        channels: [{ id: "generic-1", workspaceId: "workspace-1", workspaceName: "Primary", name: "Operations Webhook", provider: "WEBHOOK", enabled: true, eventTypes: ["WEBSITE_OFFLINE"], cooldownSeconds: 300, websites: [{ id: "website-1", name: "Store", rootUrl: "https://store.example.com" }], configSummary: { endpointConfigured: true, customHeaderCount: 2 }, configurationUnavailable: false }],
      });
      if (url.includes("/notifications/channels/generic-1") && init?.method === "PATCH") { patchBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>); return json({}); }
      return json({});
    });

    render(<NotificationsPage />);
    expect(await screen.findByRole("heading", { name: "Operations Webhook" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Custom headers as JSON (optional)")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(patchBodies[0]?.config).not.toHaveProperty("headers");
  });
});

function json(value: unknown, status = 200): Response { return { ok: status >= 200 && status < 300, status, json: async () => value } as Response; }

