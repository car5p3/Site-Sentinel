import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AppShell } from "./app-shell";

const mockReplace = jest.fn();
const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: mockReplace, refresh: mockRefresh }),
}));
jest.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a>,
}));

describe("AppShell navigation and preferences", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    document.documentElement.removeAttribute("data-theme");
    document.body.style.overflow = "";
    jest.clearAllMocks();
  });

  it("shows user identity, hides admin navigation from users and revokes all sessions on request", async () => {
    const mockFetch = jest.fn().mockImplementation((url: string) => Promise.resolve({
      ok: true,
      status: 200,
      json: async () => url.includes("/settings/preferences") ? { preferences: { theme: "SYSTEM", sidebarCollapsed: false } } : {},
    } as Response));
    global.fetch = mockFetch;
    render(<AppShell user={{ id: "u1", displayName: "Taylor Example", email: "taylor@example.test", role: "USER", createdAt: new Date().toISOString() }}><p>Private page</p></AppShell>);
    expect(screen.getAllByText("Taylor Example")).toHaveLength(2);
    expect(screen.queryByRole("link", { name: "Administration" })).not.toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Account menu for Taylor Example" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /sign out all devices/i }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith(expect.stringContaining("/auth/logout-all"), expect.objectContaining({ credentials: "include" })));
    expect(mockReplace).toHaveBeenCalledWith("/login");
  });

  it("saves a selected theme and applies the persisted appearance", async () => {
    const mockFetch = jest.fn().mockImplementation((_url: string, init?: RequestInit) => Promise.resolve({
      ok: true,
      status: 200,
      json: async () => init?.method === "PATCH" ? {} : { preferences: { theme: "LIGHT", sidebarCollapsed: false } },
    } as Response));
    global.fetch = mockFetch;
    render(<AppShell user={{ id: "u1", displayName: "Taylor Example", email: "taylor@example.test", role: "USER", createdAt: new Date().toISOString() }}><p>Private page</p></AppShell>);

    fireEvent.click(await screen.findByRole("button", { name: "Appearance: light" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Dark" }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith(expect.stringContaining("/settings/preferences"), expect.objectContaining({ method: "PATCH", body: JSON.stringify({ theme: "DARK" }) })));
    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-theme", "dark"));
  });

  it("opens a keyboard-accessible mobile navigation drawer and closes it after navigation", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ preferences: { theme: "LIGHT", sidebarCollapsed: false } }) } as Response);
    render(<AppShell user={{ id: "u1", displayName: "Taylor Example", email: "taylor@example.test", role: "USER", createdAt: new Date().toISOString() }}><p>Private page</p></AppShell>);

    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
    const drawer = screen.getByRole("dialog", { name: "Main navigation" });
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.click(within(drawer).getByRole("link", { name: "Websites" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Main navigation" })).not.toBeInTheDocument());
    expect(document.body.style.overflow).toBe("");
  });
});
