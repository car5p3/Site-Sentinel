import { lookup as systemLookup } from "node:dns/promises";
import type { LookupFunction } from "node:net";
import { isIP } from "node:net";

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export interface ValidatedUrlTarget {
  url: URL;
  hostname: string;
  port: number;
  addresses: readonly ResolvedAddress[];
}

export type AddressResolver = (hostname: string) => Promise<readonly ResolvedAddress[]>;

const forbiddenHostnames = new Set([
  "metadata",
  "metadata.google.internal",
  "metadata.google",
  "metadata.tencentyun.com",
  "metadata.azure.internal",
  "instance-data",
  "instance-data.ec2.internal",
  "host.docker.internal",
  "gateway.docker.internal",
]);
const forbiddenDomainSuffixes = [".localhost", ".local", ".internal", ".home.arpa", ".invalid", ".test", ".example"];
const allowedPorts = new Set([80, 443]);

export class OutboundUrlValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OutboundUrlValidationError";
  }
}

function parseIpv4(address: string): bigint | null {
  if (isIP(address) !== 4) return null;
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return parts.reduce((result, part) => (result << 8n) | BigInt(part), 0n);
}

function parseIpv6(address: string): bigint | null {
  let value = address.toLowerCase();
  if (value.startsWith("[") && value.endsWith("]")) value = value.slice(1, -1);
  if (value.includes("%") || isIP(value) !== 6) return null;

  const ipv4Tail = value.match(/(?:^|:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (ipv4Tail) {
    const tail = parseIpv4(ipv4Tail[1]!);
    if (tail === null) return null;
    const tailHex = `${((tail >> 16n) & 0xffffn).toString(16)}:${(tail & 0xffffn).toString(16)}`;
    value = value.slice(0, -ipv4Tail[1]!.length) + tailHex;
  }

  const halves = value.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0]!.split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1]!.split(":") : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  const groups = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.reduce((result, group) => (result << 16n) | BigInt(`0x${group}`), 0n);
}

function inIpv4Range(address: bigint, network: string, prefix: number): boolean {
  const base = parseIpv4(network);
  if (base === null) return false;
  const shift = BigInt(32 - prefix);
  return (address >> shift) === (base >> shift);
}

function inIpv6Range(address: bigint, network: string, prefix: number): boolean {
  const base = parseIpv6(network);
  if (base === null) return false;
  const shift = BigInt(128 - prefix);
  return (address >> shift) === (base >> shift);
}

export function isPublicIpAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const value = parseIpv4(address);
    if (value === null) return false;
    const denied = [
      ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
      ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
      ["192.31.196.0", 24], ["192.52.193.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
      ["192.175.48.0", 24], ["168.63.129.16", 32], // Azure platform service / WireServer address
      ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
      ["224.0.0.0", 4], ["240.0.0.0", 4],
    ] as const;
    return !denied.some(([network, prefix]) => inIpv4Range(value, network, prefix));
  }

  if (family !== 6) return false;
  const value = parseIpv6(address);
  if (value === null) return false;
  const mappedPrefix = (value >> 32n) === 0xffffn;
  if (mappedPrefix) {
    const ipv4 = value & 0xffffffffn;
    const dotted = [24n, 16n, 8n, 0n].map((offset) => Number((ipv4 >> offset) & 255n)).join(".");
    return isPublicIpAddress(dotted);
  }

  // Only accept globally routable unicast space, then exclude special-purpose
  // protocol and documentation prefixes which are inside 2000::/3.
  if (!inIpv6Range(value, "2000::", 3)) return false;
  const denied = [
    ["2001::", 23], // IETF protocol assignments, including Teredo and benchmarking
    ["2001:db8::", 32], // documentation
    ["2002::", 16], // 6to4
    ["3fff::", 20], // documentation
    ["2d00::", 8], ["2e00::", 7], ["3000::", 4], // unallocated/reserved global-unicast space
    ["5f00::", 16], // SRv6 segment identifiers, not public web destinations
  ] as const;
  return !denied.some(([network, prefix]) => inIpv6Range(value, network, prefix));
}

function canonicalHostname(url: URL): string {
  const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!hostname || hostname.length > 253) throw new OutboundUrlValidationError("A valid public hostname is required.");
  const isLiteralAddress = isIP(hostname) !== 0;
  if (forbiddenHostnames.has(hostname) || forbiddenDomainSuffixes.some((suffix) => hostname.endsWith(suffix)) || (!isLiteralAddress && !hostname.includes("."))) {
    throw new OutboundUrlValidationError("Local, reserved and cloud metadata hostnames are not allowed.");
  }
  return hostname;
}

