import {
  assertUrlWithinAuthorizedScope,
  createPinnedLookup,
  isPublicIpAddress,
  parsePublicHttpUrl,
  validatePublicHttpUrl,
  validateRedirectTarget,
} from "./outbound-url-security";

describe("outbound URL policy core", () => {
  it("accepts public IPv4 and IPv6 and rejects private, reserved and mapped-private ranges", () => {
    expect(isPublicIpAddress("8.8.8.8")).toBe(true);
    expect(isPublicIpAddress("2606:4700:4700::1111")).toBe(true);
    for (const address of ["0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "192.168.1.1", "168.63.129.16", "198.19.0.1", "203.0.113.9", "224.0.0.1", "255.255.255.255", "::", "::1", "fc00::1", "fe80::1", "ff02::1", "2001:db8::1", "::ffff:192.168.0.1", "3001::1", "5f00::1"]) {
      expect(isPublicIpAddress(address)).toBe(false);
    }
  });

  it("rejects unsafe schemes, credentials, local names, ambiguous hosts and non-standard ports", () => {
    for (const value of ["file:///etc/passwd", "ftp://public.example.com", "https://user:pass@public.example.com", "http://localhost", "http://service.local", "http://metadata.google.internal", "http://169.254.169.254/latest/meta-data", "https://public.example.com:8443", "https://singlelabel"]) {
      expect(() => parsePublicHttpUrl(value)).toThrow();
    }
    expect(() => parsePublicHttpUrl(" https://site.example.com")).toThrow();
    expect(() => parsePublicHttpUrl("https://site.example.com/#fragment")).not.toThrow();
  });

  it("validates every DNS answer and rejects empty or mixed public/private results", async () => {
    const safe = await validatePublicHttpUrl("https://site.example.com", async () => [{ address: "8.8.8.8", family: 4 }]);
    expect(safe.addresses).toEqual([{ address: "8.8.8.8", family: 4 }]);
    await expect(validatePublicHttpUrl("https://site.example.com", async () => [{ address: "8.8.8.8", family: 4 }, { address: "10.0.0.2", family: 4 }])).rejects.toThrow("publicly routable");
    await expect(validatePublicHttpUrl("https://site.example.com", async () => [])).rejects.toThrow("publicly routable");
    await expect(validatePublicHttpUrl("https://site.example.com", async () => [{ address: "8.8.8.8", family: 6 }])).rejects.toThrow("publicly routable");
  });

  it("enforces origin and path scope, including repeatedly encoded traversal", async () => {
    expect(() => assertUrlWithinAuthorizedScope("https://site.example.com/app", "https://site.example.com/app/pricing")).not.toThrow();
    for (const path of ["/application", "/app%2f..%2fadmin", "/app/%252e%252e/admin", "/app/%255c..%255cadmin", "/app/%25252e%25252e%25252fadmin", "/app/%2500admin"]) {
      expect(() => assertUrlWithinAuthorizedScope("https://site.example.com/app", `https://site.example.com${path}`)).toThrow();
    }
    expect(() => assertUrlWithinAuthorizedScope("https://site.example.com", "https://other.example.com/page")).toThrow("exact origin");
  });

  it("validates redirect targets and refuses cross-origin or private destinations", async () => {
    const redirect = await validateRedirectTarget("https://site.example.com/app/", "/app/about", "https://site.example.com/app", async () => [{ address: "1.1.1.1", family: 4 }]);
    expect(redirect.url.href).toBe("https://site.example.com/app/about");
    await expect(validateRedirectTarget("https://site.example.com/app", "http://127.0.0.1/metadata", "https://site.example.com/app")).rejects.toThrow();
    await expect(validateRedirectTarget("https://site.example.com/app", "https://attacker.example.net/", "https://site.example.com/app", async () => [{ address: "1.1.1.1", family: 4 }])).rejects.toThrow("exact origin");
  });

  it("pins sockets to previously checked addresses and fails closed for host/family mismatch", async () => {
    const target = await validatePublicHttpUrl("https://site.example.com/path", async () => [{ address: "8.8.8.8", family: 4 }, { address: "2606:4700:4700::1111", family: 6 }]);
    const lookup = createPinnedLookup(target);
    const one = await new Promise<{ address: string; family?: number }>((resolve, reject) => lookup(target.hostname, {}, (error, address, family) => error ? reject(error) : resolve({ address: address as string, family })));
    expect(one).toEqual({ address: "8.8.8.8", family: 4 });
    const all = await new Promise<Array<{ address: string; family: number }>>((resolve, reject) => lookup(target.hostname, { all: true }, (error, addresses) => error ? reject(error) : resolve(addresses as Array<{ address: string; family: number }>)));
    expect(all).toHaveLength(2);
    await expect(new Promise<void>((resolve, reject) => lookup("attacker.example", {}, (error) => error ? resolve() : reject(new Error("unexpected address"))))).resolves.toBeUndefined();
    const ipv6 = await new Promise<{ address: string; family?: number }>((resolve, reject) => lookup(target.hostname, { family: 6 }, (error, address, family) => error ? reject(error) : resolve({ address: address as string, family })));
    expect(ipv6).toEqual({ address: "2606:4700:4700::1111", family: 6 });
  });
});
