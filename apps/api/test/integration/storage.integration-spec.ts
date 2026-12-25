import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { BaselineStatus, MonitoringJobStatus, MonitoringJobType, PrismaService, ScreenshotPurpose } from "@sitesentinel/database";
import { ObjectStorageError, PrivateS3ObjectStorage } from "@sitesentinel/storage";
import type { Response } from "supertest";
import request from "supertest";
import { AppModule } from "../../src/app.module";
import type { AuthenticatedUser } from "../../src/auth/auth.types";
import { MailService } from "../../src/mail/mail.service";
import { OutboundUrlSecurityService } from "../../src/security/outbound-url-security.service";
import { PRIVATE_OBJECT_STORAGE } from "../../src/storage/storage.constants";
import { ScreenshotStorageService } from "../../src/storage/storage.service";
import { StorageRetentionService } from "../../src/storage/storage-retention.service";
import { generatedPng } from "../../../../packages/storage/test/png-fixture";
import { DomainQueueService } from "../../src/domain-expiration/domain-queue.service";

const trustedOrigin = "http://localhost:3000";
const validPassword = "Correct!Horse42";
const mailMock = { sendPasswordReset: jest.fn<Promise<void>, [string, string, string]>(), logResetDeliveryFailure: jest.fn() };

describe("private screenshot storage and file management (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storage: PrivateS3ObjectStorage;
  let screenshotStorage: ScreenshotStorageService;
  let retention: StorageRetentionService;
  const createdEmails: string[] = [];
  const objectKeys: string[] = [];

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService).useValue(mailMock)
      .overrideProvider(DomainQueueService).useValue({ enqueue: jest.fn<Promise<void>, [string]>() })
      .overrideProvider(OutboundUrlSecurityService).useValue({
        validate: async (input: string) => {
          const url = new URL(input);
          return { url, hostname: url.hostname, port: Number(url.port || 443), addresses: [{ address: "8.8.8.8", family: 4 }] };
        },
        assertWithinWebsiteScope: () => undefined,
      })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.enableCors({ origin: trustedOrigin, credentials: true });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    prisma = module.get(PrismaService);
    storage = module.get(PRIVATE_OBJECT_STORAGE);
    screenshotStorage = module.get(ScreenshotStorageService);
    retention = module.get(StorageRetentionService);
    await app.init();
    await Promise.all([
      prisma.viewport.upsert({ where: { key: "desktop-default" }, update: { isBuiltIn: true }, create: { key: "desktop-default", name: "Desktop", width: 1440, height: 900, isBuiltIn: true } }),
      prisma.viewport.upsert({ where: { key: "tablet-default" }, update: { isBuiltIn: true }, create: { key: "tablet-default", name: "Tablet", width: 768, height: 1024, isMobile: true, hasTouch: true, isBuiltIn: true } }),
      prisma.viewport.upsert({ where: { key: "mobile-default" }, update: { isBuiltIn: true }, create: { key: "mobile-default", name: "Mobile", width: 390, height: 844, isMobile: true, hasTouch: true, isBuiltIn: true } }),
    ]);
  });

  afterEach(async () => {
    await Promise.all(objectKeys.splice(0).map((key) => storage.deleteObject(key)));
    if (createdEmails.length) {
      const users = await prisma.user.findMany({ where: { email: { in: createdEmails } }, select: { id: true } });
      if (users.length) {
        const memberships = await prisma.workspaceMembership.findMany({ where: { userId: { in: users.map(({ id }) => id) } }, select: { workspaceId: true } });
        if (memberships.length) await prisma.workspace.deleteMany({ where: { id: { in: memberships.map(({ workspaceId }) => workspaceId) } } });
        await prisma.user.deleteMany({ where: { id: { in: users.map(({ id }) => id) } } });
      }
      createdEmails.length = 0;
    }
  });

  afterAll(async () => { if (app) await app.close(); });

  it("persists generated PNG metadata, checks quota, and only signs downloads for workspace members", async () => {
    const readiness = await request(app.getHttpServer()).get("/api/v1/health/ready").expect(200);
    expect(readiness.body.dependencies).toEqual({ database: "ok", redis: "ok", storage: "ok" });
    const ownerResponse = await register();
    const owner = ownerResponse.body.user as AuthenticatedUser;
    const ownerCookie = cookieFrom(ownerResponse);
    const website = await createWebsite(ownerCookie);
    const viewportId = (await prisma.viewport.findUniqueOrThrow({ where: { key: "desktop-default" }, select: { id: true } })).id;
    const png = generatedPng(4, 3);
    const screenshot = await screenshotStorage.storeScreenshot(owner, {
      websiteId: website.id,
      pageId: website.pageId,
      viewportId,
      purpose: "ORDINARY",
      bytes: png,
    });
    const persisted = await prisma.screenshot.findUniqueOrThrow({ where: { id: screenshot.id } });
    objectKeys.push(persisted.storageKey);
    expect(persisted).toMatchObject({
      websiteId: website.id,
      websitePageId: website.pageId,
      viewportId,
      purpose: ScreenshotPurpose.ORDINARY,
      width: 4,
      height: 3,
      contentType: "image/png",
      sha256: screenshot.sha256,
      byteSize: BigInt(png.byteLength),
      createdById: owner.id,
      storageDeletedAt: null,
    });
    expect(persisted.storageKey).toMatch(new RegExp(`^users/${owner.id}/websites/${website.id}/pages/${website.pageId}/viewports/${viewportId}/screenshots/`));

    const metadata = await request(app.getHttpServer()).get(`/api/v1/websites/${website.id}/screenshots/${screenshot.id}`).set("Cookie", ownerCookie).expect(200);
    expect(metadata.body).toMatchObject({ byteSize: String(png.byteLength), width: 4, height: 3, purpose: "ORDINARY", available: true });
    expect(metadata.body.storageKey).toBeUndefined();
    const signed = await request(app.getHttpServer()).get(`/api/v1/websites/${website.id}/screenshots/${screenshot.id}/download-url`).set("Cookie", ownerCookie).expect(200);
    expect(new URL(signed.body.url).searchParams.get("X-Amz-Expires")).toBe("60");

    const usage = await request(app.getHttpServer()).get(`/api/v1/websites/${website.id}/storage-usage`).set("Cookie", ownerCookie).expect(200);
    expect(usage.body).toMatchObject({ usedBytes: String(png.byteLength), screenshotCount: 1, reservedBytes: "0" });
    await request(app.getHttpServer()).patch(`/api/v1/websites/${website.id}/storage-quota`).set("Origin", trustedOrigin).set("Cookie", ownerCookie).send({ quotaBytes: "104857600" }).expect(200);
    await request(app.getHttpServer()).patch(`/api/v1/websites/${website.id}/storage-quota`).set("Origin", trustedOrigin).set("Cookie", ownerCookie).send({ quotaBytes: "1" }).expect(400);

    const otherResponse = await register();
    const otherCookie = cookieFrom(otherResponse);
    await request(app.getHttpServer()).get(`/api/v1/websites/${website.id}/screenshots/${screenshot.id}/download-url`).set("Cookie", otherCookie).expect(404);
    await request(app.getHttpServer()).get(`/api/v1/websites/${website.id}/screenshots/${screenshot.id}`).expect(401);
    await request(app.getHttpServer()).delete(`/api/v1/websites/${website.id}/screenshots/${screenshot.id}`).set("Origin", trustedOrigin).set("Cookie", ownerCookie).expect(200, { status: "deleted", alreadyDeleted: false });
    await request(app.getHttpServer()).delete(`/api/v1/websites/${website.id}/screenshots/${screenshot.id}`).set("Origin", trustedOrigin).set("Cookie", ownerCookie).expect(200, { status: "deleted", alreadyDeleted: true });
    await expect(storage.objectExists(persisted.storageKey)).resolves.toBe(false);
  });

  it("keeps baseline versions, expires ordinary and difference objects, and prunes old completed job history idempotently", async () => {
    const ownerResponse = await register();
    const owner = ownerResponse.body.user as AuthenticatedUser;
    const ownerCookie = cookieFrom(ownerResponse);
    const website = await createWebsite(ownerCookie);
    const viewportId = (await prisma.viewport.findUniqueOrThrow({ where: { key: "desktop-default" }, select: { id: true } })).id;
    const now = new Date("2027-04-01T00:00:00.000Z");
    const expiredAt = new Date(now.getTime() - 31 * 24 * 60 * 60 * 1000);
    const ordinary = await screenshotStorage.storeScreenshot(owner, {
      websiteId: website.id, pageId: website.pageId, viewportId, purpose: "ORDINARY", capturedAt: expiredAt, bytes: generatedPng(),
    });
    const difference = await screenshotStorage.storeScreenshot(owner, {
      websiteId: website.id, pageId: website.pageId, viewportId, purpose: "DIFFERENCE", capturedAt: expiredAt, bytes: generatedPng(2, 2),
    });
    const baseline = await screenshotStorage.storeScreenshot(owner, {
      websiteId: website.id, pageId: website.pageId, viewportId, purpose: "BASELINE", capturedAt: new Date("2025-01-01T00:00:00.000Z"), bytes: generatedPng(3, 3),
    });
    const [ordinaryRow, differenceRow, baselineRow] = await Promise.all([
      prisma.screenshot.findUniqueOrThrow({ where: { id: ordinary.id } }),
      prisma.screenshot.findUniqueOrThrow({ where: { id: difference.id } }),
      prisma.screenshot.findUniqueOrThrow({ where: { id: baseline.id } }),
    ]);
    objectKeys.push(ordinaryRow.storageKey, differenceRow.storageKey, baselineRow.storageKey);
    await prisma.baseline.create({
      data: {
        websitePageId: website.pageId,
        viewportId,
        screenshotId: baseline.id,
        captureConfigHash: "a".repeat(64),
        version: 1,
        status: BaselineStatus.ACTIVE,
        approvedById: owner.id,
        approvedAt: new Date("2025-01-01T00:00:00.000Z"),
      },
    });
    const job = await prisma.monitoringJob.create({
      data: {
        workspaceId: website.workspaceId,
        websiteId: website.id,
        websitePageId: website.pageId,
        type: MonitoringJobType.VISUAL,
        status: MonitoringJobStatus.COMPLETED,
        scheduledFor: new Date("2025-01-01T00:00:00.000Z"),
        startedAt: new Date("2025-01-01T00:00:00.000Z"),
        finishedAt: new Date("2025-01-01T00:01:00.000Z"),
      },
    });

    const result = await retention.runCleanup(now);
    expect(result.expiredScreenshotObjects).toBe(2);
    expect(result.monitoringJobsDeleted).toBe(1);
    expect(await storage.objectExists(ordinaryRow.storageKey)).toBe(false);
    expect(await storage.objectExists(differenceRow.storageKey)).toBe(false);
    expect(await storage.objectExists(baselineRow.storageKey)).toBe(true);
    expect((await prisma.screenshot.findUniqueOrThrow({ where: { id: baseline.id } })).storageDeletedAt).toBeNull();
    expect(await prisma.monitoringJob.findUnique({ where: { id: job.id } })).toBeNull();
    const repeated = await retention.runCleanup(now);
    expect(repeated.expiredScreenshotObjects).toBe(0);
    expect(repeated.monitoringJobsDeleted).toBe(0);
  });

  it("retries orphan cleanup idempotently and releases its quota reservation", async () => {
    const ownerResponse = await register();
    const owner = ownerResponse.body.user as AuthenticatedUser;
    const website = await createWebsite(cookieFrom(ownerResponse));
    const viewportId = (await prisma.viewport.findUniqueOrThrow({ where: { key: "desktop-default" }, select: { id: true } })).id;
    const key = storage.createKey({
      userId: owner.id,
      websiteId: website.id,
      pageId: website.pageId,
      viewportId,
      purpose: "TEMPORARY",
      capturedAt: new Date("2027-01-01T00:00:00.000Z"),
    });
    const png = generatedPng(3, 2);
    await storage.uploadPng(key, png, "TEMPORARY");
    objectKeys.push(key);
    const reservation = await prisma.storageReservation.create({
      data: { websiteId: website.id, storageKey: key, byteSize: BigInt(png.byteLength), status: "ORPHANED", expiresAt: new Date("2027-01-01T00:00:00.000Z") },
    });
    const orphan = await prisma.orphanedStorageObject.create({
      data: {
        websiteId: website.id,
        storageKey: key,
        byteSize: BigInt(png.byteLength),
        reason: "integration-retry",
        nextAttemptAt: new Date("2027-01-01T00:00:00.000Z"),
      },
    });

    const result = await retention.runCleanup(new Date("2027-01-02T00:00:00.000Z"));
    expect(result.orphanedObjects).toBe(1);
    expect(await storage.objectExists(key)).toBe(false);
    expect(await prisma.orphanedStorageObject.findUnique({ where: { id: orphan.id } })).toBeNull();
    expect((await prisma.storageReservation.findUniqueOrThrow({ where: { id: reservation.id } })).status).toBe("RELEASED");
    expect((await retention.runCleanup(new Date("2027-01-02T00:00:00.000Z"))).orphanedObjects).toBe(0);
  });

  it("rejects storage actions by read-only members and refuses deletion of retained baseline files", async () => {
    const ownerResponse = await register();
    const owner = ownerResponse.body.user as AuthenticatedUser;
    const ownerCookie = cookieFrom(ownerResponse);
    const website = await createWebsite(ownerCookie);
    const viewportId = (await prisma.viewport.findUniqueOrThrow({ where: { key: "desktop-default" }, select: { id: true } })).id;
    const screenshot = await screenshotStorage.storeScreenshot(owner, {
      websiteId: website.id, pageId: website.pageId, viewportId, purpose: "BASELINE", bytes: generatedPng(),
    });
    const row = await prisma.screenshot.findUniqueOrThrow({ where: { id: screenshot.id } });
    objectKeys.push(row.storageKey);
    await request(app.getHttpServer()).delete(`/api/v1/websites/${website.id}/screenshots/${screenshot.id}`).set("Origin", trustedOrigin).set("Cookie", ownerCookie).expect(409);

    const viewerResponse = await register();
    const viewerCookie = cookieFrom(viewerResponse);
    const viewer = viewerResponse.body.user as AuthenticatedUser;
    await prisma.workspaceMembership.create({ data: { workspaceId: website.workspaceId, userId: viewer.id, role: "VIEWER" } });
    await request(app.getHttpServer()).delete(`/api/v1/websites/${website.id}/screenshots/${screenshot.id}`).set("Origin", trustedOrigin).set("Cookie", viewerCookie).expect(403);
    await request(app.getHttpServer()).patch(`/api/v1/websites/${website.id}/storage-quota`).set("Origin", trustedOrigin).set("Cookie", viewerCookie).send({ quotaBytes: "1073741824" }).expect(403);
  });

  it("removes scoped screenshot objects with page or website deletion and preserves rows when storage is unavailable", async () => {
    const ownerResponse = await register();
    const owner = ownerResponse.body.user as AuthenticatedUser;
    const ownerCookie = cookieFrom(ownerResponse);
    const website = await createWebsite(ownerCookie);
    const viewportId = (await prisma.viewport.findUniqueOrThrow({ where: { key: "desktop-default" }, select: { id: true } })).id;
    const pageResponse = await request(app.getHttpServer())
      .post(`/api/v1/websites/${website.id}/pages`)
      .set("Origin", trustedOrigin)
      .set("Cookie", ownerCookie)
      .send({ name: "Storage page", url: `${website.rootUrl}/storage` })
      .expect(201);
    const pageId = pageResponse.body.page.id as string;
    const pageScreenshot = await screenshotStorage.storeScreenshot(owner, {
      websiteId: website.id, pageId, viewportId, purpose: "ORDINARY", bytes: generatedPng(2, 2),
    });
    const pageObject = await prisma.screenshot.findUniqueOrThrow({ where: { id: pageScreenshot.id } });
    objectKeys.push(pageObject.storageKey);
    const activeReservation = await prisma.storageReservation.create({
      data: {
        websiteId: website.id,
        storageKey: storage.createKey({ userId: owner.id, websiteId: website.id, pageId, viewportId, purpose: "TEMPORARY", capturedAt: new Date() }),
        byteSize: 1n,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await request(app.getHttpServer())
      .delete(`/api/v1/websites/${website.id}/pages/${pageId}`)
      .set("Origin", trustedOrigin)
      .set("Cookie", ownerCookie)
      .expect(409);
    await prisma.storageReservation.update({ where: { id: activeReservation.id }, data: { status: "RELEASED" } });

    const deleteSpy = jest.spyOn(storage, "deleteObject").mockRejectedValueOnce(
      new ObjectStorageError("delete", "storage unavailable", "ServiceUnavailable", true),
    );
    await request(app.getHttpServer())
      .delete(`/api/v1/websites/${website.id}/pages/${pageId}`)
      .set("Origin", trustedOrigin)
      .set("Cookie", ownerCookie)
      .expect(503);
    expect(await prisma.websitePage.findUnique({ where: { id: pageId } })).not.toBeNull();
    expect((await prisma.screenshot.findUniqueOrThrow({ where: { id: pageScreenshot.id } })).storageDeletedAt).toBeNull();
    deleteSpy.mockRestore();

    await request(app.getHttpServer())
      .delete(`/api/v1/websites/${website.id}/pages/${pageId}`)
      .set("Origin", trustedOrigin)
      .set("Cookie", ownerCookie)
      .expect(200);
    expect(await storage.objectExists(pageObject.storageKey)).toBe(false);
    expect(await prisma.screenshot.findUnique({ where: { id: pageScreenshot.id } })).toBeNull();
    expect(await prisma.storageReservation.findUnique({ where: { storageKey: pageObject.storageKey } })).toMatchObject({
      status: "RELEASED",
      screenshotId: null,
    });

    const websiteScreenshot = await screenshotStorage.storeScreenshot(owner, {
      websiteId: website.id, pageId: website.pageId, viewportId, purpose: "ORDINARY", bytes: generatedPng(2, 2),
    });
    const websiteObject = await prisma.screenshot.findUniqueOrThrow({ where: { id: websiteScreenshot.id } });
    objectKeys.push(websiteObject.storageKey);
    await request(app.getHttpServer())
      .delete(`/api/v1/websites/${website.id}`)
      .set("Origin", trustedOrigin)
      .set("Cookie", ownerCookie)
      .expect(200);
    expect(await storage.objectExists(websiteObject.storageKey)).toBe(false);
    expect(await prisma.screenshot.findUnique({ where: { id: websiteScreenshot.id } })).toBeNull();
  });

  async function register() {
    const email = `phase5-storage-${crypto.randomUUID()}@example.test`;
    createdEmails.push(email);
    return request(app.getHttpServer()).post("/api/v1/auth/register").set("Origin", trustedOrigin).send({
      displayName: "Storage Test",
      email,
      password: validPassword,
      confirmPassword: validPassword,
      termsAccepted: true,
    }).expect(201);
  }

  async function createWebsite(cookie: string) {
    const rootUrl = `https://storage-${crypto.randomUUID()}.integration.example.com`;
    const response = await request(app.getHttpServer()).post("/api/v1/websites").set("Origin", trustedOrigin).set("Cookie", cookie).send({
      name: "Storage integration site",
      rootUrl,
      authorizationAcknowledged: true,
      pages: [{ name: "Home", url: rootUrl }],
    }).expect(201);
    return { ...response.body.website, pageId: response.body.website.pages[0].id };
  }
});

function cookieFrom(response: Response): string {
  const header = response.headers["set-cookie"];
  const cookie = Array.isArray(header) ? header[0] : header;
  if (!cookie) throw new Error("Expected the API to set a session cookie.");
  return cookie.split(";")[0]!;
}
