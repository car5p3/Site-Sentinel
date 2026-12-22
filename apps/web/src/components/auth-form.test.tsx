import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AuthForm } from "./auth-form";
import { AuthRequestError, authRequest } from "@/lib/auth.client";

const mockReplace = jest.fn();
const mockRefresh = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace, refresh: mockRefresh }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("@/lib/auth.client", () => ({
  AuthRequestError: class AuthRequestError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  },
  authRequest: jest.fn(),
}));

describe("AuthForm", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("submits registration details to the real API client and redirects after success", async () => {
    jest.mocked(authRequest).mockResolvedValue({ user: { id: "u1" } });
    render(<AuthForm mode="register" />);
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Taylor Example" } });
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "taylor@example.test" } });
    fireEvent.change(screen.getByLabelText("Password", { selector: "input" }), { target: { value: "Correct!Horse42" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "Correct!Horse42" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => expect(authRequest).toHaveBeenCalledWith("/auth/register", {
      displayName: "Taylor Example",
      email: "taylor@example.test",
      password: "Correct!Horse42",
      confirmPassword: "Correct!Horse42",
      termsAccepted: true,
    }));
    expect(mockReplace).toHaveBeenCalledWith("/");
  });

  it("shows backend credential errors without losing the login form", async () => {
    jest.mocked(authRequest).mockRejectedValue(new AuthRequestError("Email or password is incorrect.", 401));
    render(<AuthForm mode="login" />);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "taylor@example.test" } });
    fireEvent.change(screen.getByLabelText("Password", { selector: "input" }), { target: { value: "Wrong!Password42" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Email or password is incorrect.");
    expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
  });
});
