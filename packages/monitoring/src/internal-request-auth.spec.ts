import { signInternalRequest, verifyInternalRequestSignature } from "./internal-request-auth";

describe("signed internal worker request authentication", () => {
  const secret = "phase20-internal-request-unit-secret-0123456789";
  const input = { method: "POST", path: "/api/v1/internal/worker/retention/storage", timestamp: "1798156800000", nonce: "phase20-once", body: Buffer.from("{\"safe\":true}") };

  it("signs and verifies the method, path, timestamp, nonce and exact body", () => {
    const signature = signInternalRequest(secret, input);
    expect(signature).toMatch(/^[a-f0-9]{64}$/);
    expect(verifyInternalRequestSignature(secret, input, signature)).toBe(true);
    expect(verifyInternalRequestSignature(secret, { ...input, body: Buffer.from("different") }, signature)).toBe(false);
    expect(verifyInternalRequestSignature(secret, { ...input, method: "GET" }, signature)).toBe(false);
    expect(verifyInternalRequestSignature("another-secret-that-is-long-enough", input, signature)).toBe(false);
  });

  it.each(["", "invalid", "a", "g".repeat(64), "A".repeat(63)])("rejects malformed signature %s", (signature) => {
    expect(verifyInternalRequestSignature(secret, input, signature)).toBe(false);
  });
});
