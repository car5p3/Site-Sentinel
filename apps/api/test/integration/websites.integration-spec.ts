import { Test, type TestingModule } from "@nestjs/testing";
import { raw } from "express";
import { CERTIFICATE_MONITORING_QUEUE, UPTIME_CHECK_QUEUE, VISUAL_CAPTURE_QUEUE } from "@sitesentinel/shared-types";
import { signInternalRequest } from "@sitesentinel/monitoring";
import { PRIVATE_OBJECT_STORAGE } from "../../src/storage/storage.constants";
import { PrivateS3ObjectStorage } from "@sitesentinel/storage";
import { generatedPng } from "../../../../packages/storage/test/png-fixture";
import { CheckStatus, IncidentStatus, IncidentType, PrismaService, WebsiteStatus } from "@sitesentinel/database";
import { assertUrlWithinAuthorizedScope, parsePublicHttpUrl } from "@sitesentinel/monitoring";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import request, { type Response } from "supertest";
import { AppModule } from "../../src/app.module";
import { OutboundUrlSecurityService } from "../../src/security/outbound-url-security.service";
import { MailService } from "../../src/mail/mail.service";
import { VisualCaptureQueueService } from "../../src/visual-captures/visual-capture-queue.service";
import { UptimeQueueService } from "../../src/uptime/uptime-queue.service";
import { DomainQueueService } from "../../src/domain-expiration/domain-queue.service";
import { CertificateQueueService } from "../../src/certificates/certificate-queue.service";
import { ScreenshotStorageService } from "../../src/storage/storage.service";
import type { AuthenticatedUser } from "../../src/auth/auth.types";

const trustedOrigin = "http://localhost:3000";
const validPassword = "Correct!Horse42";
const mailMock = { sendPasswordReset: jest.fn<Promise<void>, [string, string, string]>(), logResetDeliveryFailure: jest.fn() };
const uptimeQueueMock = { enqueue: jest.fn<Promise<void>, [string]>() };
const domainQueueMock = { enqueue: jest.fn<Promise<void>, [string]>() };
const certificateQueueMock = { enqueue: jest.fn<Promise<void>, [string]>() };

