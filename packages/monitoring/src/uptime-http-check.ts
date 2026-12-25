import { request as httpRequest, type IncomingMessage, type RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import {
  assertUrlWithinAuthorizedScope,
  createPinnedLookup,
  OutboundUrlValidationError,
  validatePublicHttpUrl,
  validateRedirectTarget,
  type ValidatedUrlTarget,
} from "./outbound-url-security";

export type KeywordMatchMode = "ALL" | "ANY";
export type UptimeHttpStatus = "SUCCESS" | "FAILURE" | "ERROR";

export interface UptimeHttpCheckOptions {
  url: string;
  authorizedRootUrl: string | URL;
  timeoutMs: number;
  maxRedirects: number;
  maxResponseBytes: number;
  expectedStatusCodes: number[];
  expectedKeywords: string[];
  keywordCaseSensitive: boolean;
  keywordMatchMode: KeywordMatchMode;
}

export interface UptimeHttpCheckResult {
  status: UptimeHttpStatus;
  httpStatusCode: number | null;
  responseTimeMs: number | null;
  errorCode: string | null;
  failureMessage: string | null;
  keywordMatched: boolean | null;
  keywordErrorCode: string | null;
  redirectCount: number;
  redirectChain: string[];
}

export interface UptimeOutboundPolicy {
  validate(url: string): Promise<ValidatedUrlTarget>;
  validateRedirect(currentUrl: string, location: string, authorizedRootUrl: string | URL): Promise<ValidatedUrlTarget>;
}

const defaultPolicy: UptimeOutboundPolicy = {
  validate: (url) => validatePublicHttpUrl(url),
  validateRedirect: (currentUrl, location, authorizedRootUrl) => validateRedirectTarget(currentUrl, location, authorizedRootUrl),
};

interface ResponseSnapshot {
  statusCode: number;
  location: string | null;
  body: Buffer;
  tooLarge: boolean;
}

class UptimeRequestFailure extends Error {
  constructor(readonly errorCode: string, message: string, readonly httpStatusCode: number | null = null, options?: ErrorOptions) {
    super(message, options);
    this.name = "UptimeRequestFailure";
  }
}

export class UptimeHttpChecker {
  async check(options: UptimeHttpCheckOptions, policy: UptimeOutboundPolicy = defaultPolicy): Promise<UptimeHttpCheckResult> {
    const startedAt = Date.now();
    const expected = new Set(options.expectedStatusCodes);
    const redirectChain: string[] = [];
    let statusCode: number | null = null;
    try {
      let target = await policy.validate(options.url);
      assertUrlWithinAuthorizedScope(options.authorizedRootUrl, target.url);
      redirectChain.push(displaySafeUrl(target.url));
      let redirectCount = 0;

      while (true) {
        const response = await requestResponse(target, options.timeoutMs, options.maxResponseBytes);
        statusCode = response.statusCode;
        const isRedirect = [301, 302, 303, 307, 308].includes(response.statusCode) && response.location !== null;
        if (isRedirect) {
          if (redirectCount >= options.maxRedirects) {
            throw new UptimeRequestFailure("REDIRECT_LIMIT", `The page exceeded the limit of ${options.maxRedirects} redirects.`, statusCode);
          }
          try {
            target = await policy.validateRedirect(target.url.href, response.location!, options.authorizedRootUrl);
          } catch (error) {
            throw new UptimeRequestFailure("REDIRECT_BLOCKED", "A redirect target failed the authorized URL and public-address checks.", statusCode, { cause: error });
          }
          redirectCount += 1;
          redirectChain.push(displaySafeUrl(target.url));
          continue;
        }

        const status = expected.has(response.statusCode) ? "SUCCESS" : "FAILURE";
        const keyword = keywordResult(response.body, response.tooLarge, options);
        return {
          status,
          httpStatusCode: response.statusCode,
          responseTimeMs: elapsedMs(startedAt),
          errorCode: status === "SUCCESS" ? null : `HTTP_STATUS_${response.statusCode}`,
          failureMessage: status === "SUCCESS" ? null : `The server returned HTTP ${response.statusCode}, which is not configured as successful.`,
          keywordMatched: keyword.matched,
          keywordErrorCode: keyword.errorCode,
          redirectCount,
          redirectChain,
        };
      }
    } catch (error) {
      const classified = classifyRequestFailure(error);
      return {
        status: "ERROR",
        httpStatusCode: error instanceof UptimeRequestFailure ? error.httpStatusCode : statusCode,
        responseTimeMs: elapsedMs(startedAt),
        errorCode: classified.code,
        failureMessage: classified.message,
        keywordMatched: null,
        keywordErrorCode: options.expectedKeywords.length ? "HTTP_CHECK_FAILED" : null,
        redirectCount: Math.max(0, redirectChain.length - 1),
        redirectChain,
      };
    }
  }
}

function requestResponse(target: ValidatedUrlTarget, timeoutMs: number, maxResponseBytes: number): Promise<ResponseSnapshot> {
  return new Promise((resolve, reject) => {
    const requestOptions: RequestOptions = {
      method: "GET",
      headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8", "accept-encoding": "identity", "user-agent": "SiteSentinel-Uptime/1.0" },
      lookup: createPinnedLookup(target),
    };
    const request = target.url.protocol === "https:"
      ? httpsRequest(target.url, requestOptions)
      : httpRequest(target.url, requestOptions);
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback();
    };
    const timer = setTimeout(() => {
      const error = Object.assign(new Error("The HTTP check timed out."), { code: "ETIMEDOUT" });
      request.destroy(error);
    }, timeoutMs);

    request.once("error", (error) => finish(() => reject(error)));
    request.once("response", (response: IncomingMessage) => {
      const statusCode = response.statusCode ?? 0;
      const rawLocation = response.headers.location;
      const location = Array.isArray(rawLocation) ? rawLocation[0] ?? null : rawLocation ?? null;
      if ([301, 302, 303, 307, 308].includes(statusCode) && location) {
        response.resume();
        finish(() => resolve({ statusCode, location, body: Buffer.alloc(0), tooLarge: false }));
        return;
      }

      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer | string) => {
        if (settled) return;
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const remaining = Math.max(0, maxResponseBytes - size);
        if (remaining) chunks.push(buffer.subarray(0, remaining));
        size += buffer.byteLength;
        if (size > maxResponseBytes) {
          const body = Buffer.concat(chunks);
          finish(() => {
            resolve({ statusCode, location: null, body, tooLarge: true });
            response.destroy();
          });
        }
      });
      response.once("end", () => finish(() => resolve({ statusCode, location: null, body: Buffer.concat(chunks), tooLarge: false })));
      response.once("aborted", () => finish(() => reject(Object.assign(new Error("The server closed the response before it completed."), { code: "ECONNRESET" }))));
      response.once("error", (error) => finish(() => reject(error)));
    });
    request.end();
  });
}

