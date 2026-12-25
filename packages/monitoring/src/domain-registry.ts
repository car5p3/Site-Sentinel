import { lookup as systemLookup } from "node:dns/promises";
import { connect } from "node:net";
import { domainToASCII } from "node:url";
import { getDomain } from "tldts";
import { createPinnedLookup, isPublicIpAddress, validatePublicHttpUrl } from "./outbound-url-security";

const IANA_RDAP_BOOTSTRAP_URL = "https://data.iana.org/rdap/dns.json";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 5000;
const MAX_REGISTRY_RESPONSE_BYTES = 1_048_576;

const whoisServers: Readonly<Record<string, string>> = {
  au: "whois.auda.org.au",
  biz: "whois.nic.biz",
  ca: "whois.cira.ca",
  com: "whois.verisign-grs.com",
  de: "whois.denic.de",
  in: "whois.registry.in",
  info: "whois.afilias.net",
  io: "whois.nic.io",
  jp: "whois.jprs.jp",
  net: "whois.verisign-grs.com",
  nl: "whois.domain-registry.nl",
  org: "whois.publicinterestregistry.org",
  pk: "whois.pknic.net.pk",
  uk: "whois.nic.uk",
};

export type DomainRegistrySource = "RDAP" | "WHOIS" | "UNKNOWN";

export interface DomainRegistryResult {
  domain: string;
  source: DomainRegistrySource;
  status: "SUCCESS" | "ERROR";
  registrar: string | null;
  registeredAt: Date | null;
  expiresAt: Date | null;
  domainStatuses: string[];
  errorCode: string | null;
}

export interface RegistryHttpResponse {
  statusCode: number;
  body: string;
}

export interface DomainRegistryTransport {
  get(url: string, timeoutMs: number, maxBytes: number): Promise<RegistryHttpResponse>;
  whois(server: string, domain: string, timeoutMs: number, maxBytes: number): Promise<string>;
}

export interface DomainRegistryLookupOptions {
  timeoutMs?: number;
  cacheTtlMs?: number;
  minHostIntervalMs?: number;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
}

export function registrableDomain(input: string): string | null {
  let host = input;
  try {
    if (input.includes("://")) host = new URL(input).hostname;
  } catch {
    return null;
  }
  const asciiHost = domainToASCII(host.trim().replace(/\.$/, "")).toLowerCase();
  if (!asciiHost) return null;
  const domain = getDomain(asciiHost, { allowPrivateDomains: false });
  return domain?.toLowerCase() ?? null;
}

export function whoisServerForDomain(domain: string): string | null {
  const normalized = registrableDomain(domain);
  const tld = normalized?.split(".").at(-1);
  return tld ? whoisServers[tld] ?? null : null;
}

export class DomainRegistryLookup {
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly minHostIntervalMs: number;
  private readonly now: () => number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly bootstrapCache = new Map<string, { expiresAt: number; baseUrls: string[] }>();
  private readonly resultCache = new Map<string, { expiresAt: number; result: DomainRegistryResult }>();
  private readonly inFlight = new Map<string, Promise<DomainRegistryResult>>();
  private readonly hostTails = new Map<string, Promise<void>>();
  private readonly nextHostRequestAt = new Map<string, number>();

  constructor(private readonly transport: DomainRegistryTransport = new NodeDomainRegistryTransport(), options: DomainRegistryLookupOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
    this.minHostIntervalMs = options.minHostIntervalMs ?? 1000;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  }

  async lookup(input: string): Promise<DomainRegistryResult> {
    const domain = registrableDomain(input);
    if (!domain) return unknownResult(input.toLowerCase(), "INVALID_DOMAIN");
    const cached = this.resultCache.get(domain);
    if (cached && cached.expiresAt > this.now()) return cloneResult(cached.result);
    const running = this.inFlight.get(domain);
    if (running) return cloneResult(await running);

    const lookup = this.lookupUncached(domain).then((result) => {
      this.resultCache.set(domain, { expiresAt: this.now() + this.cacheTtlMs, result });
      return result;
    }).finally(() => this.inFlight.delete(domain));
    this.inFlight.set(domain, lookup);
    return cloneResult(await lookup);
  }

