import { decryptNotificationConfig, encryptNotificationConfig, parseNotificationEncryptionKey } from "./notification-secrets";

describe("notification secret encryption", () => {
  const key = Buffer.from("0123456789abcdef0123456789abcdef");

  it("encrypts and decrypts config using authenticated channel context", () => {
    const config = { webhookUrl: "https://public.example/hook/token", headers: { "x-auth": "private" } };
    const encrypted = encryptNotificationConfig(config, key, "workspace:channel");

    expect(encrypted).not.toContain("public.example");
    expect(encrypted).not.toContain("private");
    expect(decryptNotificationConfig(encrypted, key, "workspace:channel")).toEqual(config);
  });

  it("rejects a changed key, associated channel context, or ciphertext", () => {
    const encrypted = encryptNotificationConfig({ password: "secret" }, key, "workspace:channel");
    expect(() => decryptNotificationConfig(encrypted, key, "workspace:other-channel")).toThrow("could not be decrypted");
    expect(() => decryptNotificationConfig(encrypted, Buffer.alloc(32, 1), "workspace:channel")).toThrow("could not be decrypted");
    expect(() => decryptNotificationConfig(`${encrypted.slice(0, -1)}A`, key, "workspace:channel")).toThrow("could not be decrypted");
  });

  it("accepts exactly 32-byte hex or base64 keys and rejects weak configuration", () => {
    const hex = key.toString("hex");
    expect(parseNotificationEncryptionKey(hex)).toEqual(key);
    expect(parseNotificationEncryptionKey(key.toString("base64"))).toEqual(key);
    expect(() => parseNotificationEncryptionKey(undefined)).toThrow("is not configured");
    expect(() => parseNotificationEncryptionKey("too-short")).toThrow("32-byte");
  });
});