function keywordResult(body: Buffer, tooLarge: boolean, options: UptimeHttpCheckOptions): { matched: boolean | null; errorCode: string | null } {
  if (!options.expectedKeywords.length) return { matched: null, errorCode: null };
  if (tooLarge) return { matched: null, errorCode: "RESPONSE_TOO_LARGE" };
  const response = body.toString("utf8");
  const source = options.keywordCaseSensitive ? response : response.toLowerCase();
  const found = options.expectedKeywords.map((keyword) => source.includes(options.keywordCaseSensitive ? keyword : keyword.toLowerCase()));
  const matched = options.keywordMatchMode === "ANY" ? found.some(Boolean) : found.every(Boolean);
  return { matched, errorCode: matched ? null : "KEYWORDS_NOT_FOUND" };
}

function classifyRequestFailure(error: unknown): { code: string; message: string } {
  if (error instanceof UptimeRequestFailure) return { code: error.errorCode, message: error.message };
  const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "EAI_FAIL" || code === "EAI_NONAME") return { code: "DNS_ERROR", message: "The hostname could not be resolved." };
  if (code === "ETIMEDOUT" || code === "ESOCKETTIMEDOUT") return { code: "CONNECTION_TIMEOUT", message: "The HTTP connection or response timed out." };
  if (/^(?:ERR_TLS|ERR_SSL|CERT_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_(?:VERIFY|GET_ISSUER))/.test(code)) return { code: "TLS_CERTIFICATE_ERROR", message: "TLS certificate validation failed." };
  if (["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "EPIPE"].includes(code)) return { code: "CONNECTION_FAILURE", message: "A connection to the website could not be completed." };
  if (error instanceof OutboundUrlValidationError) return { code: "URL_VALIDATION_ERROR", message: "The registered URL failed public-address or authorized-scope validation." };
  return { code: "REQUEST_ERROR", message: "The HTTP check failed before a response could be read." };
}

function displaySafeUrl(url: URL): string {
  return `${url.origin}${url.pathname}`;
}

function elapsedMs(startedAt: number): number {
  return Math.max(0, Date.now() - startedAt);
}