  private async lookupUncached(domain: string): Promise<DomainRegistryResult> {
    const tld = domain.split(".").at(-1)!;
    let rdapPartial: ParsedRegistryRecord | null = null;
    let rdapNotFound = false;

    let rdapBaseUrls: string[] = [];
    try { rdapBaseUrls = await this.rdapBasesFor(tld); } catch { /* Try the fixed WHOIS service when discovery is unavailable. */ }
    for (const baseUrl of rdapBaseUrls) {
      try {
        const endpoint = new URL(`domain/${encodeURIComponent(domain)}`, ensureTrailingSlash(baseUrl)).href;
        const host = new URL(endpoint).hostname;
        const response = await this.rateLimited(host, () => this.transport.get(endpoint, this.timeoutMs, MAX_REGISTRY_RESPONSE_BYTES));
        if (response.statusCode === 404) rdapNotFound = true;
        else if (response.statusCode >= 200 && response.statusCode < 300) {
          const parsed = parseRdapResponse(response.body, domain);
          if (parsed) {
            rdapPartial = parsed;
            if (parsed.expiresAt) return resultFromRecord(domain, "RDAP", parsed);
          }
        }
      } catch {
        continue;
      }
    }

    const whoisServer = whoisServerForDomain(domain);
    let whoisPartial: ParsedRegistryRecord | null = null;
    if (whoisServer) {
      try {
        const response = await this.rateLimited(whoisServer, () => this.transport.whois(whoisServer, domain, this.timeoutMs, MAX_REGISTRY_RESPONSE_BYTES));
        whoisPartial = parseWhoisResponse(response);
        if (whoisPartial?.expiresAt) return resultFromRecord(domain, "WHOIS", whoisPartial);
      } catch {
        whoisPartial = null;
      }
    }

    if (rdapPartial) return resultFromRecord(domain, "RDAP", rdapPartial, "EXPIRATION_UNAVAILABLE");
    if (whoisPartial) return resultFromRecord(domain, "WHOIS", whoisPartial, "EXPIRATION_UNAVAILABLE");
    return unknownResult(domain, rdapNotFound ? "DOMAIN_NOT_FOUND" : whoisServer ? "REGISTRY_DATA_UNAVAILABLE" : "NO_REGISTRY_SERVICE");
  }

  private async rdapBasesFor(tld: string): Promise<string[]> {
    const cached = this.bootstrapCache.get(tld);
    if (cached && cached.expiresAt > this.now()) return [...cached.baseUrls];
    const response = await this.rateLimited(new URL(IANA_RDAP_BOOTSTRAP_URL).hostname, () => this.transport.get(IANA_RDAP_BOOTSTRAP_URL, this.timeoutMs, MAX_REGISTRY_RESPONSE_BYTES));
    if (response.statusCode < 200 || response.statusCode >= 300) throw new Error("The IANA RDAP bootstrap registry returned an unsuccessful response.");
    const bootstrap = parseBootstrap(response.body);
    const baseUrls = bootstrap.find((service) => service.suffixes.includes(tld))?.baseUrls ?? [];
    this.bootstrapCache.set(tld, { expiresAt: this.now() + this.cacheTtlMs, baseUrls });
    return [...baseUrls];
  }

  private async rateLimited<T>(host: string, request: () => Promise<T>): Promise<T> {
    const previous = this.hostTails.get(host) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    const tail = previous.then(() => current);
    this.hostTails.set(host, tail);
    await previous;
    try {
      const wait = Math.max(0, (this.nextHostRequestAt.get(host) ?? 0) - this.now());
      if (wait > 0) await this.sleep(wait);
      this.nextHostRequestAt.set(host, this.now() + this.minHostIntervalMs);
      return await request();
    } finally {
      release();
      if (this.hostTails.get(host) === tail) this.hostTails.delete(host);
    }
  }
}

interface BootstrapService { suffixes: string[]; baseUrls: string[]; }
interface ParsedRegistryRecord { registrar: string | null; registeredAt: Date | null; expiresAt: Date | null; domainStatuses: string[]; }

