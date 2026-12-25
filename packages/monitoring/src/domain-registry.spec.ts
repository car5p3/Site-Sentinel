import { DomainRegistryLookup, domainReminderMilestone, parseWhoisResponse, registrableDomain, whoisServerForDomain } from "./domain-registry";

const bootstrap = JSON.stringify({ services: [
  [["com"], ["https://rdap.test/com/"]],
  [["pk"], ["https://rdap.test/pk/"]],
] });

function rdap(domain: string, events: unknown[] = []) {
  return JSON.stringify({ objectClassName: "domain", ldhName: domain, events, status: ["active https://icann.org/epp#ok"], entities: [{ roles: ["registrar"], vcardArray: ["vcard", [["fn", {}, "text", "Registry Registrar"]]] }] });
}

describe("domain registry lookup", () => {
  it("extracts registrable domains across subdomains, multi-level suffixes and IDNs", () => {
    expect(registrableDomain("https://shop.eu.example.com/path")).toBe("example.com");
    expect(registrableDomain("www.example.com.pk")).toBe("example.com.pk");
    expect(registrableDomain("https://shop.bücher.de")).toBe("xn--bcher-kva.de");
  });

  it("parses validated RDAP expiry, registration, registrar and domain status", async () => {
    const get = jest.fn().mockResolvedValueOnce({ statusCode: 200, body: bootstrap }).mockResolvedValueOnce({ statusCode: 200, body: rdap("example.com", [
      { eventAction: "registration", eventDate: "2020-01-02T03:04:05Z" },
      { eventAction: "expiration", eventDate: "2030-06-07T00:00:00Z" },
    ]) });
    const lookup = new DomainRegistryLookup({ get, whois: jest.fn() }, { minHostIntervalMs: 0 });
    await expect(lookup.lookup("www.example.com")).resolves.toMatchObject({ source: "RDAP", status: "SUCCESS", domain: "example.com", registrar: "Registry Registrar", registeredAt: new Date("2020-01-02T03:04:05Z"), expiresAt: new Date("2030-06-07T00:00:00Z"), domainStatuses: ["active https://icann.org/epp#ok"] });
  });

  it("tries all IANA bootstrap RDAP bases before falling back", async () => {
    const multiBaseBootstrap = JSON.stringify({ services: [[ ["com"], ["https://first-rdap.test/", "https://second-rdap.test/"] ]] });
    const get = jest.fn()
      .mockResolvedValueOnce({ statusCode: 200, body: multiBaseBootstrap })
      .mockResolvedValueOnce({ statusCode: 503, body: "" })
      .mockResolvedValueOnce({ statusCode: 200, body: rdap("example.com", [{ eventAction: "expiration", eventDate: "2030-06-07T00:00:00Z" }]) });
    const lookup = new DomainRegistryLookup({ get, whois: jest.fn() }, { minHostIntervalMs: 0 });

    await expect(lookup.lookup("example.com")).resolves.toMatchObject({ source: "RDAP", expiresAt: new Date("2030-06-07T00:00:00.000Z") });
    expect(get).toHaveBeenCalledTimes(3);
    expect(String(get.mock.calls[2]?.[0])).toContain("second-rdap.test");
  });

  it("uses the fixed WHOIS destination when RDAP has no reliable expiry", async () => {
    const get = jest.fn().mockResolvedValueOnce({ statusCode: 200, body: bootstrap }).mockResolvedValueOnce({ statusCode: 200, body: rdap("example.com") });
    const whois = jest.fn().mockResolvedValue("Registrar: Example Registrar\nCreation Date: 2020-01-02\nRegistry Expiry Date: 2031-02-03\nDomain Status: active");
    const lookup = new DomainRegistryLookup({ get, whois }, { minHostIntervalMs: 0 });
    await expect(lookup.lookup("example.com")).resolves.toMatchObject({ source: "WHOIS", status: "SUCCESS", registrar: "Example Registrar", registeredAt: new Date("2020-01-02T00:00:00.000Z"), expiresAt: new Date("2031-02-03T23:59:59.999Z") });
    expect(whois).toHaveBeenCalledWith("whois.verisign-grs.com", "example.com", expect.any(Number), expect.any(Number));
  });

  it("uses PKNIC for .pk domains without accepting a user-controlled WHOIS host", async () => {
    const get = jest.fn().mockResolvedValueOnce({ statusCode: 200, body: bootstrap }).mockResolvedValueOnce({ statusCode: 503, body: "" });
    const whois = jest.fn().mockResolvedValue("Expiry Date: 2030-12-31");
    const lookup = new DomainRegistryLookup({ get, whois }, { minHostIntervalMs: 0 });
    await expect(lookup.lookup("shop.customer.example.com.pk")).resolves.toMatchObject({ domain: "example.com.pk", source: "WHOIS", expiresAt: new Date("2030-12-31T23:59:59.999Z") });
    expect(whois).toHaveBeenCalledWith("whois.pknic.net.pk", "example.com.pk", expect.any(Number), expect.any(Number));
    expect(whoisServerForDomain("example.com")).toBe("whois.verisign-grs.com");
  });

  it("returns UNKNOWN without inventing a date for an unsupported registry", async () => {
    const lookup = new DomainRegistryLookup({ get: jest.fn().mockResolvedValue({ statusCode: 200, body: JSON.stringify({ services: [] }) }), whois: jest.fn() }, { minHostIntervalMs: 0 });
    await expect(lookup.lookup("sample.invalid")).resolves.toMatchObject({ source: "UNKNOWN", status: "ERROR", expiresAt: null, errorCode: "NO_REGISTRY_SERVICE" });
  });

  it("caches result and coalesces concurrent lookups for the same registrable domain", async () => {
    const get = jest.fn().mockImplementation(async (url: string) => url.includes("dns.json") ? { statusCode: 200, body: bootstrap } : { statusCode: 200, body: rdap("example.com", [{ eventAction: "expiration", eventDate: "2032-01-01T00:00:00Z" }]) });
    const lookup = new DomainRegistryLookup({ get, whois: jest.fn() }, { minHostIntervalMs: 0 });
    const [first, second] = await Promise.all([lookup.lookup("one.example.com"), lookup.lookup("two.example.com")]);
    expect(first.expiresAt?.toISOString()).toBe(second.expiresAt?.toISOString());
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("uses the nearest configured reminder threshold and detects expiration by timestamp", () => {
    const now = new Date("2026-01-01T12:00:00.000Z");
    expect(domainReminderMilestone(new Date("2026-01-02T11:00:00.000Z"), [60, 30, 14, 7, 1], now)).toBe("DAYS_1");
    expect(domainReminderMilestone(new Date("2026-01-01T11:59:59.000Z"), [60, 30, 14, 7, 1], now)).toBe("EXPIRED");
  });

  it("does not guess ambiguous or partial WHOIS dates", () => {
    expect(parseWhoisResponse("Registry Expiry Date: 03/04/2027").expiresAt).toBeNull();
    expect(parseWhoisResponse("Registry Expiry Date: 2027-04").expiresAt).toBeNull();
    expect(parseWhoisResponse("Registry Expiry Date: 2027-02-31").expiresAt).toBeNull();
    expect(parseWhoisResponse("Registry Expiry Date: 04-Apr-2027").expiresAt?.toISOString()).toBe("2027-04-04T23:59:59.999Z");
  });
});
