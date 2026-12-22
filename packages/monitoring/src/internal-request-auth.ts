import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export interface InternalRequestSignatureInput {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  body: Uint8Array;
}

function signatureMaterial(input: InternalRequestSignatureInput): string {
  const bodyHash = createHash("sha256").update(input.body).digest("hex");
  return `${input.method.toUpperCase()}\n${input.path}\n${input.timestamp}\n${input.nonce}\n${bodyHash}`;
}

export function signInternalRequest(secret: string, input: InternalRequestSignatureInput): string {
  return createHmac("sha256", secret).update(signatureMaterial(input)).digest("hex");
}

export function verifyInternalRequestSignature(secret: string, input: InternalRequestSignatureInput, candidate: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(candidate)) return false;
  const expected = Buffer.from(signInternalRequest(secret, input), "hex");
  const supplied = Buffer.from(candidate, "hex");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}
