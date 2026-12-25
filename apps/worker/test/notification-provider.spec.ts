import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { DiscordNotificationProvider, EmailNotificationProvider, GenericWebhookNotificationProvider, SlackNotificationProvider, renderNotificationHtml, renderNotificationText } from "../src/notifications/notification-provider";
import type { NotificationMessageData } from "@sitesentinel/shared-types";

const message: NotificationMessageData = {
  eventType: "VISUAL_CHANGE",
  title: "Visual change detected",
  summary: "A monitored page changed.",
  websiteName: "Example site <safe>",
  websiteId: "website-id",
  affectedUrl: "https://example.com/home",
  incidentType: "VISUAL_CHANGE",
  severity: "HIGH",
  detectedAt: "2026-12-23T12:00:00.000Z",
  dashboardUrl: "https://dashboard.example.com/incidents/123",
  values: { differencePercentage: 12.5, changedPixels: "2100" },
};

describe("notification provider adapters", () => {
  it("sends multipart HTML and plain-text email to a local SMTP catcher", async () => {
    let captured = "";
    const server = await startSmtpCatcher((data) => { captured = data; });
    const port = (server.address() as { port: number }).port;
    try {
      const provider = new EmailNotificationProvider(undefined, async () => [{ address: "127.0.0.1", family: 4 }], true);
      await provider.send({ host: "127.0.0.1", port, secure: false, fromEmail: "alerts@example.com", toEmail: "ops@example.com" }, message);
      expect(captured).toContain("Content-Type: multipart/alternative");
      expect(captured).toContain("Visual change detected");
      expect(captured).toContain("Difference Percentage: 12.5");
      expect(captured).toContain("&lt;safe&gt;");
      expect(captured).toContain(message.dashboardUrl);
    } finally { await close(server); }
  });

  it("sends to a controlled local webhook receiver and classifies temporary HTTP responses", async () => {
    const received: string[] = [];
    let status = 503;
    const server = createHttpServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { body += chunk; });
      request.on("end", () => { received.push(body); response.statusCode = status; response.end("ack"); });
    });
    await listen(server);
    const address = server.address() as { port: number };
    const targetUrl = `http://127.0.0.1:${address.port}/hook`;
    const provider = new GenericWebhookNotificationProvider(async (value) => {
      const url = new URL(value);
      return { url, hostname: "127.0.0.1", port: address.port, addresses: [{ address: "127.0.0.1", family: 4 }] };
    });
    try {
      await expect(provider.send({ webhookUrl: targetUrl }, message)).rejects.toMatchObject({ errorClass: "TEMPORARY", errorCode: "WEBHOOK_HTTP_503" });
      status = 204;
      await expect(provider.send({ webhookUrl: targetUrl }, message)).resolves.toEqual({ responseCode: 204 });
      expect(received).toHaveLength(2);
      const payload = JSON.parse(received[1]!) as Record<string, unknown>;
      expect(payload.event).toBe("VISUAL_CHANGE");
      expect(payload.dashboardUrl).toBe(message.dashboardUrl);
    } finally { await close(server); }
  });

  it("includes incident details and monitoring values in Slack and Discord messages", async () => {
    const payloads: Record<string, unknown>[] = [];
    const validate = async (rawUrl: string) => ({ url: new URL(rawUrl), hostname: "hooks.slack.com", port: 443, addresses: [{ address: "93.184.216.34", family: 4 as const }] });
    const sendHttp = async (_target: unknown, _headers: Record<string, string>, body: string) => { payloads.push(JSON.parse(body) as Record<string, unknown>); return 204; };
    const slack = new SlackNotificationProvider(validate, sendHttp);
    const discord = new DiscordNotificationProvider(validate, sendHttp);

    await slack.send({ webhookUrl: "https://hooks.slack.com/services/T000/B000/secret" }, message);
    await discord.send({ webhookUrl: "https://discord.com/api/webhooks/123/secret" }, message);

    expect(payloads[0]).toMatchObject({ mrkdwn: false, link_names: false });
    expect(payloads[0]!.text).toContain("Incident: VISUAL_CHANGE");
    expect(payloads[0]!.text).toContain("Difference Percentage: 12.5");
    expect(payloads[0]!.text).toContain(message.dashboardUrl);
    expect(payloads[1]!.content).toContain("Incident: VISUAL_CHANGE");
    expect(payloads[1]!.content).toContain("Difference Percentage: 12.5");
    expect(payloads[1]!.content).toContain(message.dashboardUrl);
    expect(payloads[1]!.allowed_mentions).toEqual({ parse: [] });
  });

  it("does not follow redirects and rejects non-public webhook targets", async () => {
    const provider = new GenericWebhookNotificationProvider(async (value) => {
      const url = new URL(value);
      if (url.hostname === "localhost") throw new Error("private target");
      return { url, hostname: "example.com", port: 443, addresses: [{ address: "93.184.216.34", family: 4 }] };
    }, async () => 302);
    await expect(provider.send({ webhookUrl: "https://example.com/hook" }, message)).rejects.toMatchObject({ errorCode: "WEBHOOK_HTTP_302" });
    await expect(provider.send({ webhookUrl: "http://localhost/hook" }, message)).rejects.toMatchObject({ errorCode: "WEBHOOK_DESTINATION_REJECTED" });
  });

  it("escapes email markup and renders the required values in both formats", () => {
    const html = renderNotificationHtml(message);
    const text = renderNotificationText(message);
    expect(html).toContain("Example site &lt;safe&gt;");
    expect(html).toContain("12.5");
    expect(text).toContain("URL: https://example.com/home");
    expect(text).toContain("Severity: HIGH");
    expect(text).toContain(message.dashboardUrl);
  });
});

async function startSmtpCatcher(onMessage: (message: string) => void): Promise<import("node:net").Server> {
  const server = (await import("node:net")).createServer((socket) => {
    socket.write("220 local-catcher ESMTP\r\n");
    let pending = "";
    let collecting = false;
    let email = "";
    socket.on("data", (chunk) => {
      pending += chunk.toString("utf8");
      let marker = pending.indexOf("\r\n");
      while (marker >= 0) {
        const line = pending.slice(0, marker);
        pending = pending.slice(marker + 2);
        if (collecting) {
          if (line === ".") { collecting = false; onMessage(email); email = ""; socket.write("250 message accepted\r\n"); }
          else email += `${line}\r\n`;
        } else if (/^EHLO|^HELO/i.test(line)) socket.write("250 local-catcher\r\n");
        else if (/^MAIL FROM/i.test(line) || /^RCPT TO/i.test(line) || /^RSET/i.test(line)) socket.write("250 ok\r\n");
        else if (/^DATA/i.test(line)) { collecting = true; socket.write("354 end with dot\r\n"); }
        else if (/^QUIT/i.test(line)) { socket.write("221 bye\r\n"); socket.end(); }
        else socket.write("250 ok\r\n");
        marker = pending.indexOf("\r\n");
      }
    });
  });
  await listen(server);
  return server;
}

function listen(server: HttpServer | import("node:net").Server): Promise<void> { return new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", () => { server.removeListener("error", reject); resolve(); }); }); }
function close(server: HttpServer | import("node:net").Server): Promise<void> { return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }

