import {
  assertUrlWithinAuthorizedScope,
  createPinnedLookup,
  isPublicIpAddress,
  parsePublicHttpUrl,
  validatePublicHttpUrl,
  validateRedirectTarget,
} from "@sitesentinel/monitoring";

describe("outbound URL security", () => {
  it("accepts public IPv4 and globally routable IPv6 while rejecting non-public ranges", () => {
    expect(isPublicIpAddress("8.8.8.8")).toBe(true);
    expect(isPublicIpAddress("2606:4700:4700::1111")).toBe(true);
    for (const address of [
      "0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1",
      "192.168.1.1", "168.63.129.16", "198.19.0.1", "203.0.113.9", "224.0.0.1", "255.255.255.255",
      "::", "::1", "fc00::1", "fe80::1", "ff02::1", "2001:db8::1", "::ffff:192.168.0.1", "3001::1", "5f00::1",
    ]) expect(isPublicIpAddress(address)).toBe(false);
  });

  it("rejects non-HTTP schemes, credentials, metadata/local hosts and non-standard ports", () => {
    for (const value of [
      "file:///etc/passwd", "ftp://public.example.com", "https://user:pass@public.example.com",
      "http://localhost", "http://service.local", "http://metadata.google.internal",
      "http://169.254.169.254/latest/meta-data", "https://public.example.com:8443",
    ]) expect(() => parsePublicHttpUrl(value)).toThrow();
  });

  it("validates every DNS answer and accepts a hostname only when all answers are public", async () => {
    const safe = await validatePublicHttpUrl("https://site.example.com", async () => [{ address: "8.8.8.8", family: 4 }]);
    expect(safe.hostname).toBe("site.example.com");
    expect(safe.addresses).toEqual([{ address: "8.8.8.8", family: 4 }]);
    await expect(validatePublicHttpUrl("https://site.example.com", async () => [
      { address: "8.8.8.8", family: 4 }, { address: "10.0.0.2", family: 4 },
    ])).rejects.toThrow("publicly routable");
    await expect(validatePublicHttpUrl("https://site.example.com", async () => [])).rejects.toThrow("publicly routable");
  });

  it("enforces exact origin and path scope and checks each redirect target before use", async () => {
    expect(() => assertUrlWithinAuthorizedScope("https://site.example.com/app", "https://site.example.com/app/pricing")).not.toThrow();
    expect(() => assertUrlWithinAuthorizedScope("https://site.example.com/app", "https://site.example.com/application")).toThrow("outside");
    expect(() => assertUrlWithinAuthorizedScope("https://site.example.com/app", "https://site.example.com/app%2f..%2fadmin")).toThrow("Encoded path");
    for (const path of [
      "/app/%252e%252e/admin",
      "/app/%255c..%255cadmin",
      "/app/%252f..%252fadmin",
      "/app/%25252e%25252e%25252fadmin",
      "/app/%25%32%65%25%32%65%25%32%66admin",
      "/app/%2500admin",
    ]) {
      expect(() => assertUrlWithinAuthorizedScope("https://site.example.com/app", `https://site.example.com${path}`)).toThrow("Encoded path");
    }
    expect(() => assertUrlWithinAuthorizedScope("https://site.example.com", "https://other.example.com/page")).toThrow("exact origin");
    const redirect = await validateRedirectTarget(
      "https://site.example.com/app/",
      "/app/about",
      "https://site.example.com/app",
      async () => [{ address: "1.1.1.1", family: 4 }],
    );
    expect(redirect.url.href).toBe("https://site.example.com/app/about");
    await expect(validateRedirectTarget(
      "https://site.example.com/app/",
      "http://127.0.0.1/metadata",
      "https://site.example.com/app",
      async () => [],
    )).rejects.toThrow();
  });

  it("pins future Node HTTP connections to the address set that passed validation", async () => {
    const target = await validatePublicHttpUrl("https://site.example.com/path", async () => [
      { address: "8.8.8.8", family: 4 }, { address: "2606:4700:4700::1111", family: 6 },
    ]);
    const lookup = createPinnedLookup(target);
    const one = await new Promise<{ address: string; family?: number }>((resolve, reject) => {
      lookup(target.hostname, {}, (error, address, family) => error ? reject(error) : resolve({ address: address as string, family }));
    });
    expect(one).toEqual({ address: "8.8.8.8", family: 4 });
    const all = await new Promise<Array<{ address: string; family: number }>>((resolve, reject) => {
      lookup(target.hostname, { all: true }, (error, addresses) => error ? reject(error) : resolve(addresses as Array<{ address: string; family: number }>));
    });
    expect(all.map(({ address }) => address)).toEqual(["8.8.8.8", "2606:4700:4700::1111"]);
  });
});
