import { Test, type TestingModule } from "@nestjs/testing";
import { raw } from "express";
import { VISUAL_CAPTURE_QUEUE } from "@sitesentinel/shared-types";
import { signInternalRequest } from "@sitesentinel/monitoring";
import { PRIVATE_OBJECT_STORAGE } from "../../src/storage/storage.constants";
import { PrivateS3ObjectStorage } from "@sitesentinel/storage";
import { generatedPng } from "../../../../packages/storage/test/png-fixture";
import { PrismaService, WebsiteStatus } from "@sitesentinel/database";
import { assertUrlWithinAuthorizedScope, parsePublicHttpUrl } from "@sitesentinel/monitoring";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import request, { type Response } from "supertest";
import { AppModule } from "../../src/app.module";
import { OutboundUrlSecurityService } from "../../src/security/outbound-url-security.service";
import { MailService } from "../../src/mail/mail.service";
import { VisualCaptureQueueService } from "../../src/visual-captures/visual-capture-queue.service";

const trustedOrigin = "http://localhost:3000";
const validPassword = "Correct!Horse42";
const mailMock = { sendPasswordReset: jest.fn<Promise<void>, [string, string, string]>(), logResetDeliveryFailure: jest.fn() };

describe("website management and configuration (integration)", () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  const createdEmails: string[] = [];
  const queuedJobIds: string[] = [];
  const objectKeys: string[] = [];
  let visualQueue: VisualCaptureQueueService;
  let storage: PrivateS3ObjectStorage;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService).useValue(mailMock)
      .overrideProvider(OutboundUrlSecurityService).useValue({
        validate: async (input: string) => {
          const url = parsePublicHttpUrl(input);
          const family = url.hostname.includes(":") ? 6 : 4;
          const literal = family === 6 || /^\d/.test(url.hostname);
          return {
            url,
            hostname: url.hostname,
            port: Number(url.port || (url.protocol === "https:" ? 443 : 80)),
            addresses: literal ? [{ address: url.hostname, family }] : [{ address: "8.8.8.8", family: 4 }],
          };
        },
        assertWithinWebsiteScope: assertUrlWithinAuthorizedScope,
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.enableCors({ origin: trustedOrigin, credentials: true });
    app.use("/api/v1/internal/worker/visual-captures", raw({ type: "application/octet-stream", limit: "21mb" }));
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    prisma = moduleRef.get(PrismaService);
    visualQueue = moduleRef.get(VisualCaptureQueueService);
    storage = moduleRef.get(PRIVATE_OBJECT_STORAGE);
    await app.init();
    await Promise.all([
      prisma.viewport.upsert({ where: { key: "desktop-default" }, update: { isBuiltIn: true }, create: { key: "desktop-default", name: "Desktop", width: 1440, height: 900, isBuiltIn: true } }),
      prisma.viewport.upsert({ where: { key: "tablet-default" }, update: { isBuiltIn: true }, create: { key: "tablet-default", name: "Tablet", width: 768, height: 1024, isMobile: true, hasTouch: true, isBuiltIn: true } }),
      prisma.viewport.upsert({ where: { key: "mobile-default" }, update: { isBuiltIn: true }, create: { key: "mobile-default", name: "Mobile", width: 390, height: 844, isMobile: true, hasTouch: true, isBuiltIn: true } }),
    ]);
  });

  afterEach(async () => {
    await Promise.all(queuedJobIds.splice(0).map((id) => visualQueue.removePendingJob(id)));
    await Promise.all(objectKeys.splice(0).map((key) => storage.deleteObject(key)));
    const users = createdEmails.length ? await prisma.user.findMany({ where: { email: { in: createdEmails } }, select: { id: true } }) : [];
    if (users.length) {
      const memberships = await prisma.workspaceMembership.findMany({ where: { userId: { in: users.map(({ id }) => id) } }, select: { workspaceId: true } });
      if (memberships.length) await prisma.workspace.deleteMany({ where: { id: { in: memberships.map(({ workspaceId }) => workspaceId) } } });
      await prisma.user.deleteMany({ where: { id: { in: users.map(({ id }) => id) } } });
    }
    createdEmails.length = 0;
  });

  afterAll(async () => { if (app) await app.close(); });

  it("creates, searches, filters, pauses, resumes and deletes a website with persisted per-page settings", async () => {
    const signedUp = await register();
    const cookie = cookieFrom(signedUp);
    expect((await get("/websites")).status).toBe(401);
    const viewports = (await get("/viewports", cookie)).body.viewports as Array<{ id: string; key: string }>;
    const desktop = viewports.find(({ key }) => key === "desktop-default")!;
    const tablet = viewports.find(({ key }) => key === "tablet-default")!;
    const created = await post("/websites", {
      name: "Storefront",
      rootUrl: "https://shop.integration.example.com/app",
      description: "Public storefront that we operate.",
      authorizationAcknowledged: true,
      authorizationReference: "Operations authorization record 42",
      pages: [{
        name: "Home",
        url: "https://shop.integration.example.com/app",
        configuration: {
          visualEnabled: true,
          visualIntervalMinutes: 30,
          uptimeEnabled: true,
          uptimeIntervalMinutes: 5,
          keywordEnabled: true,
          keywordIntervalMinutes: 10,
          expectedKeywords: ["Available now"],
          viewportIds: [desktop.id, tablet.id],
          fullPage: false,
          pixelThreshold: 0.1,
          visualAlertPercent: 0.5,
          readinessSelector: "main",
          consentBannerSelectors: ["#cookie-notice"],
          ignoreSelectors: [".rotating-offer"],
        },
      }],
    }, cookie);
    expect(created.status).toBe(201);
    const websiteId = created.body.website.id as string;
    const createdWebsite = await prisma.website.findUniqueOrThrow({ where: { id: websiteId } });
    expect(createdWebsite).toMatchObject({
      status: WebsiteStatus.ACTIVE,
      normalizedHost: "shop.integration.example.com",
      domainIntervalMinutes: 1440,
      certificateIntervalMinutes: 1440,
      authorizationAcknowledgedAt: expect.any(Date),
      authorizationRecord: expect.stringContaining("Operations authorization record 42"),
    });
    const detail = await get(`/websites/${websiteId}`, cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.website.pages).toHaveLength(1);
    const clearedDescription = await patch(`/websites/${websiteId}`, { description: null }, cookie);
    expect(clearedDescription.status).toBe(200);
    expect(clearedDescription.body.website.description).toBeNull();
    const page = detail.body.website.pages[0];
    expect(page.monitorConfig).toMatchObject({
      visualEnabled: true,
      visualIntervalMinutes: 30,
      uptimeEnabled: true,
      keywordEnabled: true,
      keywordIntervalMinutes: 10,
      pixelThreshold: 0.1,
      diffThreshold: 0.005,
      readinessSelector: "main",
      consentBannerSelectors: ["#cookie-notice"],
      requiredKeywords: ["Available now"],
    });
    expect(page.monitorConfig.viewports).toHaveLength(2);
    expect(page.ignoreRegions[0].selector).toBe(".rotating-offer");
    const reconfigured = await put(`/websites/${websiteId}/pages/${page.id}/configuration`, {
      visualEnabled: false,
      visualIntervalMinutes: 180,
      uptimeEnabled: true,
      uptimeIntervalMinutes: 1,
      keywordEnabled: true,
      keywordIntervalMinutes: 10,
      fullPage: true,
      pixelThreshold: 0.2,
      visualAlertPercent: 1.25,
      readinessSelector: "#content",
      expectedKeywords: ["Limited offer"],
      viewportIds: [desktop.id],
      ignoreSelectors: [".campaign-banner"],
      notifyVisualChanges: false,
    }, cookie);
    expect(reconfigured.status).toBe(200);
    expect(reconfigured.body.configuration).toMatchObject({
      visualEnabled: false,
      visualIntervalMinutes: 180,
      uptimeIntervalMinutes: 1,
      keywordEnabled: true,
      visualAlertPercent: 1.25,
      requiredKeywords: ["Limited offer"],
      ignoreSelectors: [".campaign-banner"],
    });
    expect(reconfigured.body.configuration.viewports).toHaveLength(1);

    const monitoring = await patch(`/websites/${websiteId}/monitoring-settings`, {
      domainMonitoringEnabled: true,
      certificateMonitoringEnabled: true,
      monitoringTimezone: "Asia/Karachi",
      domainIntervalMinutes: 1440,
      certificateIntervalMinutes: 1440,
    }, cookie);
    expect(monitoring.status).toBe(200);
    expect((await prisma.website.findUniqueOrThrow({ where: { id: websiteId } })).monitoringTimezone).toBe("Asia/Karachi");

    const paused = await patch(`/websites/${websiteId}`, { monitoringEnabled: false }, cookie);
    expect(paused.body.website.status).toBe(WebsiteStatus.PAUSED);
    const filtered = await get("/websites?search=storefront&status=PAUSED&page=1&pageSize=1", cookie);
    expect(filtered.body).toMatchObject({ total: 1, page: 1, pageSize: 1 });
    expect(filtered.body.websites[0].id).toBe(websiteId);
    const resumed = await patch(`/websites/${websiteId}`, { monitoringEnabled: true }, cookie);
    expect(resumed.body.website.monitoringEnabled).toBe(true);

    const addedPage = await post(`/websites/${websiteId}/pages`, {
      name: "Pricing",
      url: "https://shop.integration.example.com/app/pricing",
    }, cookie);
    expect(addedPage.status).toBe(201);
    expect((await patch(`/websites/${websiteId}/pages/${addedPage.body.page.id}`, { enabled: false }, cookie)).body.page.enabled).toBe(false);
    expect((await request(app.getHttpServer()).delete(`/api/v1/websites/${websiteId}/pages/${addedPage.body.page.id}`).set("Origin", trustedOrigin).set("Cookie", cookie)).status).toBe(200);

    expect((await request(app.getHttpServer()).delete(`/api/v1/websites/${websiteId}`).set("Origin", trustedOrigin).set("Cookie", cookie)).status).toBe(200);
    expect(await prisma.website.findUnique({ where: { id: websiteId } })).toBeNull();
  });

  it("queues an authorized manual visual check, stores capture configuration and scopes history", async () => {
    const cookie = cookieFrom(await register());
    const viewports = (await get("/viewports", cookie)).body.viewports as Array<{ id: string; key: string }>;
    const desktop = viewports.find(({ key }) => key === "desktop-default")!;
    const created = await post("/websites", {
      name: "Capture fixture",
      rootUrl: "https://capture.integration.example.com/app",
      authorizationAcknowledged: true,
      authorizationReference: "Signed operating authorization",
      monitoringTimezone: "Asia/Karachi",
      pages: [{
        name: "Landing",
        url: "https://capture.integration.example.com/app",
        configuration: { visualEnabled: true, fullPage: false, viewportIds: [desktop.id], ignoreSelectors: [".live-timer"], consentBannerSelectors: ["#consent"] },
      }],
    }, cookie);
    const websiteId = created.body.website.id as string;
    const pageId = created.body.website.pages[0].id as string;
    expect((await post(`/websites/${websiteId}/pages/${pageId}/visual-checks`, {}, undefined)).status).toBe(401);
    expect((await post(`/websites/${websiteId}/pages/${pageId}/visual-checks`, { viewportIds: ["00000000-0000-4000-8000-000000000001"] }, cookie)).status).toBe(400);

    const queued = await post(`/websites/${websiteId}/pages/${pageId}/visual-checks`, { viewportIds: [desktop.id] }, cookie);
    expect(queued.status).toBe(202);
    const jobId = queued.body.jobId as string;
    queuedJobIds.push(jobId);
    expect(queued.body).toMatchObject({ status: "QUEUED", maxAttempts: 3 });
    const persisted = await prisma.monitoringJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(persisted).toMatchObject({ queueName: VISUAL_CAPTURE_QUEUE, requestedById: expect.any(String), status: "QUEUED", attemptCount: 0 });
    expect(persisted.captureConfig).toMatchObject({ timezoneId: "Asia/Karachi", fullPage: false, pixelThreshold: 0.1, alertThresholdPercent: 0.5, dynamicMaskSelectors: [".live-timer"], consentBannerSelectors: ["#consent"] });
    expect(await (await get(`/websites/${websiteId}/pages/${pageId}/visual-checks`, cookie)).body.jobs).toHaveLength(1);
    expect((await post(`/websites/${websiteId}/pages/${pageId}/visual-checks`, {}, cookie)).status).toBe(409);
    const otherUser = cookieFrom(await register());
    expect((await get(`/websites/${websiteId}/pages/${pageId}/visual-checks`, otherUser)).status).toBe(404);

    await prisma.monitoringJob.update({ where: { id: jobId }, data: { status: "ACTIVE" } });
    const png = generatedPng(100, 50);
    const metadataText = Buffer.from(JSON.stringify({ width: 100, height: 50, durationMs: 322, capturedAt: new Date().toISOString(), finalUrl: "https://capture.integration.example.com/app", responseStatus: 200, maskedRegions: [[12, 12, 20, 10]] }), "utf8").toString("base64url");
    const path = `/api/v1/internal/worker/visual-captures/${jobId}/screenshots/${desktop.id}`;
    const signedBody = Buffer.concat([Buffer.from(metadataText, "utf8"), Buffer.from("\n"), png]);
    const timestamp = String(Date.now());
    const nonce = crypto.randomUUID();
    const signature = signInternalRequest(process.env.WORKER_INTERNAL_TOKEN!, { method: "POST", path, timestamp, nonce, body: signedBody });
    const unauthorized = await request(app.getHttpServer()).post(path).set("Origin", trustedOrigin).set("Content-Type", "application/octet-stream").send(png).expect(401);
    expect(unauthorized.body.message).toContain("internal worker");
    const stored = await request(app.getHttpServer()).post(path)
      .set("Origin", trustedOrigin)
      .set("Content-Type", "application/octet-stream")
      .set("x-sitesentinel-capture-metadata", metadataText)
      .set("x-sitesentinel-timestamp", timestamp)
      .set("x-sitesentinel-nonce", nonce)
      .set("x-sitesentinel-signature", signature)
      .send(png)
      .expect(201);
    expect(stored.body.screenshot).toMatchObject({ width: 100, height: 50, byteSize: String(png.length) });
    const screenshot = await prisma.screenshot.findUniqueOrThrow({ where: { id: stored.body.screenshot.id } });
    expect(screenshot.maskedRegions).toEqual([[12, 12, 20, 10]]);
    objectKeys.push(screenshot.storageKey);
    const history = await get(`/websites/${websiteId}/pages/${pageId}/visual-checks`, cookie);
    expect(history.body.jobs[0].screenshots[0]).toMatchObject({ id: screenshot.id, width: 100, height: 50 });
    expect(history.body.jobs[0].screenshots[0].byteSize).toBe(String(png.length));

    const captureConfig = persisted.captureConfig as { captureConfigHash: string };
    const baseline = await prisma.baseline.create({ data: {
      websitePageId: pageId,
      viewportId: desktop.id,
      screenshotId: screenshot.id,
      captureConfigHash: captureConfig.captureConfigHash,
      version: 1,
      status: "APPROVED",
      approvedAt: new Date(),
    } });
    const imagePath = `/api/v1/internal/worker/visual-captures/${jobId}/screenshots/${desktop.id}/baseline/${screenshot.id}/input`;
    const imageTimestamp = String(Date.now());
    const imageNonce = crypto.randomUUID();
    const imageSignature = signInternalRequest(process.env.WORKER_INTERNAL_TOKEN!, { method: "GET", path: imagePath, timestamp: imageTimestamp, nonce: imageNonce, body: Buffer.from("\n") });
    const baselineImage = await request(app.getHttpServer()).get(imagePath)
      .set("Origin", trustedOrigin)
      .set("x-sitesentinel-timestamp", imageTimestamp)
      .set("x-sitesentinel-nonce", imageNonce)
      .set("x-sitesentinel-signature", imageSignature)
      .expect(200);
    expect(baselineImage.headers["content-type"]).toContain("image/png");
    expect(Buffer.from(baselineImage.body).equals(png)).toBe(true);

    const comparisonId = "a0000000-0000-4000-8000-000000000001";
    const artifactPath = `/api/v1/internal/worker/visual-captures/${jobId}/screenshots/${screenshot.id}/${desktop.id}/artifacts/${comparisonId}/difference`;
    const artifactTimestamp = String(Date.now());
    const artifactNonce = crypto.randomUUID();
    const artifactSignature = signInternalRequest(process.env.WORKER_INTERNAL_TOKEN!, { method: "POST", path: artifactPath, timestamp: artifactTimestamp, nonce: artifactNonce, body: Buffer.concat([Buffer.from("\n"), png]) });
    const artifact = await request(app.getHttpServer()).post(artifactPath)
      .set("Origin", trustedOrigin)
      .set("Content-Type", "application/octet-stream")
      .set("x-sitesentinel-timestamp", artifactTimestamp)
      .set("x-sitesentinel-nonce", artifactNonce)
      .set("x-sitesentinel-signature", artifactSignature)
      .send(png)
      .expect(201);
    const persistedArtifact = await prisma.screenshot.findUniqueOrThrow({ where: { id: artifact.body.screenshot.id } });
    objectKeys.push(persistedArtifact.storageKey);
    expect(persistedArtifact).toMatchObject({ purpose: "DIFFERENCE", websitePageId: pageId, viewportId: desktop.id, monitoringJobId: null, width: 100, height: 50 });
    await prisma.visualComparison.create({ data: {
      websiteId,
      websitePageId: pageId,
      viewportId: desktop.id,
      monitoringJobId: jobId,
      baselineId: baseline.id,
      actualScreenshotId: screenshot.id,
      diffScreenshotId: persistedArtifact.id,
      result: "CHANGED",
      totalPixels: 5_000n,
      comparedPixels: 5_000n,
      ignoredPixels: 0n,
      changedPixels: 50n,
      changedRatio: 0.01,
      changePercentage: 1,
      pixelThreshold: 0.1,
      alertThresholdPercent: 0.5,
      comparisonDurationMs: 8,
      boundingBoxes: [{ x: 8, y: 8, width: 16, height: 16 }],
      boundingBoxesTruncated: false,
      summary: { result: "CHANGED", thresholdExceeded: true },
    } });
    const comparisonHistory = await get(`/websites/${websiteId}/pages/${pageId}/visual-checks`, cookie);
    expect(comparisonHistory.body.jobs[0].comparisons[0]).toMatchObject({
      baselineId: baseline.id,
      actualScreenshotId: screenshot.id,
      diffScreenshotId: persistedArtifact.id,
      result: "CHANGED",
      totalPixels: "5000",
      comparedPixels: "5000",
      changedPixels: "50",
      changePercentage: 1,
      pixelThreshold: 0.1,
      alertThresholdPercent: 0.5,
      boundingBoxes: [{ x: 8, y: 8, width: 16, height: 16 }],
    });
  });

  it("prevents cross-user website access and enforces write roles", async () => {
    const first = await register();
    const second = await register();
    const firstCookie = cookieFrom(first);
    const secondCookie = cookieFrom(second);
    const created = await post("/websites", {
      name: "Authorized Site",
      rootUrl: "https://owned.integration.example.com",
      authorizationAcknowledged: true,
    }, firstCookie);
    const id = created.body.website.id as string;
    expect((await get(`/websites/${id}`, secondCookie)).status).toBe(404);
    expect((await patch(`/websites/${id}`, { name: "Attempted change" }, secondCookie)).status).toBe(404);
    expect((await request(app.getHttpServer()).delete(`/api/v1/websites/${id}`).set("Origin", trustedOrigin).set("Cookie", secondCookie)).status).toBe(404);
    const workspaceId = (await prisma.website.findUniqueOrThrow({ where: { id } })).workspaceId;
    const viewerSignup = await register();
    const viewerCookie = cookieFrom(viewerSignup);
    const viewer = viewerSignup.body.user as { id: string };
    await prisma.workspaceMembership.create({ data: { workspaceId, userId: viewer.id, role: "VIEWER" } });
    expect((await get(`/websites/${id}`, viewerCookie)).status).toBe(200);
    expect((await patch(`/websites/${id}`, { name: "Viewer edit" }, viewerCookie)).status).toBe(403);
  });

  it("rejects invalid authorization, unsafe URLs, out-of-scope pages and unsupported intervals", async () => {
    const cookie = cookieFrom(await register());
    expect((await post("/websites", { name: "No consent", rootUrl: "https://valid.integration.example.com", authorizationAcknowledged: false }, cookie)).status).toBe(400);
    expect((await post("/websites", { name: "Private", rootUrl: "http://127.0.0.1", authorizationAcknowledged: true }, cookie)).status).toBe(400);
    expect((await post("/websites", {
      name: "Scope test",
      rootUrl: "https://scope.integration.example.com/app",
      authorizationAcknowledged: true,
      pages: [{ name: "Outside", url: "https://scope.integration.example.com/application" }],
    }, cookie)).status).toBe(400);
    const created = await post("/websites", {
      name: "Interval test",
      rootUrl: "https://interval.integration.example.com",
      authorizationAcknowledged: true,
      pages: [{ name: "Home", url: "https://interval.integration.example.com", configuration: { visualIntervalMinutes: 20 } }],
    }, cookie);
    expect(created.status).toBe(400);
  });

  it("persists a maintenance window and rejects invalid period or timezone", async () => {
    const cookie = cookieFrom(await register());
    const created = await post("/websites", { name: "Window site", rootUrl: "https://window.integration.example.com", authorizationAcknowledged: true }, cookie);
    const websiteId = created.body.website.id as string;
    const window = await post(`/websites/${websiteId}/maintenance-windows`, {
      name: "Planned maintenance",
      startsAt: "2027-01-02T22:00:00.000Z",
      endsAt: "2027-01-02T23:00:00.000Z",
      timezone: "Asia/Karachi",
    }, cookie);
    expect(window.status).toBe(201);
    expect(window.body.maintenanceWindow.timezone).toBe("Asia/Karachi");
    expect((await patch(`/websites/${websiteId}/maintenance-windows/${window.body.maintenanceWindow.id}`, { enabled: false }, cookie)).body.maintenanceWindow.enabled).toBe(false);
    const deleted = await request(app.getHttpServer())
      .delete(`/api/v1/websites/${websiteId}/maintenance-windows/${window.body.maintenanceWindow.id}`)
      .set("Origin", trustedOrigin)
      .set("Cookie", cookie)
      .expect(200);
    expect(deleted.body).toEqual({ status: "deleted" });
    expect(await prisma.maintenanceWindow.findUnique({ where: { id: window.body.maintenanceWindow.id } })).toBeNull();
    expect((await post(`/websites/${websiteId}/maintenance-windows`, {
      name: "Invalid window", startsAt: "2027-01-02T23:00:00.000Z", endsAt: "2027-01-02T22:00:00.000Z", timezone: "Mars/Olympus",
    }, cookie)).status).toBe(400);
  });

  it("creates safe custom viewport dimensions and reuses identical presets", async () => {
    const cookie = cookieFrom(await register());
    const created = await post("/viewports/custom", { name: "Large desktop", width: 1920, height: 1080 }, cookie);
    expect(created.status).toBe(201);
    expect(created.body.viewport).toMatchObject({ width: 1920, height: 1080, isBuiltIn: false });
    const reused = await post("/viewports/custom", { name: "Large desktop revised", width: 1920, height: 1080 }, cookie);
    expect(reused.body.viewport.id).toBe(created.body.viewport.id);
    expect((await post("/viewports/custom", { name: "Excessive area", width: 2560, height: 4000 }, cookie)).status).toBe(400);
    expect((await post("/viewports/custom", { name: "Too narrow", width: 200, height: 800 }, cookie)).status).toBe(400);
    expect((await post("/viewports/custom", { name: "Scaled excess", width: 1000, height: 800, deviceScaleFactor: 3 }, cookie)).status).toBe(400);
  });

  it("requires fresh authorization when changing the website scope and preserves same-host site paths", async () => {
    const cookie = cookieFrom(await register());
    const created = await post("/websites", {
      name: "Scoped application",
      rootUrl: "https://paths.integration.example.com/app",
      authorizationAcknowledged: true,
      pages: [{ name: "Reports", url: "https://paths.integration.example.com/app/reports" }],
    }, cookie);
    const websiteId = created.body.website.id as string;
    expect((await patch(`/websites/${websiteId}`, { rootUrl: "https://paths.integration.example.com/other" }, cookie)).status).toBe(400);
    const changed = await patch(`/websites/${websiteId}`, {
      rootUrl: "https://paths.integration.example.com/app/reports",
      authorizationAcknowledged: true,
    }, cookie);
    expect(changed.status).toBe(200);
    expect(changed.body.website.rootUrl).toBe("https://paths.integration.example.com/app/reports");
  });

  function uniqueEmail(): string {
    const email = `phase4-${crypto.randomUUID()}@example.test`;
    createdEmails.push(email);
    return email;
  }

  function register() {
    const email = uniqueEmail();
    return post("/auth/register", { displayName: "Phase Four", email, password: validPassword, confirmPassword: validPassword, termsAccepted: true });
  }

  function post(path: string, body: Record<string, unknown>, cookie?: string): Promise<Response> {
    let call = request(app.getHttpServer()).post(`/api/v1${path}`).set("Origin", trustedOrigin).send(body);
    if (cookie) call = call.set("Cookie", cookie);
    return call;
  }

  function patch(path: string, body: Record<string, unknown>, cookie?: string): Promise<Response> {
    let call = request(app.getHttpServer()).patch(`/api/v1${path}`).set("Origin", trustedOrigin).send(body);
    if (cookie) call = call.set("Cookie", cookie);
    return call;
  }

  function put(path: string, body: Record<string, unknown>, cookie?: string): Promise<Response> {
    let call = request(app.getHttpServer()).put(`/api/v1${path}`).set("Origin", trustedOrigin).send(body);
    if (cookie) call = call.set("Cookie", cookie);
    return call;
  }

  function get(path: string, cookie?: string): Promise<Response> {
    let call = request(app.getHttpServer()).get(`/api/v1${path}`);
    if (cookie) call = call.set("Cookie", cookie);
    return call;
  }
});

function cookieFrom(response: Response): string {
  const header = response.headers["set-cookie"];
  const cookie = Array.isArray(header) ? header[0] : header;
  if (!cookie) throw new Error("Expected the API to set a session cookie.");
  return cookie.split(";")[0]!;
}
