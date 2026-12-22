import { randomUUID } from "node:crypto";
import { UnauthorizedException, type ExecutionContext } from "@nestjs/common";
import { signInternalRequest } from "@sitesentinel/monitoring";
import { WorkerInternalGuard } from "./worker-internal.guard";

const secret = "worker-internal-unit-secret-with-more-than-32-chars";

function contextFor(input: { timestamp: string; nonce: string; signature: string; body: Buffer; path?: string }): ExecutionContext {
  const request = {
    method: "POST",
    path: input.path ?? "/api/v1/internal/worker/visual-captures/job/screenshots/viewport",
    body: input.body,
    headers: {
      "x-sitesentinel-timestamp": input.timestamp,
      "x-sitesentinel-nonce": input.nonce,
      "x-sitesentinel-signature": input.signature,
      "x-sitesentinel-capture-metadata": "eyJjYXB0dXJlZCI6dHJ1ZX0",
    },
  };
  return { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
}

describe("WorkerInternalGuard", () => {
  function signedRequest(body: Buffer, nonce = randomUUID()) {
    const timestamp = String(Date.now());
    const metadata = "eyJjYXB0dXJlZCI6dHJ1ZX0";
    const signedBody = Buffer.concat([Buffer.from(metadata, "utf8"), Buffer.from("\n"), body]);
    return { timestamp, nonce, body, signature: signInternalRequest(secret, { method: "POST", path: "/api/v1/internal/worker/visual-captures/job/screenshots/viewport", timestamp, nonce, body: signedBody }) };
  }

  it("accepts a valid short-lived signed worker upload", () => {
    const guard = new WorkerInternalGuard({ getOrThrow: () => secret } as never);
    expect(guard.canActivate(contextFor(signedRequest(Buffer.from("png-bytes"))))).toBe(true);
  });

  it("rejects modified bodies and a replayed nonce", () => {
    const guard = new WorkerInternalGuard({ getOrThrow: () => secret } as never);
    const signed = signedRequest(Buffer.from("png-bytes"));
    expect(() => guard.canActivate(contextFor({ ...signed, body: Buffer.from("modified") }))).toThrow(UnauthorizedException);
    const request = contextFor(signedRequest(Buffer.from("png-bytes")));
    expect(guard.canActivate(request)).toBe(true);
    expect(() => guard.canActivate(request)).toThrow(UnauthorizedException);
  });
});
