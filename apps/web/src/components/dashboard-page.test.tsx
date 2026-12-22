import { render, screen } from "@testing-library/react";
import { DashboardPage } from "./dashboard-page";
jest.mock("next/link", () => ({ __esModule: true, default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
describe("DashboardPage", () => { it("shows the first-run setup without fabricated monitoring results", () => { render(<DashboardPage/>); expect(screen.getByText("Your monitoring starts with a website")).toBeInTheDocument(); expect(screen.getByText(/no monitoring checks have run yet/i)).toBeInTheDocument(); }); });