describe("website management and configuration (integration)", () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  const createdEmails: string[] = [];
  const queuedJobIds: string[] = [];
  const objectKeys: string[] = [];
  let visualQueue: VisualCaptureQueueService;
  let storage: PrivateS3ObjectStorage;
  let screenshotStorage: ScreenshotStorageService;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService).useValue(mailMock)
      .overrideProvider(UptimeQueueService).useValue(uptimeQueueMock)
      .overrideProvider(DomainQueueService).useValue(domainQueueMock)
      .overrideProvider(CertificateQueueService).useValue(certificateQueueMock)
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
    screenshotStorage = moduleRef.get(ScreenshotStorageService);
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
      uptimeIntervalMinutes: 5,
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
      uptimeIntervalMinutes: 5,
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

  it("enforces administrator-configured website, page and active-schedule limits", async () => {
    const signup = await register();
    const cookie = cookieFrom(signup);
    const userId = signup.body.user.id as string;
    await prisma.user.update({ where: { id: userId }, data: { maxWebsites: 1, maxPagesPerWebsite: 1, maxActiveSchedules: 1 } });
    const first = await post("/websites", { name: "Limit one", rootUrl: "https://limit-one.integration.example.com/", authorizationAcknowledged: true }, cookie);
    expect(first.status).toBe(201);
    expect((await post("/websites", { name: "Limit two", rootUrl: "https://limit-two.integration.example.com/", authorizationAcknowledged: true }, cookie)).status).toBe(409);

    await prisma.user.update({ where: { id: userId }, data: { maxWebsites: 5 } });
    const tooManyPages = await post("/websites", { name: "Page limit", rootUrl: "https://page-limit.integration.example.com/", authorizationAcknowledged: true, pages: [
      { name: "Home", url: "https://page-limit.integration.example.com/" },
      { name: "About", url: "https://page-limit.integration.example.com/about" },
    ] }, cookie);
    expect(tooManyPages.status).toBe(409);

    await prisma.user.update({ where: { id: userId }, data: { maxPagesPerWebsite: 10 } });
    const tooManySchedules = await post("/websites", { name: "Schedule limit", rootUrl: "https://schedule-limit.integration.example.com/", authorizationAcknowledged: true, domainMonitoringEnabled: true, certificateMonitoringEnabled: true }, cookie);
    expect(tooManySchedules.status).toBe(409);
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
    expect(queued.body).toMatchObject({ status: "PENDING", maxAttempts: 3 });
    const persisted = await prisma.monitoringJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(persisted).toMatchObject({ queueName: VISUAL_CAPTURE_QUEUE, requestedById: expect.any(String), status: "PENDING", attemptCount: 0 });
    expect(persisted.captureConfig).toMatchObject({ timezoneId: "Asia/Karachi", fullPage: false, pixelThreshold: 0.1, alertThresholdPercent: 0.5, dynamicMaskSelectors: [".live-timer"], consentBannerSelectors: ["#consent"] });
    expect(await (await get(`/websites/${websiteId}/pages/${pageId}/visual-checks`, cookie)).body.jobs).toHaveLength(1);
    expect((await post(`/websites/${websiteId}/pages/${pageId}/visual-checks`, {}, cookie)).status).toBe(409);
    const otherUser = cookieFrom(await register());
    expect((await get(`/websites/${websiteId}/pages/${pageId}/visual-checks`, otherUser)).status).toBe(404);
    expect((await get(`/websites/${websiteId}`, otherUser)).status).toBe(404);
    expect((await request(app.getHttpServer()).post(`/api/v1/monitoring-jobs/${jobId}/retry`).set("Origin", trustedOrigin).set("Cookie", otherUser)).status).toBe(404);
    expect((await get(`/monitoring-jobs?websiteId=${websiteId}`, otherUser)).body.total).toBe(0);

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
      status: "ACTIVE",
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
    const persistedComparisonId = (await prisma.visualComparison.findFirstOrThrow({ where: { websiteId }, select: { id: true } })).id;
    expect((await get(`/baselines/${baseline.id}/history`, otherUser)).status).toBe(404);
    expect((await get(`/visual-comparisons/${persistedComparisonId}`, otherUser)).status).toBe(404);
    expect((await get("/visual-comparisons", otherUser)).body.total).toBe(0);
  });

  it("approves, replaces, restores and rejects baselines through owned API routes", async () => {
    const signup = await register();
    const cookie = cookieFrom(signup);
    const owner = signup.body.user as AuthenticatedUser;
    const viewportId = (await prisma.viewport.findUniqueOrThrow({ where: { key: "desktop-default" }, select: { id: true } })).id;
    const created = await post("/websites", { name: "Baseline API fixture", rootUrl: "https://baseline.integration.example.com/app", authorizationAcknowledged: true, pages: [{ name: "Home", url: "https://baseline.integration.example.com/app", configuration: { visualEnabled: true, viewportIds: [viewportId] } }] }, cookie);
    expect(created.status).toBe(201);
    const websiteId = created.body.website.id as string;
    const pageId = created.body.website.pages[0].id as string;
    const config = await prisma.monitorConfig.findUniqueOrThrow({ where: { websitePageId: pageId }, select: { captureConfigHash: true } });
    const firstImage = await screenshotStorage.storeScreenshot(owner, { websiteId, pageId, viewportId, purpose: "ORDINARY", bytes: generatedPng(12, 8) });
    const secondImage = await screenshotStorage.storeScreenshot(owner, { websiteId, pageId, viewportId, purpose: "ORDINARY", bytes: generatedPng(13, 8) });
    const rejectedImage = await screenshotStorage.storeScreenshot(owner, { websiteId, pageId, viewportId, purpose: "ORDINARY", bytes: generatedPng(14, 8) });
    const [firstRow, secondRow, rejectedRow] = await Promise.all([
      prisma.screenshot.findUniqueOrThrow({ where: { id: firstImage.id }, select: { storageKey: true } }),
      prisma.screenshot.findUniqueOrThrow({ where: { id: secondImage.id }, select: { storageKey: true } }),
      prisma.screenshot.findUniqueOrThrow({ where: { id: rejectedImage.id }, select: { storageKey: true } }),
    ]);
    objectKeys.push(firstRow.storageKey, secondRow.storageKey, rejectedRow.storageKey);
    const first = await prisma.baseline.create({ data: { websitePageId: pageId, viewportId, screenshotId: firstImage.id, captureConfigHash: config.captureConfigHash, captureConfig: { captureConfigHash: config.captureConfigHash }, version: 1, status: "PENDING" } });
    const outsider = cookieFrom(await register());

    await request(app.getHttpServer()).post(`/api/v1/baselines/${first.id}/approve`).set("Origin", trustedOrigin).set("Cookie", cookie).send({ note: "First approved capture" }).expect(201);
    expect((await prisma.baseline.findUniqueOrThrow({ where: { id: first.id } })).status).toBe("ACTIVE");
    await request(app.getHttpServer()).post(`/api/v1/baselines/${first.id}/approve`).set("Origin", trustedOrigin).set("Cookie", cookie).send({}).expect(409);
    expect((await request(app.getHttpServer()).post(`/api/v1/baselines/${first.id}/restore`).set("Origin", trustedOrigin).set("Cookie", outsider).send({})).status).toBe(404);

    const second = await prisma.baseline.create({ data: { websitePageId: pageId, viewportId, screenshotId: secondImage.id, previousBaselineId: first.id, captureConfigHash: config.captureConfigHash, captureConfig: { captureConfigHash: config.captureConfigHash }, version: 2, status: "PENDING" } });
    await request(app.getHttpServer()).post(`/api/v1/baselines/${second.id}/approve`).set("Origin", trustedOrigin).set("Cookie", cookie).send({ note: "Replacement approved" }).expect(201);
    expect((await prisma.baseline.findUniqueOrThrow({ where: { id: first.id } })).status).toBe("ARCHIVED");

    await request(app.getHttpServer()).post(`/api/v1/baselines/${first.id}/restore`).set("Origin", trustedOrigin).set("Cookie", cookie).send({ note: "Rollback rehearsal" }).expect(201);
    const history = await request(app.getHttpServer()).get(`/api/v1/baselines/${first.id}/history`).set("Origin", trustedOrigin).set("Cookie", cookie).expect(200);
    expect(history.body.baselines.map((baseline: { version: number; status: string; screenshotId: string }) => [baseline.version, baseline.status, baseline.screenshotId])).toEqual([
      [3, "ACTIVE", firstImage.id], [2, "ARCHIVED", secondImage.id], [1, "ARCHIVED", firstImage.id],
    ]);

    const rejected = await prisma.baseline.create({ data: { websitePageId: pageId, viewportId, screenshotId: rejectedImage.id, captureConfigHash: config.captureConfigHash, captureConfig: { captureConfigHash: config.captureConfigHash }, version: 4, status: "PENDING" } });
    await request(app.getHttpServer()).post(`/api/v1/baselines/${rejected.id}/reject`).set("Origin", trustedOrigin).set("Cookie", cookie).send({ note: "Rejected in API regression" }).expect(201);
    expect(await prisma.baseline.findUniqueOrThrow({ where: { id: rejected.id }, select: { status: true, rejectionReason: true } })).toMatchObject({ status: "REJECTED", rejectionReason: "Rejected in API regression" });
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

  it("serves workspace uptime history and queues one authorized HTTP check with its page configuration", async () => {
    const cookie = cookieFrom(await register());
    const created = await post("/websites", {
      name: "Uptime fixture",
      rootUrl: "https://uptime.integration.example.com/app",
      authorizationAcknowledged: true,
      authorizationReference: "Written uptime test authorization",
      pages: [{
        name: "Status page",
        url: "https://uptime.integration.example.com/app/status",
        configuration: {
          uptimeEnabled: true,
          uptimeTimeoutMs: 2500,
          maxRedirects: 2,
          maxResponseBytes: 65536,
          expectedStatusCodes: [200, 204],
          keywordEnabled: true,
          expectedKeywords: ["service ready", "all systems normal"],
          keywordCaseSensitive: true,
          keywordMatchMode: "ANY",
        },
      }],
    }, cookie);
    expect(created.status).toBe(201);
    const websiteId = created.body.website.id as string;
    const pageId = created.body.website.pages[0].id as string;
    const workspaceId = (await prisma.website.findUniqueOrThrow({ where: { id: websiteId }, select: { workspaceId: true } })).workspaceId;

    expect((await post(`/websites/${websiteId}/pages/${pageId}/uptime-checks`, {}, undefined)).status).toBe(401);
    const history = await get("/uptime?search=Status&page=1&pageSize=10", cookie);
    expect(history.status).toBe(200);
    expect(history.body.pages).toHaveLength(1);
    expect(history.body.pages[0]).toMatchObject({ website: { id: websiteId }, page: { id: pageId, name: "Status page" }, currentStatus: "UNKNOWN", latestCheck: null, uptimeEnabled: true, keywordEnabled: true });

    const pageStats = await get(`/websites/${websiteId}/pages/${pageId}/uptime`, cookie);
    expect(pageStats.status).toBe(200);
    expect(pageStats.body).toMatchObject({ currentStatus: "UNKNOWN", uptime24h: { totalChecks: 0, successfulChecks: 0 }, configuration: { uptimeTimeoutMs: 2500, maxRedirects: 2, maxResponseBytes: 65536, expectedStatusCodes: [200, 204], keywordCaseSensitive: true, keywordMatchMode: "ANY", requiredKeywords: ["service ready", "all systems normal"] } });

    const queued = await post(`/websites/${websiteId}/pages/${pageId}/uptime-checks`, {}, cookie);
    expect(queued.status).toBe(202);
    const jobId = queued.body.jobId as string;
    const job = await prisma.monitoringJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(job).toMatchObject({ queueName: UPTIME_CHECK_QUEUE, type: "UPTIME", status: "PENDING", requestedById: expect.any(String) });
    expect(job.captureConfig).toMatchObject({ pageUrl: "https://uptime.integration.example.com/app/status", expectedStatusCodes: [200, 204], expectedKeywords: ["service ready", "all systems normal"], keywordCaseSensitive: true, keywordMatchMode: "ANY", timeoutMs: 2500, maxRedirects: 2, maxResponseBytes: 65536 });
    expect(uptimeQueueMock.enqueue).toHaveBeenCalledWith(jobId);
    expect((await post(`/websites/${websiteId}/pages/${pageId}/uptime-checks`, {}, cookie)).status).toBe(409);
    expect(uptimeQueueMock.enqueue).toHaveBeenCalledTimes(1);

    const viewerSignup = await register();
    const viewerCookie = cookieFrom(viewerSignup);
    await prisma.workspaceMembership.create({ data: { workspaceId, userId: viewerSignup.body.user.id, role: "VIEWER" } });
    expect((await post(`/websites/${websiteId}/pages/${pageId}/uptime-checks`, {}, viewerCookie)).status).toBe(403);
    const strangerCookie = cookieFrom(await register());
    expect((await get(`/websites/${websiteId}/pages/${pageId}/uptime`, strangerCookie)).status).toBe(404);

    await prisma.monitoringJob.update({ where: { id: jobId }, data: { status: "COMPLETED", finishedAt: new Date() } });
    await prisma.uptimeCheck.create({ data: { websiteId, websitePageId: pageId, monitoringJobId: jobId, status: "SUCCESS", httpStatusCode: 204, responseTimeMs: 80 } });
    const statsNow = new Date();
    const hoursAgo = (hours: number) => new Date(statsNow.getTime() - hours * 60 * 60 * 1000);
    await prisma.uptimeCheck.create({ data: { websiteId, websitePageId: pageId, status: CheckStatus.FAILURE, httpStatusCode: 500, responseTimeMs: 400, errorCode: "HTTP_STATUS_500", checkedAt: hoursAgo(1.5) } });
    await prisma.uptimeCheck.create({ data: { websiteId, websitePageId: pageId, status: CheckStatus.MAINTENANCE, errorCode: "MAINTENANCE_WINDOW", checkedAt: hoursAgo(0.75) } });
    await prisma.maintenanceWindow.create({ data: { workspaceId, websiteId, name: "Excluded downtime", startsAt: hoursAgo(1), endsAt: hoursAgo(0.5), timezone: "UTC" } });
    await prisma.incident.create({ data: {
      workspaceId,
      websiteId,
      websitePageId: pageId,
      type: IncidentType.WEBSITE_DOWN,
      dedupeKey: `integration-uptime:${websiteId}:${pageId}`,
      status: IncidentStatus.RESOLVED,
      title: "Integration outage",
      details: "HTTP failures",
      detectedAt: hoursAgo(2),
      lastSeenAt: hoursAgo(0.6),
      resolvedAt: hoursAgo(0.5),
      failureCount: 3,
    } });
    const recorded = await get(`/websites/${websiteId}/pages/${pageId}/uptime`, cookie);
    expect(recorded.body.latestCheck).toMatchObject({ monitoringJobId: jobId, status: "SUCCESS", httpStatusCode: 204, responseTimeMs: 80 });
    expect(recorded.body).toMatchObject({
      currentStatus: "UP",
      uptime24h: { uptimePercent: 50, successfulChecks: 1, totalChecks: 2, downtimeMs: 3600000 },
      averageResponseTimeMs: 240,
      minimumResponseTimeMs: 80,
      maximumResponseTimeMs: 400,
      p95ResponseTimeMs: 384,
      lastFailedCheckAt: expect.any(String),
      lastSuccessfulCheckAt: expect.any(String),
      outages: [expect.objectContaining({ failureCount: 3, status: "RESOLVED" })],
    });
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
    const emptySuccessCodes = await post("/websites", {
      name: "Empty status codes",
      rootUrl: "https://empty-status.integration.example.com",
      authorizationAcknowledged: true,
      pages: [{ name: "Home", url: "https://empty-status.integration.example.com", configuration: { expectedStatusCodes: [] } }],
    }, cookie);
    expect(emptySuccessCodes.status).toBe(400);
  });

  it("scopes domain expiration, stores manual verification and queues an authorized registry refresh", async () => {
    const cookie = cookieFrom(await register());
    expect((await get("/domain-expiration")).status).toBe(401);
    const created = await post("/websites", {
      name: "Domain expiry fixture",
      rootUrl: "https://expiry.integration.example.com/",
      authorizationAcknowledged: true,
      domainMonitoringEnabled: true,
    }, cookie);
    expect(created.status).toBe(201);
    const websiteId = created.body.website.id as string;

    const listed = await get("/domain-expiration?search=expiry", cookie);
    expect(listed.status).toBe(200);
    expect(listed.body.domains[0]).toMatchObject({ domain: "example.com", source: "UNKNOWN", status: "UNKNOWN", reminderDays: [60, 30, 14, 7, 1] });

    const manual = await put(`/websites/${websiteId}/domain-expiration`, { expiresAt: "2030-05-10", note: "Verified in registrar account" }, cookie);
    expect(manual.status).toBe(200);
    expect(manual.body).toMatchObject({ domain: "example.com", expiresAt: "2030-05-10T23:59:59.999Z" });
    const reminderCount = await prisma.domainReminderEvent.count({ where: { websiteId, cancelledAt: null } });
    expect(reminderCount).toBeGreaterThan(0);
    expect((await put(`/websites/${websiteId}/domain-expiration`, { expiresAt: "2030-05-10", note: "Confirmed again" }, cookie)).status).toBe(200);
    expect(await prisma.domainReminderEvent.count({ where: { websiteId, cancelledAt: null } })).toBe(reminderCount);
    expect((await put(`/websites/${websiteId}/domain-expiration`, { expiresAt: "2031-05-10", note: "Renewal confirmed" }, cookie)).status).toBe(200);
    expect(await prisma.domainReminderEvent.count({ where: { websiteId, cancelledAt: { not: null } } })).toBe(reminderCount);
    expect(await prisma.domainReminderEvent.count({ where: { websiteId, expiresAt: new Date("2031-05-10T23:59:59.999Z"), cancelledAt: null } })).toBe(reminderCount);
    const history = await get(`/websites/${websiteId}/domain-checks`, cookie);
    expect(history.body.history[0]).toMatchObject({ source: "MANUAL", verificationNote: "Renewal confirmed", verifiedBy: expect.objectContaining({ displayName: "Phase Four" }) });
    expect(await prisma.domainReminderEvent.count({ where: { websiteId, cancelledAt: null } })).toBeGreaterThan(0);

    const queued = await post(`/websites/${websiteId}/domain-checks`, {}, cookie);
    expect(queued.status).toBe(202);
    expect(domainQueueMock.enqueue).toHaveBeenCalledWith(queued.body.jobId);
    expect((await get(`/domain-check-jobs/${queued.body.jobId}`, cookie)).body).toMatchObject({ status: "PENDING", check: null });
    const otherCookie = cookieFrom(await register());
    expect((await get(`/domain-check-jobs/${queued.body.jobId}`, otherCookie)).status).toBe(404);

    expect((await patch(`/websites/${websiteId}/monitoring-settings`, { domainReminderDays: [30, 7] }, cookie)).status).toBe(200);
    expect(await prisma.domainReminderEvent.count({ where: { websiteId, cancelledAt: null } })).toBe(3);
    expect((await patch(`/websites/${websiteId}/monitoring-settings`, { domainReminderDays: [60, 30, 14, 7, 1] }, cookie)).status).toBe(200);
    expect(await prisma.domainReminderEvent.count({ where: { websiteId, cancelledAt: null } })).toBe(6);
  });

  it("scopes certificate history, lists certificate details and queues authorized manual inspections", async () => {
    const cookie = cookieFrom(await register());
    expect((await get("/certificate-expiration")).status).toBe(401);
    const created = await post("/websites", {
      name: "Certificate fixture",
      rootUrl: "https://tls.integration.example.com/",
      authorizationAcknowledged: true,
      authorizationReference: "TLS monitoring authorization",
      certificateMonitoringEnabled: true,
    }, cookie);
    expect(created.status).toBe(201);
    const websiteId = created.body.website.id as string;
    const workspaceId = (await prisma.website.findUniqueOrThrow({ where: { id: websiteId }, select: { workspaceId: true } })).workspaceId;
    const initial = await get("/certificate-expiration?search=tls", cookie);
    expect(initial.status).toBe(200);
    expect(initial.body.certificates[0]).toMatchObject({ hostname: "tls.integration.example.com", enabled: true, status: "UNKNOWN", notAfter: null });

    expect((await post(`/websites/${websiteId}/certificate-checks`, {}, undefined)).status).toBe(401);
    const queued = await post(`/websites/${websiteId}/certificate-checks`, {}, cookie);
    expect(queued.status).toBe(202);
    const jobId = queued.body.jobId as string;
    const job = await prisma.monitoringJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(job).toMatchObject({ queueName: CERTIFICATE_MONITORING_QUEUE, type: "CERTIFICATE", status: "PENDING", requestedById: expect.any(String) });
    expect(job.captureConfig).toMatchObject({ version: 1, hostname: "tls.integration.example.com", rootUrl: "https://tls.integration.example.com/" });
    expect(certificateQueueMock.enqueue).toHaveBeenCalledWith(jobId);
    expect((await get(`/certificate-check-jobs/${jobId}`, cookie)).body).toMatchObject({ status: "PENDING", check: null });
    expect((await post(`/websites/${websiteId}/certificate-checks`, {}, cookie)).status).toBe(409);

    const viewer = await register();
    await prisma.workspaceMembership.create({ data: { workspaceId, userId: viewer.body.user.id, role: "VIEWER" } });
    expect((await post(`/websites/${websiteId}/certificate-checks`, {}, cookieFrom(viewer))).status).toBe(403);
    const stranger = cookieFrom(await register());
    expect((await get(`/websites/${websiteId}/certificate-checks`, stranger)).status).toBe(404);
    expect((await get(`/certificate-check-jobs/${jobId}`, stranger)).status).toBe(404);

    const checkedAt = new Date();
    const expiresAt = new Date(checkedAt.getTime() + 120 * 24 * 60 * 60 * 1000);
    await prisma.monitoringJob.update({ where: { id: jobId }, data: { status: "COMPLETED", finishedAt: checkedAt } });
    await prisma.certificateCheck.create({ data: {
      websiteId, monitoringJobId: jobId, hostname: "tls.integration.example.com", status: "VALID", issuer: "CN=Integration CA", subject: "CN=tls.integration.example.com", serialNumber: "AA22",
      notBefore: new Date(checkedAt.getTime() - 24 * 60 * 60 * 1000), notAfter: expiresAt, fingerprint: "AA:BB:CC", subjectAltNames: ["tls.integration.example.com", "www.tls.integration.example.com"], tlsProtocol: "TLSv1.3", verified: true, checkedAt,
    } });
    const populated = await get("/certificate-expiration?search=tls", cookie);
    expect(populated.body.certificates[0]).toMatchObject({ status: "VALID", issuer: "CN=Integration CA", verified: true, fingerprint: "AA:BB:CC", subjectAltNames: ["tls.integration.example.com", "www.tls.integration.example.com"] });
    expect(populated.body.certificates[0].daysRemaining).toBe(120);
    expect((await get(`/websites/${websiteId}/certificate-checks`, cookie)).body.history[0]).toMatchObject({ status: "VALID", tlsProtocol: "TLSv1.3", verified: true });
    expect((await get(`/certificate-check-jobs/${jobId}`, cookie)).body.check).toMatchObject({ status: "VALID", fingerprint: "AA:BB:CC" });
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
