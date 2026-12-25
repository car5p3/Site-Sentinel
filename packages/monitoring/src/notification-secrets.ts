import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const keyBytes = 32;
const algorithm = "aes-256-gcm";

export function parseNotificationEncryptionKey(value: string | undefined): Buffer {
  const raw = value?.trim();
  if (!raw) throw new Error("NOTIFICATION_ENCRYPTION_KEY is not configured.");
  let key: Buffer;
  if (/^[a-f\d]{64}$/i.test(raw)) key = Buffer.from(raw, "hex");
  else if (/^[A-Za-z\d+/]+={0,2}$/.test(raw)) key = Buffer.from(raw, "base64");
  else throw new Error("NOTIFICATION_ENCRYPTION_KEY must be a 32-byte hex or base64 value.");
  if (key.length !== keyBytes || (raw.length !== 64 && key.toString("base64").replace(/=+$/, "") !== raw.replace(/=+$/, ""))) {
    throw new Error("NOTIFICATION_ENCRYPTION_KEY must encode exactly 32 bytes.");
  }
  return key;
}

export function encryptNotificationConfig(value: Record<string, unknown>, key: Uint8Array, context: string): string {
  assertKey(key);
  const nonce = randomBytes(12);
  const cipher = createCipheriv(algorithm, key, nonce);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", nonce.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
}

export function decryptNotificationConfig(ciphertext: string, key: Uint8Array, context: string): Record<string, unknown> {
  assertKey(key);
  try {
    const [version, nonceValue, tagValue, encryptedValue, ...extra] = ciphertext.split(".");
    if (version !== "v1" || !nonceValue || !tagValue || !encryptedValue || extra.length) throw new Error();
    const nonce = Buffer.from(nonceValue, "base64url");
    const tag = Buffer.from(tagValue, "base64url");
    const encrypted = Buffer.from(encryptedValue, "base64url");
    if (nonce.byteLength !== 12 || tag.byteLength !== 16) throw new Error();
    const decipher = createDecipheriv(algorithm, key, nonce);
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(tag);
    const parsed: unknown = JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error("The stored notification configuration could not be decrypted.");
  }
}

function assertKey(key: Uint8Array): void {
  if (key.byteLength !== keyBytes) throw new Error("Notification encryption requires a 32-byte key.");
}