function parseBootstrap(body: string): BootstrapService[] {
  const value: unknown = JSON.parse(body);
  if (!isRecord(value) || !Array.isArray(value.services)) throw new Error("The IANA RDAP bootstrap response is invalid.");
  const services: BootstrapService[] = [];
  for (const service of value.services) {
    if (!Array.isArray(service) || !Array.isArray(service[0]) || !Array.isArray(service[1])) continue;
    const suffixes = service[0].filter((item): item is string => typeof item === "string").map(normalizeSuffix);
    const baseUrls = service[1].filter((item): item is string => typeof item === "string").filter(isSafeRegistryUrl);
    if (suffixes.length && baseUrls.length) services.push({ suffixes, baseUrls });
  }
  return services;
}

function isSafeRegistryUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function normalizeSuffix(value: string): string {
  return domainToASCII(value.replace(/^\./, "")).toLowerCase();
}

function parseRdapResponse(body: string, expectedDomain: string): ParsedRegistryRecord | null {
  let value: unknown;
  try { value = JSON.parse(body); } catch { return null; }
  if (!isRecord(value) || typeof value.objectClassName !== "string" || value.objectClassName.toLowerCase() !== "domain") return null;
  if (typeof value.ldhName !== "string" || domainToASCII(value.ldhName).toLowerCase() !== expectedDomain) return null;
  const events = Array.isArray(value.events) ? value.events.filter(isRecord) : [];
  const eventDate = (actions: string[]) => {
    const event = events.find((item) => typeof item.eventAction === "string" && actions.includes(item.eventAction.toLowerCase().replace(/[_-]+/g, " ")));
    return typeof event?.eventDate === "string" ? parseRegistryDate(event.eventDate, false) : null;
  };
  return {
    registrar: extractRdapRegistrar(value.entities),
    registeredAt: eventDate(["registration", "registered", "registration date", "registration create"]),
    expiresAt: eventDate(["expiration", "expiry", "expire", "registration expiration", "expiration date"]),
    domainStatuses: Array.isArray(value.status) ? [...new Set(value.status.filter((item): item is string => typeof item === "string").map((item) => item.slice(0, 120)))] : [],
  };
}

function extractRdapRegistrar(entities: unknown): string | null {
  if (!Array.isArray(entities)) return null;
  for (const entity of entities) {
    if (!isRecord(entity)) continue;
    const roles = Array.isArray(entity.roles) ? entity.roles : [];
    if (roles.some((role) => typeof role === "string" && role.toLowerCase() === "registrar")) {
      const vcard = entity.vcardArray;
      if (Array.isArray(vcard) && Array.isArray(vcard[1])) {
        for (const property of vcard[1]) {
          if (Array.isArray(property) && ["fn", "org"].includes(String(property[0]).toLowerCase()) && typeof property[3] === "string") return property[3].slice(0, 255);
        }
      }
    }
    const nested = extractRdapRegistrar(entity.entities);
    if (nested) return nested;
  }
  return null;
}

export function parseWhoisResponse(body: string): ParsedRegistryRecord {
  const lines = body.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const findField = (patterns: RegExp[]) => {
    for (const line of lines) {
      const separator = line.indexOf(":");
      if (separator < 1) continue;
      const label = line.slice(0, separator).trim();
      if (patterns.some((pattern) => pattern.test(label))) return line.slice(separator + 1).trim();
    }
    return null;
  };
  const expiresAt = parseRegistryDate(findField([/^(?:registry\s+)?(?:expiry|expiration)(?:\s+date)?$/i, /^(?:registrar )?registration expiration date$/i, /^expire(?:s|y)?(?:\s+date)?$/i, /^(?:paid[- ]till|valid until|renewal date|record expires on)$/i]), true);
  const registeredAt = parseRegistryDate(findField([/^(?:registry\s+)?(?:creation|registration|registered)(?:\s+date|\s+on)?$/i, /^created(?:\s+on|\s+date)?$/i]), false);
  const registrarValue = findField([/^(?:sponsoring )?registrar(?: name)?$/i]);
  const statusValues = lines.flatMap((line) => {
    const match = /^(?:domain )?status\s*:\s*(.+)$/i.exec(line);
    return match?.[1] ? [match[1].slice(0, 120)] : [];
  });
  return {
    registrar: registrarValue && !/^(?:not disclosed|redacted|n\/a|none)$/i.test(registrarValue) ? registrarValue.slice(0, 255) : null,
    registeredAt,
    expiresAt,
    domainStatuses: [...new Set(statusValues)],
  };
}

