import { createPinnedLookup, isPublicIpAddress, validatePublicHttpUrl, type ValidatedUrlTarget } from "@sitesentinel/monitoring";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import nodemailer from "nodemailer";
import type { NotificationEventType, NotificationMessageData } from "@sitesentinel/shared-types";

export interface NotificationProvider {
  readonly provider: "EMAIL" | "SLACK" | "DISCORD" | "WEBHOOK";
  send(config: Record<string, unknown>, message: NotificationMessageData): Promise<{ responseCode: number | null }>;
}

export class ProviderDeliveryError extends Error {
  constructor(readonly errorClass: "TEMPORARY" | "PERMANENT", readonly errorCode: string, readonly responseCode: number | null = null) {
    super(errorCode);
    this.name = "ProviderDeliveryError";
  }
  get retryable(): boolean { return this.errorClass === "TEMPORARY"; }
}

type ValidatedTarget = (url: string) => Promise<ValidatedUrlTarget>;
type HttpSender = (target: ValidatedUrlTarget, headers: Record<string, string>, body: string, timeoutMs: number) => Promise<number>;

const safeStatus = (status: number): boolean => status >= 200 && status < 300;
const temporaryStatus = (status: number): boolean => status === 408 || status === 425 || status === 429 || status >= 500;

export class EmailNotificationProvider implements NotificationProvider {
  readonly provider = "EMAIL" as const;
  constructor(
    private readonly createTransport: typeof nodemailer.createTransport = nodemailer.createTransport,
    private readonly resolveHost: (host: string) => Promise<readonly { address: string; family: 4 | 6 }[]> = resolvePublicSmtpHost,
    private readonly allowPrivateSmtpForTests = false,
    private readonly allowLocalMailpit = false,
  ) {}

  async send(config: Record<string, unknown>, message: NotificationMessageData): Promise<{ responseCode: number | null }> {
    const host = text(config.host); const port = Number(config.port); const from = text(config.fromEmail); const to = text(config.toEmail);
    const hostname = host.toLowerCase().replace(/\.$/, "");
    const localMailpit = this.allowLocalMailpit && port === 1025 && ["127.0.0.1", "localhost"].includes(hostname);
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !this.allowPrivateSmtpForTests && !localMailpit && ![25, 465, 587].includes(port) || !from || !to) throw permanent("INVALID_EMAIL_CONFIGURATION");
    if ((Boolean(config.username) !== Boolean(config.password)) || config.username && typeof config.username !== "string" || config.password && typeof config.password !== "string") throw permanent("INVALID_EMAIL_CREDENTIALS");
    try {
      const addresses = localMailpit ? [{ address: "127.0.0.1", family: 4 as const }] : await this.resolveHost(host);
      if (!addresses.length || !localMailpit && !this.allowPrivateSmtpForTests && addresses.some(({ address }) => !isPublicIpAddress(address))) throw permanent("SMTP_HOST_REJECTED");
      const transporter = this.createTransport({
        host: addresses[0]!.address,
        port,
        secure: config.secure === true,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
        ...(config.username ? { auth: { user: config.username as string, pass: config.password as string } } : {}),
        tls: { rejectUnauthorized: true, ...(isIP(hostname) ? {} : { servername: hostname }) },
      });
      try {
        await transporter.sendMail({ from, to, subject: `[SiteSentinel] ${message.title}`, text: renderNotificationText(message), html: renderNotificationHtml(message) });
        return { responseCode: null };
      } finally { transporter.close(); }
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
      const responseCode = error && typeof error === "object" && "responseCode" in error ? Number((error as { responseCode: unknown }).responseCode) : null;
      if (responseCode && (responseCode >= 500 && responseCode < 600 || responseCode === 421 || responseCode === 450 || responseCode === 451 || responseCode === 452)) throw temporary("SMTP_TEMPORARY_FAILURE", responseCode);
      if (responseCode && responseCode >= 400 && responseCode < 500) throw permanent("SMTP_REJECTED", responseCode);
      if (["EAUTH", "EENVELOPE", "EINVALIDLOGIN"].includes(code)) throw permanent(code === "EAUTH" || code === "EINVALIDLOGIN" ? "SMTP_AUTHENTICATION_FAILED" : "SMTP_RECIPIENT_REJECTED");
      if (["ETIMEDOUT", "ECONNECTION", "ECONNRESET", "ESOCKET", "EDNS", "EAI_AGAIN", "ECONNREFUSED", "EHOSTUNREACH"].includes(code)) throw temporary("SMTP_CONNECTION_FAILED");
      throw permanent("SMTP_CONFIGURATION_INVALID");
    }
  }
}

abstract class WebhookProvider implements NotificationProvider {
  abstract readonly provider: "SLACK" | "DISCORD" | "WEBHOOK";
  constructor(private readonly validate: ValidatedTarget = (url) => validatePublicHttpUrl(url), private readonly sendHttp: HttpSender = sendPinnedRequest) {}