export function parsePublicHttpUrl(input: string): URL {
  if (typeof input !== "string" || input.length < 1 || input.length > 2048 || input.trim() !== input) {
    throw new OutboundUrlValidationError("Enter a valid HTTP or HTTPS URL.");
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new OutboundUrlValidationError("Enter a valid HTTP or HTTPS URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new OutboundUrlValidationError("Only HTTP and HTTPS URLs are allowed.");
  if (url.username || url.password) throw new OutboundUrlValidationError("URLs cannot contain embedded credentials.");
  const hostname = canonicalHostname(url);
  const family = isIP(hostname);
  if (family && !isPublicIpAddress(hostname)) throw new OutboundUrlValidationError("Private, loopback, link-local and reserved IP addresses are not allowed.");
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  if (!allowedPorts.has(port)) throw new OutboundUrlValidationError("Only the standard HTTP and HTTPS ports are allowed.");
  url.hash = "";
  return url;
}

async function systemAddressResolver(hostname: string): Promise<readonly ResolvedAddress[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const addresses = await Promise.race([
      systemLookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new OutboundUrlValidationError("Hostname resolution timed out.")), 5000);
      }),
    ]);
    return addresses.map(({ address, family }) => ({ address, family: family as 4 | 6 }));
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function validatePublicHttpUrl(input: string, resolver: AddressResolver = systemAddressResolver): Promise<ValidatedUrlTarget> {
  const url = parsePublicHttpUrl(input);
  const hostname = canonicalHostname(url);
  const literalFamily = isIP(hostname);
  const addresses = literalFamily
    ? [{ address: hostname, family: literalFamily as 4 | 6 }]
    : await resolver(hostname);
  if (addresses.length === 0 || addresses.some(({ address, family }) => family !== isIP(address) || !isPublicIpAddress(address))) {
    throw new OutboundUrlValidationError("The hostname must resolve only to publicly routable IP addresses.");
  }
  return Object.freeze({
    url,
    hostname,
    port: Number(url.port || (url.protocol === "https:" ? 443 : 80)),
    addresses: Object.freeze(addresses.map((address) => Object.freeze({ ...address }))),
  });
}

function normalizedPath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed || "/";
}

function containsEncodedPathEscape(pathname: string): boolean {
  const unsafeEscape = /%(?:2f|5c|2e|0[0-9a-f]|1[0-9a-f]|7f)/i;
  const encodedByte = /%([0-9a-f]{2})/ig;
  let current = pathname;
  for (let depth = 0; depth < 16; depth += 1) {
    if (unsafeEscape.test(current)) return true;
    const decoded = current.replace(encodedByte, (_match, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
    if (decoded === current) return false;
    current = decoded;
  }
  // Excessively nested percent encoding is ambiguous across HTTP servers.
  return true;
}

export function assertUrlWithinAuthorizedScope(rootUrl: string | URL, candidateUrl: string | URL): void {
  const root = typeof rootUrl === "string" ? parsePublicHttpUrl(rootUrl) : rootUrl;
  const candidate = typeof candidateUrl === "string" ? parsePublicHttpUrl(candidateUrl) : candidateUrl;
  if (candidate.origin !== root.origin) throw new OutboundUrlValidationError("Pages must use the authorized website's exact origin.");
  if ([root.pathname, candidate.pathname].some((path) => containsEncodedPathEscape(path) || path.includes("\\") || path.includes("\0"))) {
    throw new OutboundUrlValidationError("Encoded path separators, traversal markers and control characters are not allowed in monitored URLs.");
  }
  const rootPath = normalizedPath(root.pathname);
  const pagePath = normalizedPath(candidate.pathname);
  if (pagePath !== rootPath && !pagePath.startsWith(rootPath === "/" ? "/" : `${rootPath}/`)) {
    throw new OutboundUrlValidationError("The page URL is outside the authorized website path scope.");
  }
}

export async function validateRedirectTarget(
  currentUrl: string | URL,
  location: string,
  authorizedRootUrl: string | URL,
  resolver: AddressResolver = systemAddressResolver,
): Promise<ValidatedUrlTarget> {
  let redirectUrl: URL;
  try {
    redirectUrl = new URL(location, currentUrl);
  } catch {
    throw new OutboundUrlValidationError("The redirect location is invalid.");
  }
  const target = await validatePublicHttpUrl(redirectUrl.href, resolver);
  assertUrlWithinAuthorizedScope(authorizedRootUrl, target.url);
  return target;
}

/**
 * Use as the `lookup` option on a Node HTTP(S) request to pin the socket to
 * addresses that were resolved and checked immediately before the request.
 * Keep the original hostname as the request host/SNI so TLS verification still
 * checks the authorized certificate name. Redirects require a fresh validation.
 */
export function createPinnedLookup(target: ValidatedUrlTarget): LookupFunction {
  return (hostname, options, callback) => {
    const requestedHost = hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (requestedHost !== target.hostname) {
      const error = Object.assign(new Error("The socket hostname differs from the validated target."), { code: "EHOSTUNREACH" });
      callback(error, "", 0);
      return;
    }
    const allowed = target.addresses.filter(({ family }) => !options.family || options.family === family);
    if (!allowed.length) {
      const error = Object.assign(new Error("No validated address is available for the requested IP family."), { code: "EHOSTUNREACH" });
      callback(error, "", 0);
      return;
    }
    if (options.all) {
      callback(null, allowed.map(({ address, family }) => ({ address, family })));
      return;
    }
    const selected = allowed[0]!;
    callback(null, selected.address, selected.family);
  };
}
