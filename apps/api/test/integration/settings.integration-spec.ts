import { randomBytes, randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { PrismaService } from "@sitesentinel/database";
import { parsePublicHttpUrl, assertUrlWithinAuthorizedScope } from "@sitesentinel/monitoring";
import { MailService } from "../../src/mail/mail.service";
import { OutboundUrlSecurityService } from "../../src/security/outbound-url-security.service";
import { AppModule } from "../../src/app.module";
import request, { type Response } from "supertest";

const trustedOrigin = "http://localhost:3000";
const currentPassword = "Correct!Horse42";
const mailMock = {
  sendPasswordReset: jest.fn<Promise<void>, [string, string, string]>(),
  sendEmailChangeVerification: jest.fn<Promise<void>, [string, string, string]>(),
  logResetDeliveryFailure: jest.fn(),
};

describe("user settings (integration)", () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let testClientIp = "198.51.100.1";
  let previousNotificationKey: string | undefined;
  const emails: string[] = [];

  beforeAll(async () => {
    previousNotificationKey = process.env.NOTIFICATION_ENCRYPTION_KEY;
    process.env.NOTIFICATION_ENCRYPTION_KEY = Buffer.alloc(32, 17).toString("hex");
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService).useValue(mailMock)
      .overrideProvider(OutboundUrlSecurityService).useValue({
        validate: async (input: string) => ({ url: parsePublicHttpUrl(input), hostname: parsePublicHttpUrl(input).hostname, port: 443, addresses: [{ address: "8.8.8.8", family: 4 }] }),
        assertWithinWebsiteScope: assertUrlWithinAuthorizedScope,
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.getHttpAdapter().getInstance().set("trust proxy", 1);
    app.setGlobalPrefix("api/v1");
    app.enableCors({ origin: trustedOrigin, credentials: true });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    prisma = moduleRef.get(PrismaService);
    await app.init();
    await Promise.all([
      prisma.viewport.upsert({ where: { key: "desktop-default" }, update: { isBuiltIn: true }, create: { key: "desktop-default", name: "Desktop", width: 1440, height: 900, isBuiltIn: true } }),
      prisma.viewport.upsert({ where: { key: "tablet-default" }, update: { isBuiltIn: true }, create: { key: "tablet-default", name: "Tablet", width: 768, height: 1024, isBuiltIn: true } }),
      prisma.viewport.upsert({ where: { key: "mobile-default" }, update: { isBuiltIn: true }, create: { key: "mobile-default", name: "Mobile", width: 390, height: 844, isMobile: true, hasTouch: true, isBuiltIn: true } }),
    ]);
  });

  beforeEach(() => {
    testClientIp = randomBytes(4).join(".");
  });

  afterEach(async () => {
    if (!emails.length) return;
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    if (users.length) {
      const memberships = await prisma.workspaceMembership.findMany({ where: { userId: { in: users.map(({ id }) => id) } }, select: { workspaceId: true } });
      if (memberships.length) await prisma.workspace.deleteMany({ where: { id: { in: memberships.map(({ workspaceId }) => workspaceId) } } });
      await prisma.user.deleteMany({ where: { id: { in: users.map(({ id }) => id) } } });
    }
    emails.length = 0;
  });

  afterAll(async () => {
    await app?.close();
    if (previousNotificationKey === undefined) delete process.env.NOTIFICATION_ENCRYPTION_KEY;
    else process.env.NOTIFICATION_ENCRYPTION_KEY = previousNotificationKey;
  });

  it("requires reauthentication for email changes, verifies a hashed single-use token and keeps only the confirming session", async () => {
    const signedUp = await register();
    const cookie = cookieFrom(signedUp);
    const secondCookie = cookieFrom(await login(signedUp.body.user.email));
    expect((await get("/settings")).status).toBe(401);
    expect((await get("/settings/preferences")).status).toBe(401);
    const denied = await patch("/settings/profile", { email: `wrong-${randomUUID()}@example.test`, currentPassword: "incorrect" }, cookie);
    expect(denied.status).toBe(403);
    expect(mailMock.sendEmailChangeVerification).not.toHaveBeenCalled();

    mailMock.sendEmailChangeVerification.mockClear();
    const nextEmail = `verified-${randomUUID()}@example.test`;
    emails.push(nextEmail);
    const requested = await patch("/settings/profile", { displayName: "Updated Name", email: nextEmail, currentPassword }, cookie);
    expect(requested.status).toBe(200);
    expect(requested.body.profile).toMatchObject({ displayName: "Updated Name", email: signedUp.body.user.email, pendingEmail: nextEmail });
    expect(mailMock.sendEmailChangeVerification).toHaveBeenCalledTimes(1);
    const token = mailMock.sendEmailChangeVerification.mock.calls[0]?.[2];
    expect(token).toBeTruthy();
    const user = await prisma.user.findUniqueOrThrow({ where: { id: signedUp.body.user.id } });
    expect(user.pendingEmail).toBe(nextEmail);
    expect(user.emailChangeTokenHash).not.toBe(token);
    expect(user.emailChangeTokenHash).toMatch(/^[a-f0-9]{64}$/);

    const confirmed = await post("/settings/email/verify", { token });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toMatchObject({ email: nextEmail, sessionsRevoked: 2 });
    expect((await get("/auth/me", cookie)).status).toBe(401);
    expect((await get("/auth/me", secondCookie)).status).toBe(401);
    expect((await post("/settings/email/verify", { token })).status).toBe(400);
    expect((await post("/auth/login", { email: nextEmail, password: currentPassword })).status).toBe(200);
  });

  it("rejects an expired email-change token without changing the confirmed address", async () => {
    const signedUp = await register();
    const cookie = cookieFrom(signedUp);
    const nextEmail = `expired-${randomUUID()}@example.test`;
    emails.push(nextEmail);
    const requested = await patch("/settings/profile", { email: nextEmail, currentPassword }, cookie);
    expect(requested.status).toBe(200);
    const token = mailMock.sendEmailChangeVerification.mock.calls.at(-1)?.[2];
    expect(token).toBeTruthy();

    await prisma.user.update({ where: { id: signedUp.body.user.id }, data: { emailChangeExpiresAt: new Date(Date.now() - 1000) } });
    expect((await post("/settings/email/verify", { token })).status).toBe(400);
    const account = await prisma.user.findUniqueOrThrow({ where: { id: signedUp.body.user.id } });
    expect(account.email).toBe(signedUp.body.user.email);
    expect(account.pendingEmail).toBe(nextEmail);
  });

  it("lists and revokes only owned sessions and reauthenticates password changes", async () => {
    const signedUp = await register();
    const cookie = cookieFrom(signedUp);
    const secondCookie = cookieFrom(await login(signedUp.body.user.email));
    const sessions = await get("/settings/sessions", cookie);
    expect(sessions.status).toBe(200);
    expect(sessions.body.sessions).toHaveLength(2);
    expect(sessions.body.sessions.filter((row: { current: boolean }) => row.current)).toHaveLength(1);
    expect(sessions.body.sessions[0]).toMatchObject({ createdAt: expect.any(String), expiresAt: expect.any(String), lastActivityAt: expect.any(String) });
    const secondSession = sessions.body.sessions.find((row: { current: boolean }) => !row.current);
    const outsiderCookie = cookieFrom(await register());
    expect((await request(app.getHttpServer()).delete(`/api/v1/settings/sessions/${secondSession.id}`).set("Origin", trustedOrigin).set("Cookie", outsiderCookie)).status).toBe(404);
    const revoked = await request(app.getHttpServer()).delete(`/api/v1/settings/sessions/${secondSession.id}`).set("Origin", trustedOrigin).set("Cookie", cookie);
    expect(revoked.status).toBe(200);
    expect((await get("/auth/me", secondCookie)).status).toBe(401);

    expect((await patch("/settings/password", { currentPassword: "wrong", newPassword: "New!Password567", confirmNewPassword: "New!Password567" }, cookie)).status).toBe(403);
    const changed = await patch("/settings/password", { currentPassword, newPassword: "New!Password567", confirmNewPassword: "New!Password567" }, cookie);
    expect(changed.status).toBe(200);
    expect(changed.body.otherSessionsRevoked).toBe(true);
    expect((await post("/auth/login", { email: signedUp.body.user.email, password: currentPassword })).status).toBe(401);
    expect((await post("/auth/login", { email: signedUp.body.user.email, password: "New!Password567" })).status).toBe(200);
    const currentSession = sessions.body.sessions.find((row: { current: boolean }) => row.current);
    const revokedCurrent = await request(app.getHttpServer()).delete(`/api/v1/settings/sessions/${currentSession.id}`).set("Origin", trustedOrigin).set("Cookie", cookie);
    expect(revokedCurrent.status).toBe(200);
    expect(revokedCurrent.body.currentSession).toBe(true);
    expect(revokedCurrent.headers["set-cookie"]).toBeDefined();
    expect((await get("/auth/me", cookie)).status).toBe(401);
  });

  it("persists defaults for future websites and leaves existing configurations unchanged", async () => {
    const signedUp = await register();
    const cookie = cookieFrom(signedUp);
    const defaults = await get("/settings/preferences", cookie);
    expect(defaults.status).toBe(200);
    expect(defaults.body.preferences).toMatchObject({ visualIntervalMinutes: 60, uptimeIntervalMinutes: 5, theme: "SYSTEM", sidebarCollapsed: false });
    const first = await createWebsite(cookie, "Existing preference site", "existing-preference");
    expect(first.status).toBe(201);
    const firstPage = await prisma.websitePage.findFirstOrThrow({ where: { websiteId: first.body.website.id }, include: { monitorConfig: { include: { viewports: { include: { viewport: true } } } } } });
    expect(firstPage.monitorConfig?.visualIntervalMinutes).toBe(60);

    const workspace = await prisma.workspaceMembership.findFirstOrThrow({ where: { userId: signedUp.body.user.id, role: "OWNER" }, select: { workspaceId: true } });
    const channel = await request(app.getHttpServer()).post("/api/v1/notifications/channels").set("Origin", trustedOrigin).set("Cookie", cookie).send({
      workspaceId: workspace.workspaceId, name: "Future default", provider: "SLACK", config: { webhookUrl: "https://hooks.slack.com/services/T000/B000/private-token" }, eventTypes: ["WEBSITE_OFFLINE"], websiteIds: [],
    });
    expect(channel.status).toBe(201);
    const saved = await patch("/settings/preferences", {
      visualIntervalMinutes: 180, uptimeIntervalMinutes: 15, defaultViewportKeys: ["mobile-default"], visualAlertPercent: 1.75,
      monitoringTimezone: "Asia/Karachi", screenshotFullPage: false, screenshotWaitUntil: "domcontentloaded", screenshotTimeoutMs: 45000,
      defaultNotificationChannelIds: [channel.body.channel.id], notificationEventPreferences: ["WEBSITE_OFFLINE", "WEBSITE_RECOVERED"], notificationCooldownSeconds: 77,
      notifyRecovery: false, domainExpiryReminderDays: [45, 7], certificateExpiryReminderDays: [30, 7], theme: "DARK", sidebarCollapsed: true,
    }, cookie);
    expect(saved.status).toBe(200);
    expect(saved.body.preferences).toMatchObject({ visualIntervalMinutes: 180, uptimeIntervalMinutes: 15, monitoringTimezone: "Asia/Karachi", theme: "DARK", sidebarCollapsed: true, defaultNotificationChannelIds: [channel.body.channel.id] });
    expect((await get(`/websites/${first.body.website.id}`, cookie)).body.website.pages[0].monitorConfig.visualIntervalMinutes).toBe(60);

    const next = await createWebsite(cookie, "New preference site", "new-preference");
    expect(next.status).toBe(201);
    const nextPage = await prisma.websitePage.findFirstOrThrow({ where: { websiteId: next.body.website.id }, include: { monitorConfig: { include: { viewports: { include: { viewport: true } } } } } });
    expect(next.body.website).toMatchObject({ monitoringTimezone: "Asia/Karachi", domainReminderDays: [45, 7], certificateReminderDays: [30, 7] });
    expect(nextPage.monitorConfig).toMatchObject({ visualIntervalMinutes: 180, uptimeIntervalMinutes: 15, diffThreshold: 0.0175, fullPage: false, waitUntil: "domcontentloaded", timeoutMs: 45000 });
    expect(nextPage.monitorConfig?.viewports.map((row) => row.viewport.key)).toEqual(["mobile-default"]);
    const assignment = await prisma.notificationChannelWebsite.findUniqueOrThrow({ where: { notificationChannelId_websiteId: { notificationChannelId: channel.body.channel.id, websiteId: next.body.website.id } } });
    expect(assignment).toMatchObject({ isUserDefault: true, eventPreferencesOverride: ["WEBSITE_OFFLINE", "WEBSITE_RECOVERED"], cooldownSecondsOverride: 77, notifyRecoveryOverride: false });

    expect((await patch("/settings/preferences", { notificationEventPreferences: ["TEST"] }, cookie)).status).toBe(400);
    const account = await get("/settings", cookie);
    expect(account.body.account).toMatchObject({ websiteCount: 2, storageUsedBytes: "0", screenshotCount: 0 });
    expect(account.body.account.storageQuotaBytes).toBeTruthy();
  });

  it("requires typed confirmation, preserves shared workspaces and blocks ownerless workspace deletion", async () => {
    const signedUp = await register();
    const cookie = cookieFrom(signedUp);
    const invalidConfirm = await remove("/settings/account", { currentPassword, confirmation: "delete" }, cookie);
    expect(invalidConfirm.status).toBe(400);
    const wrongPassword = await remove("/settings/account", { currentPassword: "wrong", confirmation: "DELETE MY ACCOUNT" }, cookie);
    expect(wrongPassword.status).toBe(403);

    const other = await register();
    const workspace = await prisma.workspaceMembership.findFirstOrThrow({ where: { userId: signedUp.body.user.id, role: "OWNER" }, select: { workspaceId: true } });
    await prisma.workspaceMembership.create({ data: { workspaceId: workspace.workspaceId, userId: other.body.user.id, role: "MEMBER" } });
    const blocked = await remove("/settings/account", { currentPassword, confirmation: "DELETE MY ACCOUNT" }, cookie);
    expect(blocked.status).toBe(409);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: signedUp.body.user.id } })).id).toBe(signedUp.body.user.id);
    expect(await prisma.workspace.findUnique({ where: { id: workspace.workspaceId } })).not.toBeNull();
  });

  it("deletes a confirmed personal account and clears its session and owned workspace", async () => {
    const signedUp = await register();
    const cookie = cookieFrom(signedUp);
    const workspace = await prisma.workspaceMembership.findFirstOrThrow({ where: { userId: signedUp.body.user.id, role: "OWNER" }, select: { workspaceId: true } });
    const deleted = await remove("/settings/account", { currentPassword, confirmation: "DELETE MY ACCOUNT" }, cookie);
    expect(deleted.status).toBe(200);
    expect((await get("/auth/me", cookie)).status).toBe(401);
    expect(await prisma.user.findUnique({ where: { id: signedUp.body.user.id } })).toBeNull();
    expect(await prisma.workspace.findUnique({ where: { id: workspace.workspaceId } })).toBeNull();
    expect(await prisma.auditLog.findFirst({ where: { action: "ACCOUNT_DELETED", targetId: signedUp.body.user.id } })).toMatchObject({ actorId: null });
  });

  function uniqueEmail() { const email = `phase17-${randomUUID()}@example.test`; emails.push(email); return email; }
  function register() { return post("/auth/register", { displayName: "Settings User", email: uniqueEmail(), password: currentPassword, confirmPassword: currentPassword, termsAccepted: true }); }
  function login(email: string) { return post("/auth/login", { email, password: currentPassword }); }
  function createWebsite(cookie: string, name: string, hostPrefix: string) { const rootUrl = `https://${hostPrefix}.integration.example.com/`; return post("/websites", { name, rootUrl, authorizationAcknowledged: true, pages: [{ name: "Home", url: rootUrl }] }, cookie); }
  function post(path: string, body: Record<string, unknown>, cookie?: string): Promise<Response> { let call = request(app.getHttpServer()).post(`/api/v1${path}`).set("Origin", trustedOrigin).set("X-Forwarded-For", testClientIp).send(body); if (cookie) call = call.set("Cookie", cookie); return call; }
  function patch(path: string, body: Record<string, unknown>, cookie: string): Promise<Response> { return request(app.getHttpServer()).patch(`/api/v1${path}`).set("Origin", trustedOrigin).set("X-Forwarded-For", testClientIp).set("Cookie", cookie).send(body); }
  function remove(path: string, body: Record<string, unknown>, cookie: string): Promise<Response> { return request(app.getHttpServer()).delete(`/api/v1${path}`).set("Origin", trustedOrigin).set("X-Forwarded-For", testClientIp).set("Cookie", cookie).send(body); }
  function get(path: string, cookie?: string): Promise<Response> { let call = request(app.getHttpServer()).get(`/api/v1${path}`).set("X-Forwarded-For", testClientIp); if (cookie) call = call.set("Cookie", cookie); return call; }
});

function cookieFrom(response: Response): string {
  const header = response.headers["set-cookie"];
  const cookie = Array.isArray(header) ? header[0] : header;
  if (!cookie) throw new Error("Expected the API to set a session cookie.");
  return cookie.split(";")[0]!;
}