  async send(config: Record<string, unknown>, message: NotificationMessageData): Promise<{ responseCode: number | null }> {
    const rawUrl = text(config.webhookUrl);
    if (!rawUrl || rawUrl.length > 4096) throw permanent("WEBHOOK_CONFIGURATION_INVALID");
    let target: ValidatedUrlTarget;
    try {
      target = await this.validate(rawUrl);
      validateProviderUrl(this.provider, target.url);
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
      if (code === "EAI_AGAIN" || error instanceof Error && /timed out/i.test(error.message)) throw temporary("WEBHOOK_DNS_TIMEOUT");
      throw permanent("WEBHOOK_DESTINATION_REJECTED");
    }
    const body = JSON.stringify(webhookPayload(this.provider, message));
    const headers = { "content-type": "application/json", "user-agent": "SiteSentinel-Notifications/1.0", ...customHeaders(this.provider, config.headers) };
    let responseCode: number;
    try { responseCode = await this.sendHttp(target, headers, body, 10_000); }
    catch (error) {
      if (error instanceof ProviderDeliveryError) throw error;
      throw temporary("WEBHOOK_CONNECTION_FAILED");
    }
    if (safeStatus(responseCode)) return { responseCode };
    if (temporaryStatus(responseCode)) throw temporary(`WEBHOOK_HTTP_${responseCode}`, responseCode);
    throw permanent(`WEBHOOK_HTTP_${responseCode}`, responseCode);
  }
}

export class SlackNotificationProvider extends WebhookProvider { readonly provider = "SLACK" as const; }
export class DiscordNotificationProvider extends WebhookProvider { readonly provider = "DISCORD" as const; }
export class GenericWebhookNotificationProvider extends WebhookProvider { readonly provider = "WEBHOOK" as const; }

export class NotificationProviderRegistry {
  private readonly providers = new Map<string, NotificationProvider>();
  constructor(providers?: NotificationProvider[], allowLocalMailpit = false) {
    const configured = providers ?? [new EmailNotificationProvider(undefined, undefined, false, allowLocalMailpit), new SlackNotificationProvider(), new DiscordNotificationProvider(), new GenericWebhookNotificationProvider()];
    for (const provider of configured) this.providers.set(provider.provider, provider);
  }
  get(provider: string): NotificationProvider {
    const result = this.providers.get(provider);
    if (!result) throw permanent("PROVIDER_UNSUPPORTED");
    return result;
  }
}

export function renderNotificationText(message: NotificationMessageData): string {
  const values = Object.entries(message.values ?? {}).filter(([, value]) => value !== null && value !== "").map(([key, value]) => `${humanize(key)}: ${String(value)}`);
  return [message.title, "", message.summary, "", `Website: ${message.websiteName}`, message.affectedUrl ? `URL: ${message.affectedUrl}` : "", `Incident: ${message.incidentType ?? eventLabel(message.eventType)}`, `Severity: ${message.severity}`, `Detected: ${message.detectedAt}`, ...values, "", `Dashboard: ${message.dashboardUrl}`].filter(Boolean).join("\n");
}

export function renderNotificationHtml(message: NotificationMessageData): string {
  const values = Object.entries(message.values ?? {}).filter(([, value]) => value !== null && value !== "").map(([key, value]) => `<tr><th style="text-align:left;padding:6px 12px 6px 0;color:#475569">${escapeHtml(humanize(key))}</th><td style="padding:6px 0">${escapeHtml(String(value))}</td></tr>`).join("");
  const url = message.affectedUrl ? `<p><strong>Affected URL:</strong> <a href="${escapeHtml(message.affectedUrl)}">${escapeHtml(message.affectedUrl)}</a></p>` : "";
  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,sans-serif;color:#0f172a"><main style="max-width:640px;margin:24px auto;padding:28px;background:#fff;border:1px solid #e2e8f0;border-radius:12px"><p style="color:#2563eb;font-weight:700;margin:0 0 10px">SITESENTINEL MONITORING</p><h1 style="font-size:22px;margin:0 0 12px">${escapeHtml(message.title)}</h1><p style="line-height:1.6;color:#334155">${escapeHtml(message.summary)}</p><section style="padding:16px;background:#f8fafc;border-radius:8px"><p><strong>Website:</strong> ${escapeHtml(message.websiteName)}</p>${url}<p><strong>Incident:</strong> ${escapeHtml(message.incidentType ?? eventLabel(message.eventType))}</p><p><strong>Severity:</strong> ${escapeHtml(message.severity)}</p><p><strong>Detected:</strong> ${escapeHtml(message.detectedAt)}</p><table>${values}</table></section><p style="margin-top:24px"><a href="${escapeHtml(message.dashboardUrl)}" style="display:inline-block;padding:11px 16px;border-radius:7px;background:#2563eb;color:#fff;text-decoration:none">Open SiteSentinel dashboard</a></p><p style="font-size:12px;color:#64748b">This message was generated by SiteSentinel monitoring.</p></main></body></html>`;
}

