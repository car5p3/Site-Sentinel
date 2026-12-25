import { readFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { join } from "node:path";
import { createServer as createTlsServer, type Server as TlsServer } from "node:tls";
import type { ValidatedUrlTarget } from "@sitesentinel/monitoring";
import { CertificateInspector } from "../src/certificate-inspector";

const fixtureDirectory = join(__dirname, "fixtures", "certificates");
const testCa = readFileSync(join(fixtureDirectory, "test-ca.pem"));
const fixedNow = new Date("2026-12-23T15:00:00.000Z");

describe("CertificateInspector", () => {
  let servers: TlsServer[] = [];

  afterEach(async () => {
    await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
    servers = [];
  });

  it("inspects a trusted local certificate with SNI, SAN, fingerprint and TLS protocol", async () => {
    const port = await startTlsServer("valid");
    const result = await inspector(port).inspect("valid.example.test");

    expect(result).toMatchObject({ hostname: "valid.example.test", status: "VALID", subjectAltNames: ["valid.example.test"], verified: true, verificationError: null });
    expect(result.issuer).toContain("SiteSentinel test CA");
    expect(result.subject).toContain("valid.example.test");
    expect(result.notBefore).toBeInstanceOf(Date);
    expect(result.notAfter?.getTime()).toBeGreaterThan(fixedNow.getTime());
    expect(result.fingerprint).toMatch(/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/);
    expect(result.tlsProtocol).toMatch(/^TLSv1\.[23]$/);
  });

  it("reports an expired certificate after an isolated diagnostic handshake", async () => {
    const port = await startTlsServer("expired");
    const result = await inspector(port).inspect("expired.example.test");

    expect(result).toMatchObject({ hostname: "expired.example.test", status: "EXPIRED", verified: false });
    expect(result.notAfter?.getTime()).toBeLessThan(fixedNow.getTime());
    expect(result.verificationError).toContain("CERT_HAS_EXPIRED");
  });

  it("classifies near-expiry and not-yet-valid certificates", async () => {
    const expiringPort = await startTlsServer("valid");
    const expiring = await inspector(expiringPort, new Date("2029-03-01T00:00:00.000Z")).inspect("valid.example.test");
    expect(expiring).toMatchObject({ status: "EXPIRING_SOON", verified: true });

    const notYetValidPort = await startTlsServer("valid");
    const notYetValid = await inspector(notYetValidPort, new Date("2026-12-01T00:00:00.000Z")).inspect("valid.example.test");
    expect(notYetValid).toMatchObject({ status: "NOT_YET_VALID", verified: false });
  });

  it("reports an untrusted self-signed certificate without trusting it", async () => {
    const port = await startTlsServer("selfsigned");
    const result = await inspector(port).inspect("selfsigned.example.test");

    expect(result).toMatchObject({ hostname: "selfsigned.example.test", status: "UNTRUSTED", verified: false });
    expect(result.verificationError).toMatch(/SELF_SIGNED|self-signed|DEPTH_ZERO/i);
    expect(result.fingerprint).toBeTruthy();
  });

  it("reports a trusted certificate whose SAN does not match the requested hostname", async () => {
    const port = await startTlsServer("mismatch");
    const result = await inspector(port).inspect("valid.example.test");

    expect(result).toMatchObject({ hostname: "valid.example.test", status: "HOSTNAME_MISMATCH", verified: false });
    expect(result.subjectAltNames).toContain("mismatch.example.test");
    expect(result.verificationError).toContain("ERR_TLS_CERT_ALTNAME_INVALID");
  });

  it("reports an unavailable HTTPS service as a connection failure", async () => {
    const port = await unusedPort();
    const result = await inspector(port).inspect("valid.example.test");

    expect(result).toMatchObject({ hostname: "valid.example.test", status: "CONNECTION_FAILED", verified: false });
    expect(result.verificationError).toMatch(/ECONNREFUSED|TLS_CONNECTION_FAILED/);
  });

  it("applies public destination validation before opening a socket", async () => {
    const result = await new CertificateInspector({ now: () => fixedNow }).inspect("127.0.0.1");

    expect(result).toMatchObject({ status: "CONNECTION_FAILED", verificationError: expect.stringContaining("Private, loopback") });
  });

  async function startTlsServer(name: "valid" | "mismatch" | "expired" | "selfsigned"): Promise<number> {
    const server = createTlsServer({ key: readFileSync(join(fixtureDirectory, `${name}.key`)), cert: readFileSync(join(fixtureDirectory, `${name}.pem`)) });
    servers.push(server);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    return (server.address() as { port: number }).port;
  }

  function inspector(port: number, now = fixedNow): CertificateInspector {
    return new CertificateInspector({
      ca: testCa,
      now: () => now,
      timeoutMs: 1000,
      validateTarget: async (hostname) => localTarget(hostname, port),
    });
  }
});

function localTarget(hostname: string, port: number): ValidatedUrlTarget {
  return { url: new URL(`https://${hostname}/`), hostname, port, addresses: [{ address: "127.0.0.1", family: 4 }] };
}

async function unusedPort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
