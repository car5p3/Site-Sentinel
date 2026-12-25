import { isIP } from "node:net";
import { checkServerIdentity, connect as tlsConnect } from "node:tls";
import type { DetailedPeerCertificate, PeerCertificate } from "node:tls";
import { domainToASCII } from "node:url";
import { createPinnedLookup, validatePublicHttpUrl, type ValidatedUrlTarget } from "@sitesentinel/monitoring";

export type CertificateStatus = "VALID" | "EXPIRING_SOON" | "EXPIRED" | "NOT_YET_VALID" | "HOSTNAME_MISMATCH" | "UNTRUSTED" | "CONNECTION_FAILED" | "UNKNOWN";

export interface CertificateInspectionResult {
  hostname: string;
  status: CertificateStatus;
  issuer: string | null;
  subject: string | null;
  serialNumber: string | null;
  notBefore: Date | null;
  notAfter: Date | null;
  fingerprint: string | null;
  subjectAltNames: string[];
  tlsProtocol: string | null;
  verified: boolean;
  verificationError: string | null;
}

export interface CertificateInspectorOptions {
  timeoutMs?: number;
  expiringWithinDays?: number;
  now?: () => Date;
  ca?: string | Buffer;
  validateTarget?: (hostname: string) => Promise<ValidatedUrlTarget>;
}

interface PeerInspection {
  certificate: DetailedPeerCertificate;
  verified: boolean;
  authorizationError: string | null;
  tlsProtocol: string | null;
}

const dayMs = 24 * 60 * 60 * 1000;
const certificateFailureCodes = new Set([
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "CERT_REVOKED",
  "CERT_SIGNATURE_FAILURE",
  "CERT_UNTRUSTED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
]);

/** Inspects only the authorized host's TLS handshake; it never sends an HTTP request. */
export class CertificateInspector {
  private readonly timeoutMs: number;
  private readonly expiringWithinDays: number;
  private readonly now: () => Date;
  private readonly ca?: string | Buffer;
  private readonly validateTarget: (hostname: string) => Promise<ValidatedUrlTarget>;

  constructor(options: CertificateInspectorOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.expiringWithinDays = options.expiringWithinDays ?? 60;
    this.now = options.now ?? (() => new Date());
    this.ca = options.ca;
    this.validateTarget = options.validateTarget ?? ((hostname) => validatePublicHttpUrl(`https://${isIP(hostname) === 6 ? `[${hostname}]` : hostname}/`));
  }

  async inspect(input: string): Promise<CertificateInspectionResult> {
    const hostname = normalizeHostname(input);
    if (!hostname) return failedResult(input, "INVALID_HOSTNAME", "A valid authorized hostname is required.");

    let target: ValidatedUrlTarget;
    try {
      target = await this.validateTarget(hostname);
      if (target.hostname !== hostname || target.url.protocol !== "https:") {
        return failedResult(hostname, "OUTBOUND_DESTINATION_REJECTED", "The validated TLS destination did not match the authorized hostname.");
      }
    } catch (error) {
      return failedResult(hostname, errorCode(error) ?? "OUTBOUND_DESTINATION_REJECTED", errorMessage(error));
    }

    try {
      const peer = await this.connect(target, true);
      if (!peer.certificate?.raw) return failedResult(hostname, "CERTIFICATE_UNAVAILABLE", "The TLS peer did not provide a certificate.", peer.tlsProtocol);
      return resultFromPeer(hostname, peer, this.now(), this.expiringWithinDays);
    } catch (trustedError) {
      const code = errorCode(trustedError);
      const message = errorMessage(trustedError);
      if (!code || !certificateFailureCodes.has(code)) return failedResult(hostname, code ?? "TLS_CONNECTION_FAILED", message);

      // The unverified socket is diagnostic only. It performs a second TLS handshake and sends no application data.
      try {
        const peer = await this.connect(target, false);
        if (!peer.certificate?.raw) return failedResult(hostname, code, message, peer.tlsProtocol);
        return resultFromPeer(hostname, peer, this.now(), this.expiringWithinDays, { code, message });
      } catch {
        return failedResult(hostname, code, message);
      }
    }
  }

