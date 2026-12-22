import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

describe("AppShell account menu", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  it("shows user identity, hides admin navigation from users and revokes all sessions on request", async () => {
    const mockFetch = jest.fn().mockResolvedValue({ ok: true, status: 200 } as Response);
    global.fetch = mockFetch;
    render(<AppShell user={{ id: "u1", displayName: "Taylor Example", email: "taylor@example.test", role: "USER", createdAt: new Date().toISOString() }}><p>Private page</p></AppShell>);
    expect(screen.getAllByText("Taylor Example")).toHaveLength(2);
    expect(screen.queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Account menu for Taylor Example" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /sign out all devices/i }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith(expect.stringContaining("/auth/logout-all"), expect.objectContaining({ credentials: "include" })));
    expect(mockReplace).toHaveBeenCalledWith("/login");
  });
});
