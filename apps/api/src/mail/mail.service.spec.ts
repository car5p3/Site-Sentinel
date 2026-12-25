import { OutboundUrlValidationError, type ValidatedUrlTarget } from "@sitesentinel/monitoring";
import { resolveSmtpDestination } from "./mail.service";

describe("resolveSmtpDestination", () => {
  it("connects to the validated address while retaining the DNS hostname for TLS verification", async () => {
    const validate = jest.fn<Promise<ValidatedUrlTarget>, [string]>().mockResolvedValue({
      url: new URL("https://smtp.example.com/"),
      hostname: "smtp.example.com",
      port: 443,
      addresses: [
        { address: "8.8.8.8", family: 4 },
        { address: "2001:4860:4860::8888", family: 6 },
      ],
    });

    await expect(resolveSmtpDestination("smtp.example.com", 587, true, validate)).resolves.toEqual({
      address: "8.8.8.8",
      servername: "smtp.example.com",
    });
    expect(validate).toHaveBeenCalledWith("https://smtp.example.com/");
  });

  it("permits only the explicit local Mailpit development endpoint", async () => {
    const validate = jest.fn<Promise<ValidatedUrlTarget>, [string]>();

    await expect(resolveSmtpDestination("127.0.0.1", 1025, false, validate)).resolves.toEqual({ address: "127.0.0.1" });
    await expect(resolveSmtpDestination("localhost", 1025, false, validate)).resolves.toEqual({ address: "127.0.0.1" });
    await expect(resolveSmtpDestination("127.0.0.1", 1025, true, validate)).rejects.toThrow("The SMTP port is not allowed.");
    expect(validate).not.toHaveBeenCalled();
  });

  it("rejects invalid host strings and passes public-target validation failures through", async () => {
    const validate = jest.fn<Promise<ValidatedUrlTarget>, [string]>().mockRejectedValue(
      new OutboundUrlValidationError("Private, loopback, link-local and reserved IP addresses are not allowed."),
    );

    await expect(resolveSmtpDestination("smtp.example.com/path", 587, true, validate)).rejects.toThrow("The SMTP destination is invalid.");
    await expect(resolveSmtpDestination("metadata.google.internal", 587, true, validate)).rejects.toThrow("Private, loopback, link-local and reserved IP addresses are not allowed.");
    expect(validate).toHaveBeenCalledTimes(1);
  });
});
