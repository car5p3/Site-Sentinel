import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { PrismaService } from "@sitesentinel/database";
import { MailService } from "../../src/mail/mail.service";
import { AppModule } from "../../src/app.module";
import request, { type Response } from "supertest";

const trustedOrigin = "http://localhost:3000";
const validPassword = "Correct!Horse42";
const mailMock = { sendPasswordReset: jest.fn<Promise<void>, [string, string, string]>(), logResetDeliveryFailure: jest.fn() };

describe("monitoring analytics API (integration)", () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  const emails: string[] = [];
  const viewportKeys: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(MailService).useValue(mailMock).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.enableCors({ origin: trustedOrigin, credentials: true });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    prisma = moduleRef.get(PrismaService);
    await app.init();
  });

  afterEach(async () => {
    if (!emails.length) return;
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    if (users.length) {
      const memberships = await prisma.workspaceMembership.findMany({ where: { userId: { in: users.map((user) => user.id) } }, select: { workspaceId: true } });
      if (memberships.length) await prisma.workspace.deleteMany({ where: { id: { in: memberships.map(({ workspaceId }) => workspaceId) } } });
      await prisma.user.deleteMany({ where: { id: { in: users.map(({ id }) => id) } } });
    }
    if (viewportKeys.length) {
      await prisma.viewport.deleteMany({ where: { key: { in: viewportKeys } } });
      viewportKeys.length = 0;
    }
    emails.length = 0;
  });
  afterAll(async () => { await app?.close(); });

  it("returns empty analytics for a new user and correct sample-based values for partial history", async () => {
    const registered = await register();
    const cookie = cookieFrom(registered);
    const empty = await get("/analytics/dashboard?range=7d", cookie);
    expect(empty.status).toBe(200);
    expect(empty.body.summary).toMatchObject({ totalWebsites: 0, activelyMonitoredWebsites: 0, onlineWebsites: 0, offlineWebsites: 0, unknownWebsites: 0, averageResponseTimeMs: null, overallUptimePercent: null, uptimeSamples: 0 });
    expect(empty.body.charts.uptimeHistory.some((point: { uptimePercent: number | null }) => point.uptimePercent !== null)).toBe(false);
    expect((await get("/analytics/websites?range=7d", cookie)).body).toMatchObject({ websites: [], total: 0, pageCount: 0 });

    const user = await prisma.user.findUniqueOrThrow({ where: { email: registered.body.user.email }, select: { id: true } });
    const membership = await prisma.workspaceMembership.findFirstOrThrow({ where: { userId: user.id, role: "OWNER" }, select: { workspaceId: true } });
    const host = `analytics-${randomUUID().slice(0, 8)}.example.test`;
    const website = await prisma.website.create({ data: { workspaceId: membership.workspaceId, name: "Analytics fixture", rootUrl: `https://${host}/`, normalizedHost: host, domainMonitoringEnabled: true, certificateMonitoringEnabled: true } });
    const page = await prisma.websitePage.create({ data: { websiteId: website.id, name: "Home", url: website.rootUrl, normalizedUrl: website.rootUrl } });
    await prisma.monitorConfig.create({ data: { websitePageId: page.id, captureConfigHash: "0".repeat(64) } });
    const now = new Date();
    const successfulAt = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    const failedAt = new Date(now.getTime() - 60 * 60 * 1000);
    const maintenanceAt = new Date(now.getTime() - 30 * 60 * 1000);
    await prisma.uptimeCheck.createMany({ data: [
      { websiteId: website.id, websitePageId: page.id, status: "SUCCESS", httpStatusCode: 200, responseTimeMs: 120, checkedAt: successfulAt },
      { websiteId: website.id, websitePageId: page.id, status: "FAILURE", httpStatusCode: 500, responseTimeMs: 240, errorCode: "HTTP_STATUS", checkedAt: failedAt },
      { websiteId: website.id, websitePageId: page.id, status: "MAINTENANCE", checkedAt: maintenanceAt },
      { websiteId: website.id, websitePageId: page.id, status: "SUCCESS", httpStatusCode: 200, responseTimeMs: 999, checkedAt: new Date(now.getTime() + 60 * 60 * 1000) },
    ] });
    const domainExpiry = new Date(now.getTime() + 20 * 24 * 60 * 60 * 1000);
    const certificateExpiry = new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000);
    const nextScheduledAt = new Date(now.getTime() + 30 * 60 * 1000);
    await prisma.monitoringSchedule.create({ data: {
      scheduleKey: `analytics:${website.id}:uptime`,
      type: "UPTIME",
      queueName: "uptime",
      workspaceId: membership.workspaceId,
      websiteId: website.id,
      websitePageId: page.id,
      intervalMinutes: 5,
      configurationHash: "1".repeat(64),
      captureConfig: {},
      nextRunAt: nextScheduledAt,
    } });
    await prisma.domainCheck.create({ data: { websiteId: website.id, domain: host, lookupSource: "RDAP", status: "SUCCESS", expiresAt: domainExpiry, checkedAt: now } });
    await prisma.certificateCheck.create({ data: { websiteId: website.id, hostname: host, status: "VALID", verified: true, notAfter: certificateExpiry, checkedAt: now } });
    const viewportKey = `analytics-${randomUUID()}`;
    viewportKeys.push(viewportKey);
    const viewport = await prisma.viewport.create({ data: { key: viewportKey, name: "Analytics viewport", width: 1280, height: 720, isBuiltIn: false } });
    async function createScreenshot(purpose: "BASELINE" | "ORDINARY") {
      return prisma.screenshot.create({ data: {
        websiteId: website.id,
        websitePageId: page.id,
        viewportId: viewport.id,
        storageKey: `analytics-fixture/${randomUUID()}.png`,
        purpose,
        sha256: "a".repeat(64),
        byteSize: 128,
        width: viewport.width,
        height: viewport.height,
        capturedAt: now,
      } });
    }
    const activeScreenshot = await createScreenshot("BASELINE");
    const actualScreenshot = await createScreenshot("ORDINARY");
    const pendingScreenshot = await createScreenshot("BASELINE");
    const activeBaseline = await prisma.baseline.create({ data: { websitePageId: page.id, viewportId: viewport.id, screenshotId: activeScreenshot.id, captureConfigHash: "0".repeat(64), version: 1, status: "ACTIVE", approvedAt: successfulAt } });
    await prisma.baseline.create({ data: { websitePageId: page.id, viewportId: viewport.id, screenshotId: pendingScreenshot.id, previousBaselineId: activeBaseline.id, captureConfigHash: "0".repeat(64), version: 2, status: "PENDING" } });
    await prisma.visualComparison.create({ data: {
      websiteId: website.id,
      websitePageId: page.id,
      viewportId: viewport.id,
      baselineId: activeBaseline.id,
      actualScreenshotId: actualScreenshot.id,
      result: "CHANGED",
      reviewStatus: "PENDING",
      changePercentage: 2.5,
      completedAt: now,
    } });
    const resolvedAt = new Date(now.getTime() - 10 * 60 * 1000);
    await prisma.incident.create({ data: {
      workspaceId: membership.workspaceId,
      websiteId: website.id,
      type: "WEBSITE_DOWN",
      dedupeKey: `analytics:${website.id}:resolved`,
      status: "RESOLVED",
      title: "Previous outage recovered",
      detectedAt: resolvedAt,
      lastDetectedAt: resolvedAt,
      resolvedAt,
    } });
    await prisma.website.create({ data: { workspaceId: membership.workspaceId, name: "No checks yet", rootUrl: "https://unknown.analytics.example/", normalizedHost: "unknown.analytics.example" } });
    const pausedWebsite = await prisma.website.create({ data: { workspaceId: membership.workspaceId, name: "Paused site", rootUrl: "https://paused.analytics.example/", normalizedHost: "paused.analytics.example", status: "PAUSED" } });
    await prisma.website.create({ data: { workspaceId: membership.workspaceId, name: "Archived site", rootUrl: "https://archived.analytics.example/", normalizedHost: "archived.analytics.example", status: "ARCHIVED" } });

    const dashboard = await get("/analytics/dashboard?range=7d", cookie);
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.summary).toMatchObject({ totalWebsites: 4, activelyMonitoredWebsites: 1, onlineWebsites: 0, offlineWebsites: 1, unknownWebsites: 1, openIncidents: 0, pendingVisualChanges: 1, domainsExpiringSoon: 1, sslCertificatesExpiringSoon: 1, averageResponseTimeMs: 180, overallUptimePercent: 50, uptimeSamples: 2 });
    expect(dashboard.body.charts.visualChangeTrend.some((point: { changePercent: number | null }) => point.changePercent === 2.5)).toBe(true);
    expect(dashboard.body.activity.pendingBaselines).toEqual(expect.arrayContaining([expect.objectContaining({ version: 2, viewport: "Analytics viewport" })]));
    expect(dashboard.body.activity.incidents).toEqual(expect.arrayContaining([expect.objectContaining({ title: "Previous outage recovered", status: "RESOLVED" })]));
    const websiteRows = await get("/analytics/websites?range=7d&status=DOWN&sortBy=uptime&sortOrder=desc", cookie);
    expect(websiteRows.status).toBe(200);
    expect(websiteRows.body).toMatchObject({ total: 1, websites: [expect.objectContaining({ id: website.id, currentStatus: "DOWN", uptimePercent: 50, latestResponseTimeMs: 240, latestVisualChangePercent: 2.5 })] });
    expect(new Date(websiteRows.body.websites[0].domainExpiresAt).getTime()).toBe(domainExpiry.getTime());
    expect(new Date(websiteRows.body.websites[0].sslExpiresAt).getTime()).toBe(certificateExpiry.getTime());
    expect(new Date(websiteRows.body.websites[0].lastCheckAt).getTime()).toBe(now.getTime());
    expect(new Date(websiteRows.body.websites[0].nextScheduledAt).getTime()).toBe(nextScheduledAt.getTime());
    const searched = await get(`/analytics/websites?search=Analytics%20fixture&range=7d&pageSize=1`, cookie);
    expect(searched.body).toMatchObject({ total: 1, websites: [expect.objectContaining({ id: website.id })] });
    const beyondLastPage = await get(`/analytics/websites?range=7d&page=5&pageSize=1`, cookie);
    expect(beyondLastPage.body).toMatchObject({ websites: [], total: 4, page: 5, pageCount: 4 });
    const paused = await get("/analytics/websites?status=PAUSED", cookie);
    expect(paused.body.websites).toEqual([expect.objectContaining({ name: "Paused site", currentStatus: "PAUSED" })]);
    const detail = await get(`/analytics/websites/${website.id}?range=7d`, cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.website).toMatchObject({ id: website.id, currentStatus: "DOWN", uptimePercent: 50 });
    expect(detail.body.charts.uptimeHistory.some((point: { uptimePercent: number | null; samples: number }) => point.uptimePercent === 50 && point.samples === 2)).toBe(true);
    expect((await get(`/analytics/websites/${randomUUID()}?range=7d`, cookie)).status).toBe(404);
    expect((await get("/analytics/dashboard?range=1y", cookie)).status).toBe(400);
  });

  it("keeps analytics scoped to workspace membership", async () => {
    const owner = await register();
    const outsider = await register();
    const ownerUser = await prisma.user.findUniqueOrThrow({ where: { email: owner.body.user.email }, select: { id: true } });
    const membership = await prisma.workspaceMembership.findFirstOrThrow({ where: { userId: ownerUser.id, role: "OWNER" }, select: { workspaceId: true } });
    await prisma.website.create({ data: { workspaceId: membership.workspaceId, name: "Private fixture", rootUrl: "https://private.analytics.example/", normalizedHost: "private.analytics.example" } });
    expect((await get("/analytics/dashboard", cookieFrom(outsider))).body.summary.totalWebsites).toBe(0);
    expect((await get("/analytics/websites", cookieFrom(outsider))).body.total).toBe(0);
    expect((await get("/analytics/dashboard")).status).toBe(401);
  });

  async function register(): Promise<Response> {
    const email = `analytics-${randomUUID()}@example.test`;
    emails.push(email);
    return request(app.getHttpServer()).post("/api/v1/auth/register").set("Origin", trustedOrigin).send({ displayName: "Analytics Test", email, password: validPassword, confirmPassword: validPassword, termsAccepted: true });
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
