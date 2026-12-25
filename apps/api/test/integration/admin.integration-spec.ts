import { randomBytes, randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { PrismaService, UserRole } from "@sitesentinel/database";
import { encryptNotificationConfig } from "@sitesentinel/monitoring";
import { MailService } from "../../src/mail/mail.service";
import { NotificationsQueueService } from "../../src/notifications/notifications-queue.service";
import { AppModule } from "../../src/app.module";
import request, { type Response } from "supertest";

const trustedOrigin = "http://localhost:3000";
const validPassword = "Correct!Horse42";
const mailMock = { sendPasswordReset: jest.fn<Promise<void>, [string, string, string]>(), logResetDeliveryFailure: jest.fn() };
const notificationQueueMock = { enqueueDelivery: jest.fn<Promise<void>, [string, number]>().mockResolvedValue(undefined) };

describe("administration API (integration)", () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let testClientIp = "198.51.100.1";
  let previousNotificationKey: string | undefined;
  const emails: string[] = [];

  beforeAll(async () => {
    previousNotificationKey = process.env.NOTIFICATION_ENCRYPTION_KEY;
    process.env.NOTIFICATION_ENCRYPTION_KEY = Buffer.alloc(32, 13).toString("hex");
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService).useValue(mailMock)
      .overrideProvider(NotificationsQueueService).useValue(notificationQueueMock)
      .compile();
    app = moduleRef.createNestApplication();
    app.getHttpAdapter().getInstance().set("trust proxy", 1);
    app.setGlobalPrefix("api/v1");
    app.enableCors({ origin: trustedOrigin, credentials: true });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    prisma = moduleRef.get(PrismaService);
    await app.init();
  });

  beforeEach(() => {
    testClientIp = randomBytes(4).join(".");
  });

  afterEach(async () => {
    if (!emails.length) return;
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    if (users.length) {
      const memberships = await prisma.workspaceMembership.findMany({ where: { userId: { in: users.map((user) => user.id) } }, select: { workspaceId: true } });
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

  it("enforces administrator access, audits changes and protects the final active administrator", async () => {
    const adminLogin = await register("Admin Account");
    const memberLogin = await register("Managed Account");
    const adminCookie = cookieFrom(adminLogin);
    const memberCookie = cookieFrom(memberLogin);
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: adminLogin.body.user.email }, select: { id: true } });
    const member = await prisma.user.findUniqueOrThrow({ where: { email: memberLogin.body.user.email }, select: { id: true } });
    await prisma.user.update({ where: { id: admin.id }, data: { role: UserRole.ADMIN } });

    const failedLogin = await login(memberLogin.body.user.email as string, "Wrong-Password-For-Audit-Check123!");
    expect(failedLogin.status).toBe(401);
    const failedAuthAudit = await get("/admin/audit-logs?search=AUTH_LOGIN_FAILED", adminCookie);
    expect(failedAuthAudit.body.logs).toEqual(expect.arrayContaining([expect.objectContaining({ action: "AUTH_LOGIN_FAILED", targetId: member.id })]));
    expect(JSON.stringify(failedAuthAudit.body)).not.toContain("ipAddress");
    expect(JSON.stringify(failedAuthAudit.body)).not.toContain("Wrong-Password");

    expect((await get("/admin/users")).status).toBe(401);
    expect((await get("/admin/users", memberCookie)).status).toBe(403);
    const listed = await get("/admin/users?search=Managed%20Account", adminCookie);
    expect(listed.status).toBe(200);
    expect(listed.body.users).toEqual([expect.objectContaining({ id: member.id, statistics: { activeSessions: 1, websitesCreated: 0, monitoringJobsRequested: 0 } })]);

    const explicitRevoke = await request(app.getHttpServer()).post(`/api/v1/admin/users/${member.id}/revoke-sessions`).set("Origin", trustedOrigin).set("Cookie", adminCookie);
    expect(explicitRevoke.status).toBe(201);
    expect(explicitRevoke.body.revokedSessions).toBe(1);
    expect((await get("/auth/me", memberCookie)).status).toBe(401);
    const memberSecondCookie = cookieFrom(await login(memberLogin.body.user.email as string));

    const limits = await request(app.getHttpServer()).patch(`/api/v1/admin/users/${member.id}/limits`).set("Origin", trustedOrigin).set("Cookie", adminCookie).send({ maxWebsites: 4, maxPagesPerWebsite: 9, maxActiveSchedules: 12 });
    expect(limits.status).toBe(200);
    expect(limits.body.user).toMatchObject({ maxWebsites: 4, maxPagesPerWebsite: 9, maxActiveSchedules: 12 });

    const suspended = await request(app.getHttpServer()).patch(`/api/v1/admin/users/${member.id}/status`).set("Origin", trustedOrigin).set("Cookie", adminCookie).send({ suspended: true });
    expect(suspended.status).toBe(200);
    expect(suspended.body.revokedSessions).toBe(1);
    expect((await get("/auth/me", memberSecondCookie)).status).toBe(401);
    const reactivated = await request(app.getHttpServer()).patch(`/api/v1/admin/users/${member.id}/status`).set("Origin", trustedOrigin).set("Cookie", adminCookie).send({ suspended: false });
    expect(reactivated.status).toBe(200);
    const memberActiveCookie = cookieFrom(await login(memberLogin.body.user.email as string));

    const roleChange = await request(app.getHttpServer()).patch(`/api/v1/admin/users/${member.id}/role`).set("Origin", trustedOrigin).set("Cookie", adminCookie).send({ role: "ADMIN" });
    expect(roleChange.status).toBe(200);
    const demotedOriginal = await request(app.getHttpServer()).patch(`/api/v1/admin/users/${admin.id}/role`).set("Origin", trustedOrigin).set("Cookie", adminCookie).send({ role: "USER" });
    expect(demotedOriginal.status).toBe(200);
    const protectedFinalAdmin = await request(app.getHttpServer()).patch(`/api/v1/admin/users/${member.id}/status`).set("Origin", trustedOrigin).set("Cookie", memberActiveCookie).send({ suspended: true });
    expect(protectedFinalAdmin.status).toBe(409);
    const protectedFinalRole = await request(app.getHttpServer()).patch(`/api/v1/admin/users/${member.id}/role`).set("Origin", trustedOrigin).set("Cookie", memberActiveCookie).send({ role: "USER" });
    expect(protectedFinalRole.status).toBe(409);

    const audit = await get("/admin/audit-logs?search=ADMIN_USER", memberActiveCookie);
    expect(audit.status).toBe(200);
    expect(audit.body.logs.map((row: { action: string }) => row.action)).toEqual(expect.arrayContaining(["ADMIN_USER_LIMITS_CHANGED", "ADMIN_USER_SUSPENDED", "ADMIN_USER_REACTIVATED", "ADMIN_USER_ROLE_CHANGED"]));
    expect(JSON.stringify(audit.body)).not.toContain("passwordHash");
  });

  it("returns a real platform overview and lets administrators suspend authorized website monitoring", async () => {
    const adminLogin = await register("Platform Admin");
    const cookie = cookieFrom(adminLogin);
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: adminLogin.body.user.email }, select: { id: true } });
    await prisma.user.update({ where: { id: admin.id }, data: { role: UserRole.ADMIN } });
    const membership = await prisma.workspaceMembership.findFirstOrThrow({ where: { userId: admin.id, role: "OWNER" }, select: { workspaceId: true } });
    const website = await prisma.website.create({ data: { workspaceId: membership.workspaceId, createdById: admin.id, name: "Admin reviewed site", rootUrl: "https://admin-fixture.example.test/?internal-token=do-not-display", normalizedHost: "admin-fixture.example.test", authorizationRecord: "owned", authorizationAcknowledgedAt: new Date() } });
    await prisma.monitoringSchedule.create({ data: { scheduleKey: `admin-test:${randomUUID()}`, type: "UPTIME", queueName: "uptime-check", workspaceId: membership.workspaceId, websiteId: website.id, intervalMinutes: 5, configurationHash: "a".repeat(64), captureConfig: {} } });
    const disabledPage = await prisma.websitePage.create({ data: { websiteId: website.id, name: "Disabled page", url: "https://admin-fixture.example.test/disabled", normalizedUrl: "https://admin-fixture.example.test/disabled", enabled: false } });
    await prisma.monitoringSchedule.create({ data: { scheduleKey: `admin-test:${randomUUID()}`, type: "VISUAL", queueName: "visual-capture", workspaceId: membership.workspaceId, websiteId: website.id, websitePageId: disabledPage.id, intervalMinutes: 60, configurationHash: "b".repeat(64), captureConfig: {} } });
    await prisma.monitoringJob.createMany({ data: [
      { workspaceId: membership.workspaceId, websiteId: website.id, type: "UPTIME", status: "COMPLETED", queueName: "uptime-check", scheduledFor: new Date(Date.now() - 60_000) },
      { workspaceId: membership.workspaceId, websiteId: website.id, type: "UPTIME", status: "FAILED", queueName: "uptime-check", scheduledFor: new Date(Date.now() - 30_000) },
    ] });

    const dashboard = await get("/admin/dashboard", cookie);
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.summary).toEqual(expect.objectContaining({ totalUsers: expect.any(Number), activeUsers: expect.any(Number), registeredWebsites: expect.any(Number), activeMonitoringConfigurations: 1, executedMonitoringJobs: expect.any(Number), completedMonitoringJobs: expect.any(Number), failedMonitoringJobs: expect.any(Number), screenshotCount: expect.any(Number) }));
    expect(dashboard.body.summary.executedMonitoringJobs).toBe(dashboard.body.summary.completedMonitoringJobs + dashboard.body.summary.failedMonitoringJobs);
    expect(dashboard.body.dependencies).toEqual(expect.objectContaining({ database: "ok", redis: "ok", worker: expect.any(String), browser: expect.any(String) }));
    expect(dashboard.body.queues.length).toBeGreaterThan(0);

    const websiteList = await get("/admin/websites?search=Admin%20reviewed%20site", cookie);
    expect(websiteList.status).toBe(200);
    expect(websiteList.body.websites[0].rootUrl).toBe("https://admin-fixture.example.test/");
    expect(JSON.stringify(websiteList.body)).not.toContain("do-not-display");
    const quota = await request(app.getHttpServer()).patch(`/api/v1/admin/websites/${website.id}/limits`).set("Origin", trustedOrigin).set("Cookie", cookie).send({ storageQuotaBytes: "20971520" });
    expect(quota.status).toBe(200);
    expect(quota.body.website.storageQuotaBytes).toBe("20971520");
    const failedJobs = await get("/admin/jobs/failed?search=Admin%20reviewed%20site", cookie);
    expect(failedJobs.status).toBe(200);
    expect(failedJobs.body.jobs).toEqual(expect.arrayContaining([expect.objectContaining({ type: "UPTIME", status: "FAILED", attemptCount: 0 })]));

    const suspended = await request(app.getHttpServer()).patch(`/api/v1/admin/websites/${website.id}/status`).set("Origin", trustedOrigin).set("Cookie", cookie).send({ suspended: true });
    expect(suspended.status).toBe(200);
    expect(suspended.body.website.status).toBe("PAUSED");
    const pausedDashboard = await get("/admin/dashboard", cookie);
    expect(pausedDashboard.body.summary.activeMonitoringConfigurations).toBe(0);
    expect(pausedDashboard.body.summary.executedMonitoringJobs).toBe(2);
    const archivedWebsite = await prisma.website.create({ data: { workspaceId: membership.workspaceId, createdById: admin.id, name: "Archived site", rootUrl: "https://archived-admin-fixture.example.test/", normalizedHost: "archived-admin-fixture.example.test", authorizationRecord: "owned", authorizationAcknowledgedAt: new Date(), status: "ARCHIVED" } });
    const attemptedResume = await request(app.getHttpServer()).patch(`/api/v1/admin/websites/${archivedWebsite.id}/status`).set("Origin", trustedOrigin).set("Cookie", cookie).send({ suspended: false });
    expect(attemptedResume.status).toBe(409);
    expect((await prisma.website.findUniqueOrThrow({ where: { id: archivedWebsite.id }, select: { status: true } })).status).toBe("ARCHIVED");
    const logs = await get("/admin/audit-logs?search=ADMIN_WEBSITE", cookie);
    expect(logs.body.logs).toEqual(expect.arrayContaining([expect.objectContaining({ action: "ADMIN_WEBSITE_MONITORING_SUSPENDED", targetId: website.id }), expect.objectContaining({ action: "ADMIN_WEBSITE_STORAGE_LIMIT_CHANGED", targetId: website.id })]));
  });

  it("attributes screenshot storage to the users who created the screenshots", async () => {
    const adminLogin = await register("Storage Admin");
    const contributorLogin = await register("Screenshot Contributor");
    const cookie = cookieFrom(adminLogin);
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: adminLogin.body.user.email }, select: { id: true } });
    const contributor = await prisma.user.findUniqueOrThrow({ where: { email: contributorLogin.body.user.email }, select: { id: true } });
    await prisma.user.update({ where: { id: admin.id }, data: { role: UserRole.ADMIN } });
    const membership = await prisma.workspaceMembership.findFirstOrThrow({ where: { userId: admin.id, role: "OWNER" }, select: { workspaceId: true } });
    await prisma.workspaceMembership.create({ data: { workspaceId: membership.workspaceId, userId: contributor.id } });
    const website = await prisma.website.create({ data: { workspaceId: membership.workspaceId, createdById: admin.id, name: "Shared screenshot site", rootUrl: "https://shared-screenshots.example.test/", normalizedHost: "shared-screenshots.example.test", authorizationRecord: "owned", authorizationAcknowledgedAt: new Date() } });
    const page = await prisma.websitePage.create({ data: { websiteId: website.id, name: "Home", url: website.rootUrl, normalizedUrl: website.rootUrl } });
    const viewport = await prisma.viewport.create({ data: { key: `admin-storage-${randomUUID()}`, name: "Storage fixture", width: 1280, height: 720 } });
    await prisma.screenshot.createMany({ data: [
      { websiteId: website.id, websitePageId: page.id, viewportId: viewport.id, createdById: admin.id, storageKey: `admin-storage/${randomUUID()}.png`, sha256: "b".repeat(64), byteSize: 128n, width: 1280, height: 720 },
      { websiteId: website.id, websitePageId: page.id, viewportId: viewport.id, createdById: contributor.id, storageKey: `admin-storage/${randomUUID()}.png`, sha256: "c".repeat(64), byteSize: 256n, width: 1280, height: 720 },
    ] });

    const dashboard = await get("/admin/dashboard", cookie);
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.storage.byUser).toEqual(expect.arrayContaining([
      expect.objectContaining({ user: expect.objectContaining({ id: admin.id }), screenshotCount: 1, storageUsedBytes: "128" }),
      expect.objectContaining({ user: expect.objectContaining({ id: contributor.id }), screenshotCount: 1, storageUsedBytes: "256" }),
    ]));
  });

  it("lets an administrator review and safely retry failed notifications without exposing payloads or channel secrets", async () => {
    const adminLogin = await register("Notification Admin");
    const memberLogin = await register("Notification Member");
    const cookie = cookieFrom(adminLogin);
    const memberCookie = cookieFrom(memberLogin);
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: adminLogin.body.user.email }, select: { id: true } });
    await prisma.user.update({ where: { id: admin.id }, data: { role: UserRole.ADMIN } });
    const membership = await prisma.workspaceMembership.findFirstOrThrow({ where: { userId: admin.id, role: "OWNER" }, select: { workspaceId: true } });
    const website = await prisma.website.create({ data: { workspaceId: membership.workspaceId, createdById: admin.id, name: "Notification review site", rootUrl: "https://notify-admin.example.test/", normalizedHost: "notify-admin.example.test", authorizationRecord: "owned", authorizationAcknowledgedAt: new Date() } });
    const channelId = randomUUID();
    const webhookUrl = "https://hooks.slack.com/services/T000/B000/private-test-token";
    const channel = await prisma.notificationChannel.create({ data: {
      id: channelId,
      workspaceId: membership.workspaceId,
      createdById: admin.id,
      name: "Admin reviewed channel",
      provider: "SLACK",
      configCiphertext: encryptNotificationConfig({ webhookUrl }, Buffer.alloc(32, 13), `sitesentinel-notification-channel:${membership.workspaceId}:${channelId}`),
      eventPreferences: ["WEBSITE_OFFLINE"],
    } });
    const delivery = await prisma.notificationDelivery.create({ data: { workspaceId: membership.workspaceId, notificationChannelId: channel.id, websiteId: website.id, eventType: "WEBSITE_OFFLINE", status: "FAILED", attemptCount: 5, payload: { summary: "private internal payload marker" } } });

    expect((await get("/admin/notification-deliveries/failed", memberCookie)).status).toBe(403);
    const review = await get("/admin/notification-deliveries/failed?search=Admin%20reviewed%20channel", cookie);
    expect(review.status).toBe(200);
    expect(review.body.deliveries).toEqual([expect.objectContaining({ id: delivery.id, attemptCount: 5, notificationChannel: { id: channel.id, name: channel.name, provider: "SLACK", enabled: true }, website: { id: website.id, name: website.name } })]);
    expect(JSON.stringify(review.body)).not.toContain("private internal payload marker");
    expect(JSON.stringify(review.body)).not.toContain("private-test-token");

    const retry = await request(app.getHttpServer()).post(`/api/v1/admin/notification-deliveries/${delivery.id}/retry`).set("Origin", trustedOrigin).set("Cookie", cookie);
    expect(retry.status).toBe(201);
    expect(retry.body).toMatchObject({ deliveryId: delivery.id, status: "PENDING", retryGeneration: 1 });
    expect(notificationQueueMock.enqueueDelivery).toHaveBeenCalledWith(delivery.id, 1);
    expect(await prisma.auditLog.findFirst({ where: { actorId: admin.id, action: "NOTIFICATION_DELIVERY_RETRIED", targetId: delivery.id } })).not.toBeNull();
  });

  it("serializes concurrent attempts to suspend the last two administrators", async () => {
    const firstLogin = await register("First Administrator");
    const secondLogin = await register("Second Administrator");
    const first = await prisma.user.findUniqueOrThrow({ where: { email: firstLogin.body.user.email }, select: { id: true } });
    const second = await prisma.user.findUniqueOrThrow({ where: { email: secondLogin.body.user.email }, select: { id: true } });
    await prisma.user.updateMany({ where: { id: { in: [first.id, second.id] } }, data: { role: UserRole.ADMIN } });

    const results = await Promise.all([
      request(app.getHttpServer()).patch(`/api/v1/admin/users/${second.id}/status`).set("Origin", trustedOrigin).set("Cookie", cookieFrom(firstLogin)).send({ suspended: true }),
      request(app.getHttpServer()).patch(`/api/v1/admin/users/${first.id}/status`).set("Origin", trustedOrigin).set("Cookie", cookieFrom(secondLogin)).send({ suspended: true }),
    ]);
    const statuses = results.map((result) => result.status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    expect(statuses.filter((status) => status === 401 || status === 409)).toHaveLength(1);
    expect(await prisma.user.count({ where: { role: UserRole.ADMIN, disabledAt: null } })).toBe(1);
  });

  async function register(name: string): Promise<Response> {
    const email = `admin-${randomUUID()}@example.test`;
    emails.push(email);
    return request(app.getHttpServer()).post("/api/v1/auth/register").set("Origin", trustedOrigin).set("X-Forwarded-For", testClientIp).send({ displayName: name, email, password: validPassword, confirmPassword: validPassword, termsAccepted: true });
  }

  async function login(email: string, password = validPassword): Promise<Response> {
    return request(app.getHttpServer()).post("/api/v1/auth/login").set("Origin", trustedOrigin).set("X-Forwarded-For", testClientIp).send({ email, password });
  }

  async function get(path: string, cookie?: string): Promise<Response> {
    let call = request(app.getHttpServer()).get(`/api/v1${path}`).set("Origin", trustedOrigin);
    if (cookie) call = call.set("Cookie", cookie);
    return call;
  }
});

function cookieFrom(response: Response): string {
  const header = response.headers["set-cookie"] as unknown as string[] | undefined;
  if (!header?.length) throw new Error("Test registration did not return a session cookie.");
  return header[0]!.split(";")[0]!;
}
