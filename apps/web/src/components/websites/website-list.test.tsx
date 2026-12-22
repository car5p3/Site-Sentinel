import { render, screen } from "@testing-library/react";
import { WebsiteList } from "./website-list";

jest.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a>,
}));
jest.mock("next/navigation", () => ({ useRouter: () => ({ replace: jest.fn(), refresh: jest.fn() }) }));

describe("WebsiteList", () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; jest.clearAllMocks(); });

  it("shows the registered website empty state without inventing checks", async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ websites: [], total: 0, page: 1, pageSize: 10, pageCount: 0 }),
    } as Response);
    global.fetch = fetchMock;
    render(<WebsiteList />);
    expect(await screen.findByRole("heading", { name: "No websites registered yet" })).toBeInTheDocument();
    expect(screen.getByText(/choose its pages and settings/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/websites?"), expect.objectContaining({ credentials: "include" }));
    expect(screen.queryByText(/uptime is 100%|visual changes detected/i)).not.toBeInTheDocument();
  });
});
