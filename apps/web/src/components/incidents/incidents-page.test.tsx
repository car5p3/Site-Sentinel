import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { IncidentsPage } from "./incidents-page";

const replace = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

describe("IncidentsPage", () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; jest.clearAllMocks(); });

  it("shows real incident summaries and sends website, severity and status filters", async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      return response({ incidents: [incident()], websites: [{ id: "site-1", name: "Example Shop" }], total: 1, page: Number(url.searchParams.get("page") ?? 1), pageSize: 20, pageCount: 1 });
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<IncidentsPage />);
    expect(await screen.findByText("Website availability check failed")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Details/ })).toHaveAttribute("href", "/incidents/incident-1");

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "OPEN" } });
    fireEvent.change(screen.getByLabelText("Severity"), { target: { value: "CRITICAL" } });
    fireEvent.change(screen.getByLabelText("Website"), { target: { value: "site-1" } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("status=OPEN"), expect.objectContaining({ credentials: "include" })));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("severity=CRITICAL"), expect.anything()));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("websiteId=site-1"), expect.anything()));
  });

  it("shows loading, request errors and an empty state", async () => {
    let finish: ((value: Response) => void) | undefined;
    global.fetch = jest.fn(() => new Promise<Response>((resolve) => { finish = resolve; })) as unknown as typeof fetch;
    const view = render(<IncidentsPage />);
    expect(screen.getByText("Loading incidents")).toBeInTheDocument();
    await waitFor(() => expect(finish).toBeDefined());
    finish!(response({ message: "Incident service unavailable" }, 503));
    expect(await screen.findByRole("alert")).toHaveTextContent("Incident service unavailable");
    expect(screen.queryByText("No incidents found")).not.toBeInTheDocument();
    view.unmount();

    global.fetch = jest.fn().mockResolvedValue(response({ incidents: [], websites: [], total: 0, page: 1, pageSize: 20, pageCount: 0 })) as unknown as typeof fetch;
    render(<IncidentsPage />);
    expect(await screen.findByText("No incidents found")).toBeInTheDocument();
  });

  it("retries a failed first request and then shows the returned incidents", async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(response({ message: "Incident service unavailable" }, 503))
      .mockResolvedValueOnce(response({ incidents: [incident()], websites: [], total: 1, page: 1, pageSize: 20, pageCount: 1 }));
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<IncidentsPage />);

    expect(await screen.findByRole("heading", { name: "Incidents could not be loaded" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Website availability check failed")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

function incident() {
  return { id: "incident-1", type: "WEBSITE_DOWN", severity: "CRITICAL", status: "OPEN", title: "Website availability check failed", details: "HTTP check failed", occurrenceCount: 3, detectedAt: "2026-12-23T00:00:00.000Z", lastDetectedAt: "2026-12-23T00:03:00.000Z", durationMs: 180000, website: { id: "site-1", name: "Example Shop", rootUrl: "https://example.com" }, page: { id: "page-1", name: "Home", url: "https://example.com" } };
}

function response(body: unknown, status = 200): Response { return { ok: status >= 200 && status < 300, status, json: async () => body } as Response; }
