import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DomainExpirationDashboard } from "./domain-expiration-dashboard";

const replaceRoute = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ replace: replaceRoute }) }));

describe("DomainExpirationDashboard", () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; jest.clearAllMocks(); });

  it("queues a refresh and saves a manually verified expiration date", async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/domain-expiration?page=1&pageSize=20")) return jsonResponse({ domains: [domain()], total: 1, page: 1, pageSize: 20, pageCount: 1 });
      if (url.includes("/certificate-expiration?")) return jsonResponse({ certificates: [], total: 0, page: 1, pageSize: 100, pageCount: 0 });
      if (url.endsWith("/websites/20000000-0000-4000-8000-000000000001/domain-checks") && init?.method === "POST") return jsonResponse({ jobId: "30000000-0000-4000-8000-000000000001" });
      if (url.endsWith("/domain-check-jobs/30000000-0000-4000-8000-000000000001")) return jsonResponse({ jobId: "30000000-0000-4000-8000-000000000001", status: "COMPLETED", errorCode: null, errorSummary: null });
      if (url.endsWith("/websites/20000000-0000-4000-8000-000000000001/domain-expiration") && init?.method === "PUT") return jsonResponse({ status: "verified" });
      return jsonResponse({ domains: [domain()], total: 1, page: 1, pageSize: 20, pageCount: 1 });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<DomainExpirationDashboard />);
    expect(await screen.findByText("example.com")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh domain information" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/domain-check-jobs/30000000-0000-4000-8000-000000000001"), expect.objectContaining({ credentials: "include" })), { timeout: 5000 });
    expect(await screen.findByText("Domain information refreshed.")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Manually verified expiry date"), { target: { value: "2027-06-15" } });
    fireEvent.change(screen.getByLabelText("Verification note"), { target: { value: "Verified with registrar" } });
    fireEvent.click(screen.getByRole("button", { name: "Save verified date" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/websites/20000000-0000-4000-8000-000000000001/domain-expiration"), expect.objectContaining({ method: "PUT", body: expect.stringContaining('"expiresAt":"2027-06-15"'), credentials: "include" })));
    expect(await screen.findByText("Manual expiration date saved with your verification history.")).toBeInTheDocument();
  });

  it("shows the loading state and keeps API failures distinct from an empty domain list", async () => {
    const finishRequests: Array<(response: Response) => void> = [];
    global.fetch = jest.fn(() => new Promise<Response>((resolve) => { finishRequests.push(resolve); })) as unknown as typeof fetch;

    render(<DomainExpirationDashboard />);
    expect(screen.getByText("Loading domain information")).toBeInTheDocument();
    for (const finishRequest of finishRequests) finishRequest(jsonResponse({ message: "API unavailable" }, 503));

    expect(await screen.findAllByRole("alert")).toHaveLength(2);
    expect(screen.getAllByRole("alert")[0]).toHaveTextContent("API unavailable");
    expect(screen.queryByText("No registered domains to show")).not.toBeInTheDocument();
  });

  it("shows TLS certificate details and runs a manual certificate inspection", async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/domain-expiration?page=1&pageSize=20")) return jsonResponse({ domains: [], total: 0, page: 1, pageSize: 20, pageCount: 0 });
      if (url.includes("/certificate-expiration?")) return jsonResponse({ certificates: [certificate()], total: 1, page: 1, pageSize: 100, pageCount: 1 });
      if (url.endsWith("/websites/20000000-0000-4000-8000-000000000002/certificate-checks") && init?.method === "POST") return jsonResponse({ jobId: "30000000-0000-4000-8000-000000000002" });
      if (url.endsWith("/certificate-check-jobs/30000000-0000-4000-8000-000000000002")) return jsonResponse({ jobId: "30000000-0000-4000-8000-000000000002", status: "COMPLETED", errorCode: null, errorSummary: null });
      return jsonResponse({ certificates: [certificate()], total: 1, page: 1, pageSize: 100, pageCount: 1 });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(<DomainExpirationDashboard />);
    expect(await screen.findByRole("heading", { name: "SSL/TLS certificates" })).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/certificate-expiration?"), expect.objectContaining({ credentials: "include" })));
    await waitFor(() => expect(screen.getAllByText("tls.example.com")).toHaveLength(2));
    expect(screen.getByText("CN=Example Certificate Authority")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "View certificate history (1)" }));
    expect(screen.getByRole("columnheader", { name: "Checked" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide certificate history" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh certificate" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/certificate-check-jobs/30000000-0000-4000-8000-000000000002"), expect.objectContaining({ credentials: "include" })), { timeout: 5000 });
    expect(await screen.findByText("Certificate information refreshed.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/websites/20000000-0000-4000-8000-000000000002/certificate-checks"), expect.objectContaining({ method: "POST", credentials: "include" }));
  });

  it("shows an expired certificate as expired when its rounded remaining days are zero", async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => String(input).includes("/certificate-expiration?")
      ? jsonResponse({ certificates: [{ ...certificate(), status: "EXPIRED", daysRemaining: 0 }], total: 1, page: 1, pageSize: 100, pageCount: 1 })
      : jsonResponse({ domains: [], total: 0, page: 1, pageSize: 20, pageCount: 0 })) as unknown as typeof fetch;

    render(<DomainExpirationDashboard />);

    expect(await screen.findByText("Expired", { selector: "dd" })).toBeInTheDocument();
    expect(screen.queryByText("0 days", { selector: "dd" })).not.toBeInTheDocument();
  });
});

function domain() {
  return { website: { id: "20000000-0000-4000-8000-000000000001", name: "Example website", rootUrl: "https://www.example.com/", status: "ACTIVE" }, domain: "example.com", registrar: null, registeredAt: null, expiresAt: null, daysRemaining: null, source: "UNKNOWN", status: "UNKNOWN", lastCheckedAt: null, lastLookupStatus: null, lastErrorCode: null, domainStatuses: [], manualVerification: null, reminderDays: [60, 30, 14, 7, 1], history: [] };
}

function certificate() {
  return { website: { id: "20000000-0000-4000-8000-000000000002", name: "TLS website", rootUrl: "https://tls.example.com/", status: "ACTIVE" }, hostname: "tls.example.com", enabled: true, status: "EXPIRING_SOON", issuer: "CN=Example Certificate Authority", subject: "CN=tls.example.com", serialNumber: "AA22", notBefore: "2026-01-01T00:00:00.000Z", notAfter: "2027-02-01T00:00:00.000Z", daysRemaining: 40, fingerprint: "AA:BB:CC", subjectAltNames: ["tls.example.com"], tlsProtocol: "TLSv1.3", verified: true, verificationError: null, lastCheckedAt: "2026-12-23T00:00:00.000Z", reminderDays: [60, 30, 14, 7, 1], history: [{ id: "40000000-0000-4000-8000-000000000002", hostname: "tls.example.com", status: "VALID", issuer: "CN=Example Certificate Authority", subject: "CN=tls.example.com", serialNumber: "AA22", notBefore: "2026-01-01T00:00:00.000Z", notAfter: "2027-02-01T00:00:00.000Z", daysRemaining: 40, fingerprint: "AA:BB:CC", subjectAltNames: ["tls.example.com"], tlsProtocol: "TLSv1.3", verified: true, verificationError: null, checkedAt: "2026-12-23T00:00:00.000Z" }] };
}

function jsonResponse(body: unknown, status = 200): Response { return { ok: status >= 200 && status < 300, status, json: async () => body } as Response; }