  private connect(target: ValidatedUrlTarget, rejectUnauthorized: boolean): Promise<PeerInspection> {
    return new Promise((resolve, reject) => {
      const options = {
        host: target.hostname,
        port: target.port,
        ...(isIP(target.hostname) ? {} : { servername: target.hostname }),
        rejectUnauthorized,
        checkServerIdentity: (_host: string, certificate: PeerCertificate) => checkServerIdentity(target.hostname, certificate),
        ...(this.ca ? { ca: this.ca } : {}),
        lookup: createPinnedLookup(target),
      };
      const socket = tlsConnect(options);
      let settled = false;
      const timer = setTimeout(() => {
        socket.destroy(Object.assign(new Error("The TLS certificate inspection timed out."), { code: "ETIMEDOUT" }));
      }, this.timeoutMs);
      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        callback();
      };
      socket.once("secureConnect", () => {
        const peer = {
          certificate: socket.getPeerCertificate(true) as DetailedPeerCertificate,
          verified: socket.authorized,
          authorizationError: socket.authorizationError ? String(socket.authorizationError) : null,
          tlsProtocol: socket.getProtocol(),
        };
        finish(() => resolve(peer));
      });
      socket.once("error", (error) => finish(() => reject(error)));
    });
  }
}

function resultFromPeer(hostname: string, peer: PeerInspection, now: Date, expiringWithinDays: number, trustedError?: { code: string; message: string }): CertificateInspectionResult {
  const certificate = peer.certificate;
  const notBefore = parseCertificateDate(certificate.valid_from);
  const notAfter = parseCertificateDate(certificate.valid_to);
  const identityError = isIP(hostname) ? undefined : checkServerIdentity(hostname, certificate);
  const daysRemaining = notAfter ? Math.ceil((notAfter.getTime() - now.getTime()) / dayMs) : null;
  let status: CertificateStatus;
  if (identityError) status = "HOSTNAME_MISMATCH";
  else if (notBefore && notBefore.getTime() > now.getTime()) status = "NOT_YET_VALID";
  else if (notAfter && notAfter.getTime() <= now.getTime()) status = "EXPIRED";
  else if (trustedError || !peer.verified) status = "UNTRUSTED";
  else if (daysRemaining === null) status = "UNKNOWN";
  else status = daysRemaining <= expiringWithinDays ? "EXPIRING_SOON" : "VALID";

  return {
    hostname,
    status,
    issuer: formatName(certificate.issuer),
    subject: formatName(certificate.subject),
    serialNumber: certificate.serialNumber || null,
    notBefore,
    notAfter,
    fingerprint: certificate.fingerprint256 || certificate.fingerprint || null,
    subjectAltNames: parseSubjectAltNames(certificate.subjectaltname),
    tlsProtocol: peer.tlsProtocol,
    verified: peer.verified && status !== "EXPIRED" && status !== "NOT_YET_VALID" && status !== "HOSTNAME_MISMATCH" && status !== "UNTRUSTED",
    verificationError: trustedError ? `${trustedError.code}: ${trustedError.message}`.slice(0, 1000) : peer.authorizationError,
  };
}

function normalizeHostname(value: string): string | null {
  if (typeof value !== "string" || !value.trim() || value.trim() !== value || value.length > 253 || value.includes("/") || value.includes("@")) return null;
  const unwrapped = value.startsWith("[") && value.endsWith("]") ? value.slice(1, -1) : value;
  const addressFamily = isIP(unwrapped);
  if (addressFamily) return unwrapped.toLowerCase();
  if (unwrapped.includes(":")) return null;
  const hostname = domainToASCII(unwrapped.replace(/\.$/, "")).toLowerCase();
  if (!hostname || hostname.length > 253 || hostname.split(".").some((label) => !label || label.length > 63)) return null;
  return hostname;
}

function parseCertificateDate(value: string | undefined): Date | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp) : null;
}

function formatName(value: object | undefined): string | null {
  if (!value) return null;
  const parts = Object.entries(value).flatMap(([key, raw]) => (Array.isArray(raw) ? raw : [raw]).filter((item): item is string => typeof item === "string").map((item) => `${key}=${item}`));
  return parts.length ? parts.join(", ").slice(0, 512) : null;
}

function parseSubjectAltNames(value: string | undefined): string[] {
  if (!value) return [];
  return [...new Set(value.split(/,\s*(?=(?:DNS|IP Address|URI|email):)/i).map((item) => item.trim().replace(/^(?:DNS|IP Address|URI|email):/i, "")).filter(Boolean).map((item) => item.slice(0, 253)))].slice(0, 100);
}

function failedResult(hostname: string, code: string, message: string, tlsProtocol: string | null = null): CertificateInspectionResult {
  return { hostname, status: "CONNECTION_FAILED", issuer: null, subject: null, serialNumber: null, notBefore: null, notAfter: null, fingerprint: null, subjectAltNames: [], tlsProtocol, verified: false, verificationError: `${code}: ${message}`.slice(0, 1000) };
}

function errorCode(error: unknown): string | null {
  return error && typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string" ? (error as { code: string }).code : null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 800) : "The TLS connection failed.";
}
