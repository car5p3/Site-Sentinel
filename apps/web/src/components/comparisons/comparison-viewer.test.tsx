import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ComparisonViewer } from "./comparison-viewer";

const requestMock = jest.fn();
jest.mock("@/lib/websites.client", () => ({ websiteRequest: (...args: unknown[]) => requestMock(...args), WebsiteRequestError: class WebsiteRequestError extends Error { constructor(message: string, readonly status: number) { super(message); } } }));
jest.mock("next/link", () => ({ __esModule: true, default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ replace: jest.fn() }) }));
jest.mock("next/image", () => ({
  __esModule: true,
  default: ({ fill, unoptimized, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { fill?: boolean; unoptimized?: boolean }) => {
    void fill;
    void unoptimized;
    // eslint-disable-next-line @next/next/no-img-element
    return <img alt={props.alt ?? ""} {...props} />;
  },
}));

describe("ComparisonViewer", () => {
  beforeEach(() => { requestMock.mockReset(); requestMock.mockResolvedValue(detail()); });

  it("renders both private screenshots, changed regions, and supports slider and zoom controls", async () => {
    render(<ComparisonViewer comparisonId="comparison-id" />);
    expect(await screen.findByRole("heading", { name: /Example\s*\/\s*Home/ })).toBeInTheDocument();
    expect(screen.getByAltText("Before screenshot")).toHaveAttribute("src", "https://private.example/before.png");
    expect(screen.getByAltText("After screenshot")).toHaveAttribute("src", "https://private.example/after.png");
    expect(screen.getByLabelText("Highlighted changed regions")).toHaveAttribute("viewBox", "0 0 1440 900");

    fireEvent.click(screen.getByRole("tab", { name: "Before / after slider" }));
    expect(screen.getByRole("slider", { name: "After image reveal percentage" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("125%")).toBeInTheDocument();
  });

  it("keeps dimension mismatches visible without stretching images and exposes a difference view", async () => {
    requestMock.mockResolvedValueOnce(detail({ beforeWidth: 800, beforeHeight: 600, afterWidth: 1440, afterHeight: 900 }));
    render(<ComparisonViewer comparisonId="comparison-id" />);
    expect(await screen.findByText(/dimensions differ/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Difference" }));
    await waitFor(() => expect(screen.getByAltText("Changed pixels screenshot")).toHaveAttribute("src", "https://private.example/difference.png"));
  });

  it("sends baseline approval, acknowledgement, and another-check actions to their API routes", async () => {
    requestMock.mockImplementation((path: string, method?: string) => {
      if (path === "/baselines/candidate-id/approve" && method === "POST") return Promise.resolve({});
      if (path === "/visual-comparisons/comparison-id/acknowledge" && method === "POST") return Promise.resolve({});
      if (path === "/websites/website-id/pages/page-id/visual-checks" && method === "POST") return Promise.resolve({ jobId: "queued-job-id" });
      return Promise.resolve(detail());
    });
    requestMock.mockResolvedValueOnce(detail(undefined, { id: "candidate-id", version: 2, status: "PENDING" }));
    render(<ComparisonViewer comparisonId="comparison-id" />);
    expect(await screen.findByRole("button", { name: "Accept as new baseline" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Accept as new baseline" }));
    await waitFor(() => expect(requestMock).toHaveBeenCalledWith("/baselines/candidate-id/approve", "POST", { note: "" }));
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge change" }));
    await waitFor(() => expect(requestMock).toHaveBeenCalledWith("/visual-comparisons/comparison-id/acknowledge", "POST", { note: "" }));
    fireEvent.click(screen.getByRole("button", { name: "Run another visual check" }));
    await waitFor(() => expect(requestMock).toHaveBeenCalledWith("/websites/website-id/pages/page-id/visual-checks", "POST", { viewportIds: ["viewport-id"] }));
  });
});

function detail(dimensions = { beforeWidth: 1440, beforeHeight: 900, afterWidth: 1440, afterHeight: 900 }, candidateBaseline: { id: string; version: number; status: string } | null = null) {
  return {
    comparison: {
      id: "comparison-id", result: "CHANGED", reviewStatus: "PENDING", baselineId: "baseline-id", actualScreenshotId: "after-id", changedPixels: "96", totalPixels: "1296000", comparedPixels: "1296000", changePercentage: 0.01, alertThresholdPercent: 0.5, comparisonDurationMs: 48,
      boundingBoxes: [{ x: 100, y: 80, width: 40, height: 30 }], boundingBoxesTruncated: false, detectedAt: "2026-12-23T12:00:00.000Z", errorSummary: null,
      website: { id: "website-id", name: "Example", rootUrl: "https://example.test" }, page: { id: "page-id", name: "Home", url: "https://example.test" }, viewport: { id: "viewport-id", name: "Desktop", width: 1440, height: 900 },
      dimensions: { before: { width: dimensions.beforeWidth, height: dimensions.beforeHeight }, after: { width: dimensions.afterWidth, height: dimensions.afterHeight }, difference: { width: 1440, height: 900 }, overlay: { width: 1440, height: 900 } }, candidateBaseline,
    },
    images: { before: "https://private.example/before.png", after: "https://private.example/after.png", difference: "https://private.example/difference.png", overlay: "https://private.example/overlay.png" },
  };
}