function webhookPayload(provider: string, message: NotificationMessageData): Record<string, unknown> {
  if (provider === "SLACK") return { text: webhookText(message, 39_000), mrkdwn: false, link_names: false };
  if (provider === "DISCORD") return { content: webhookText(message, 1900), allowed_mentions: { parse: [] } };
  return { event: message.eventType, title: message.title, summary: message.summary, website: { id: message.websiteId, name: message.websiteName }, affectedUrl: message.affectedUrl, incidentType: message.incidentType, severity: message.severity, detectedAt: message.detectedAt, values: message.values, dashboardUrl: message.dashboardUrl };
}

function webhookText(message: NotificationMessageData, maxLength: number): string {
  const values = Object.entries(message.values ?? {})
    .filter(([, value]) => value !== null && value !== "")
    .slice(0, 20)
    .map(([key, value]) => `${humanize(key)}: ${String(value).slice(0, 300)}`);
  const lines = [
    message.title,
    message.summary,
    `Website: ${message.websiteName}`,
    message.affectedUrl ? `URL: ${message.affectedUrl}` : "",
    `Incident: ${message.incidentType ?? eventLabel(message.eventType)}`,
    `Severity: ${message.severity}`,
    `Detected: ${message.detectedAt}`,
    ...values,
  ].filter(Boolean);
  const dashboard = `Dashboard: ${message.dashboardUrl}`;
  const contentLimit = Math.max(0, maxLength - dashboard.length - 1);
  const content = lines.join("\n").replace(/@(channel|here|everyone|[A-Z0-9._+-]+)\b/gi, "@ $1").slice(0, contentLimit);
  return `${content}\n${dashboard}`;
}

function validateProviderUrl(provider: string, url: URL): void {
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if ((provider === "SLACK" && (url.protocol !== "https:" || host !== "hooks.slack.com" || !url.pathname.startsWith("/services/"))) || (provider === "DISCORD" && (url.protocol !== "https:" || !["discord.com", "discordapp.com"].includes(host) || !/^\/api\/webhooks\/[^/]+\/[^/]+/.test(url.pathname)))) throw new Error("Invalid provider URL");
}

function customHeaders(provider: string, value: unknown): Record<string, string> {
  if (provider !== "WEBHOOK") return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (/^[!#$%&'*+.^_`|~\da-z-]{1,64}$/i.test(key) && !["host", "content-length", "connection", "transfer-encoding"].includes(key.toLowerCase()) && typeof raw === "string" && raw.length <= 2048 && !/[\r\n]/.test(raw)) out[key] = raw;
  }
  return out;
}

function sendPinnedRequest(target: ValidatedUrlTarget, headers: Record<string, string>, body: string, timeoutMs: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const secure = target.url.protocol === "https:";
    const sender = secure ? httpsRequest : httpRequest;
    const request = sender(target.url, { method: "POST", headers: { ...headers, "content-length": Buffer.byteLength(body) }, lookup: createPinnedLookup(target), ...(secure ? { servername: target.hostname, rejectUnauthorized: true } : {}) }, (response) => {
      let received = 0;
      response.on("data", (chunk: Buffer) => { received += chunk.length; if (received > 16_384) response.destroy(); });
      response.on("end", () => resolve(response.statusCode ?? 0));
      response.on("error", () => reject(temporary("WEBHOOK_RESPONSE_TOO_LARGE")));
    });
    request.setTimeout(timeoutMs, () => request.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })));
    request.once("error", () => reject(temporary("WEBHOOK_CONNECTION_FAILED")));
    request.end(body);
  });
}

function permanent(code: string, responseCode: number | null = null): ProviderDeliveryError { return new ProviderDeliveryError("PERMANENT", code, responseCode); }
function temporary(code: string, responseCode: number | null = null): ProviderDeliveryError { return new ProviderDeliveryError("TEMPORARY", code, responseCode); }
function text(value: unknown): string { return typeof value === "string" ? value.trim() : ""; }
function escapeHtml(value: string): string { return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!); }
function humanize(value: string): string { return value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/^./, (char) => char.toUpperCase()); }
function eventLabel(value: NotificationEventType): string { return value.replaceAll("_", " "); }

export async function resolvePublicSmtpHost(host: string): Promise<readonly { address: string; family: 4 | 6 }[]> {
  const normalized = host.toLowerCase().replace(/\.$/, "");
  if (!normalized || normalized.length > 253 || /[\s/@]/.test(normalized) || normalized === "localhost" || normalized.endsWith(".local") || normalized.endsWith(".internal")) throw permanent("SMTP_HOST_REJECTED");
  const family = isIP(normalized);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let addresses: readonly { address: string; family: 4 | 6 }[];
  try {
    addresses = family ? [{ address: normalized, family: family as 4 | 6 }] : await Promise.race([
      lookup(normalized, { all: true, verbatim: true }).then((rows) => rows.map((row) => ({ address: row.address, family: row.family as 4 | 6 }))),
      new Promise<never>((_resolve, reject) => { timeout = setTimeout(() => reject(Object.assign(new Error("SMTP DNS timed out"), { code: "ETIMEDOUT" })), 5_000); timeout.unref?.(); }),
    ]);
  } finally { if (timeout) clearTimeout(timeout); }
  if (!addresses.length || addresses.some(({ address }) => !isPublicIpAddress(address))) throw permanent("SMTP_HOST_REJECTED");
  return addresses;
}
