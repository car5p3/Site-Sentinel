import { fireEvent, render, screen } from "@testing-library/react";
import { WebsiteWizard } from "./website-wizard";

jest.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a>,
}));
jest.mock("next/navigation", () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn(), refresh: jest.fn() }) }));

describe("WebsiteWizard", () => {
  it("requires authorization acknowledgement and manually entered pages before the settings step", async () => {
    render(<WebsiteWizard />);
    fireEvent.change(screen.getByLabelText("Website name"), { target: { value: "Authorized storefront" } });
    fireEvent.change(screen.getByLabelText("Website URL"), { target: { value: "https://shop.example.com/app" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(await screen.findByRole("heading", { name: "Choose pages explicitly" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(await screen.findByText("Add at least one page URL you want to monitor.")).toBeInTheDocument();
    expect(screen.getByText(/no links will be discovered or crawled/i)).toBeInTheDocument();
  });
});