function parseRegistryDate(value: string | null, expiration: boolean): Date | null {
  if (!value || /^(?:not available|not disclosed|redacted|n\/a|none|unknown|-)$/i.test(value)) return null;
  const normalized = value.trim().replace(/\s+UTC$/i, "Z").replace(/\s+GMT$/i, "Z");
  if (/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(normalized) || /^\d{4}(?:[-/.]\d{1,2})?$/.test(normalized)) return null;
  const months: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const textualDate = /^(\d{1,2})[- /]([A-Za-z]{3})[- /](\d{4})$/.exec(normalized);
  const yearFirstDate = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(normalized);
  let timestamp: number;
  if (textualDate) {
    const month = months[textualDate[2]!.toLowerCase()];
    const year = Number(textualDate[3]);
    const day = Number(textualDate[1]);
    if (!month || !isValidCalendarDate(year, month, day)) return null;
    timestamp = Date.UTC(year, month - 1, day, expiration ? 23 : 0, expiration ? 59 : 0, expiration ? 59 : 0, expiration ? 999 : 0);
  } else if (yearFirstDate) {
    const year = Number(yearFirstDate[1]);
    const month = Number(yearFirstDate[2]);
    const day = Number(yearFirstDate[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    if (yearFirstDate[4] === undefined) {
      timestamp = Date.UTC(year, month - 1, day, expiration ? 23 : 0, expiration ? 59 : 0, expiration ? 59 : 0, expiration ? 999 : 0);
    } else {
      const hour = Number(yearFirstDate[4]);
      const minute = Number(yearFirstDate[5]);
      const second = Number(yearFirstDate[6] ?? 0);
      const millisecond = Number((yearFirstDate[7] ?? "").padEnd(3, "0"));
      if (hour > 23 || minute > 59 || second > 59) return null;
      const zone = yearFirstDate[8] ?? "Z";
      const isoZone = zone === "Z" || zone.includes(":") ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`;
      timestamp = Date.parse(`${yearFirstDate[1]}-${yearFirstDate[2]!.padStart(2, "0")}-${yearFirstDate[3]!.padStart(2, "0")}T${yearFirstDate[4]}:${yearFirstDate[5]}:${String(second).padStart(2, "0")}.${String(millisecond).padStart(3, "0")}${isoZone}`);
    }
  } else {
    return null;
  }
  if (!Number.isFinite(timestamp)) return null;
  const date = new Date(timestamp);
  if (date.getUTCFullYear() < 1980 || date.getUTCFullYear() > 2200) return null;
  return date;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  const value = new Date(Date.UTC(year, month - 1, day));
  return value.getUTCFullYear() === year && value.getUTCMonth() === month - 1 && value.getUTCDate() === day;
}

function resultFromRecord(domain: string, source: "RDAP" | "WHOIS", record: ParsedRegistryRecord, errorCode: string | null = null): DomainRegistryResult {
  return { domain, source, status: "SUCCESS", registrar: record.registrar, registeredAt: record.registeredAt, expiresAt: record.expiresAt, domainStatuses: record.domainStatuses, errorCode };
}

function unknownResult(domain: string, errorCode: string): DomainRegistryResult {
  return { domain, source: "UNKNOWN", status: "ERROR", registrar: null, registeredAt: null, expiresAt: null, domainStatuses: [], errorCode };
}

function cloneResult(result: DomainRegistryResult): DomainRegistryResult {
  return { ...result, registeredAt: result.registeredAt ? new Date(result.registeredAt) : null, expiresAt: result.expiresAt ? new Date(result.expiresAt) : null, domainStatuses: [...result.domainStatuses] };
}

function ensureTrailingSlash(value: string): string { return value.endsWith("/") ? value : `${value}/`; }
function isRecord(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value); }

export function domainReminderMilestone(expiresAt: Date, reminderDays: readonly number[], now = new Date()): "EXPIRED" | `DAYS_${number}` | null {
  const dayMs = 24 * 60 * 60 * 1000;
  if (expiresAt.getTime() <= now.getTime()) return "EXPIRED";
  const daysRemaining = Math.ceil((expiresAt.getTime() - now.getTime()) / dayMs);
  const milestones = [...new Set(reminderDays.filter((days) => Number.isInteger(days) && days > 0))].sort((a, b) => b - a);
  for (let index = 0; index < milestones.length; index += 1) {
    const milestone = milestones[index]!;
    const nextMilestone = milestones[index + 1] ?? -1;
    if (daysRemaining <= milestone && daysRemaining > nextMilestone) return `DAYS_${milestone}`;
  }
  return null;
}

class NodeDomainRegistryTransport implements DomainRegistryTransport {
  async get(url: string, timeoutMs: number, maxBytes: number): Promise<RegistryHttpResponse> {
    const target = await validatePublicHttpUrl(url);
    return new Promise((resolve, reject) => {
      let settled = false;
      let size = 0;
      const chunks: Buffer[] = [];
      const finish = (callback: () => void) => { if (settled) return; settled = true; clearTimeout(timer); callback(); };
      const requestFn = target.url.protocol === "https:" ? require("node:https").request as typeof import("node:https").request : require("node:http").request as typeof import("node:http").request;
      const request = requestFn(target.url, { method: "GET", headers: { accept: "application/rdap+json, application/json", "user-agent": "SiteSentinel-DomainMonitor/1.0" }, lookup: createPinnedLookup(target) }, (response) => {
        response.on("data", (chunk: Buffer | string) => {
          if (settled) return;
          const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          size += bytes.byteLength;
          if (size > maxBytes) { finish(() => { response.destroy(); reject(new Error("The registry response exceeded its size limit.")); }); return; }
          chunks.push(bytes);
        });
        response.once("error", (error) => finish(() => reject(error)));
        response.once("end", () => finish(() => resolve({ statusCode: response.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") })));
      });
      const timer = setTimeout(() => request.destroy(Object.assign(new Error("The registry request timed out."), { code: "ETIMEDOUT" })), timeoutMs);
      request.once("error", (error) => finish(() => reject(error)));
      request.end();
    });
  }

  async whois(server: string, domain: string, timeoutMs: number, maxBytes: number): Promise<string> {
    let dnsTimer: ReturnType<typeof setTimeout> | undefined;
    const addresses = await Promise.race([
      systemLookup(server, { all: true, verbatim: true }),
      new Promise<never>((_resolve, reject) => { dnsTimer = setTimeout(() => reject(new Error("The WHOIS server lookup timed out.")), timeoutMs); }),
    ]).finally(() => { if (dnsTimer) clearTimeout(dnsTimer); });
    if (!addresses.length || addresses.some(({ address }) => !isPublicIpAddress(address))) throw new Error("The WHOIS server did not resolve to public addresses.");
    const target = addresses[0]!;
    return new Promise((resolve, reject) => {
      let settled = false;
      let size = 0;
      const chunks: Buffer[] = [];
      const socket = connect({ host: target.address, port: 43, family: target.family });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (callback: () => void) => { if (settled) return; settled = true; if (timer) clearTimeout(timer); socket.destroy(); callback(); };
      timer = setTimeout(() => finish(() => reject(Object.assign(new Error("The WHOIS request timed out."), { code: "ETIMEDOUT" }))), timeoutMs);
      socket.once("error", (error) => finish(() => reject(error)));
      socket.on("data", (chunk: Buffer) => {
        if (settled) return;
        size += chunk.byteLength;
        if (size > maxBytes) { finish(() => reject(new Error("The WHOIS response exceeded its size limit."))); return; }
        chunks.push(chunk);
      });
      socket.once("end", () => finish(() => resolve(Buffer.concat(chunks).toString("utf8"))));
      socket.once("connect", () => socket.write(`${domain}\r\n`));
    });
  }
}
