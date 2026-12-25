import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const connectionString = process.env.TEST_DATABASE_URL;
const expectedDatabase = process.env.TEST_POSTGRES_DB;
const actualDatabase = connectionString ? new URL(connectionString).pathname.replace(/^\//, "").split("/")[0] : "";
if (!connectionString || !expectedDatabase || actualDatabase !== expectedDatabase || !/_test$/i.test(actualDatabase)) {
  throw new Error("Integration tests require TEST_DATABASE_URL to point to the configured *_test database.");
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

describe("PostgreSQL schema integration", () => {
  const workspaceSlug = `integration-${randomUUID()}`;
  const viewportKey = `integration-${randomUUID()}`;

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { slug: { in: [workspaceSlug, `${workspaceSlug}-incidents`] } } });
    await prisma.viewport.deleteMany({ where: { key: viewportKey } });
    await prisma.$disconnect();
  });

  it("applies the schema and enforces one approved baseline per page and capture configuration", async () => {
    const workspace = await prisma.workspace.create({
      data: { name: "Database integration fixture", slug: workspaceSlug },
    });
    const website = await prisma.website.create({
      data: {
        workspaceId: workspace.id,
        name: "Integration fixture",
        rootUrl: "https://integration.example/",
        normalizedHost: `integration-${randomUUID()}.example`,
      },
    });
    const page = await prisma.websitePage.create({
      data: {
        websiteId: website.id,
        name: "Home",
        url: website.rootUrl,
        normalizedUrl: website.rootUrl,
      },
    });
    const viewport = await prisma.viewport.create({
      data: { key: viewportKey, name: "Integration", width: 1440, height: 900 },
    });
    const captureConfigHash = "f".repeat(64);
    const firstScreenshot = await prisma.screenshot.create({
      data: {
        websiteId: website.id,
        websitePageId: page.id,
        viewportId: viewport.id,
        storageKey: `integration/${randomUUID()}.png`,
        sha256: "a".repeat(64),
        byteSize: 1n,
        width: 1440,
        height: 900,
      },
    });

    await prisma.baseline.create({
      data: {
        websitePageId: page.id,
        viewportId: viewport.id,
        screenshotId: firstScreenshot.id,
        captureConfigHash,
        version: 1,
        status: "ACTIVE",
        approvedAt: new Date(),
      },
    });

    const duplicateScreenshot = await prisma.screenshot.create({
      data: {
        websiteId: website.id,
        websitePageId: page.id,
        viewportId: viewport.id,
        storageKey: `integration/${randomUUID()}.png`,
        sha256: "b".repeat(64),
        byteSize: 1n,
        width: 1440,
        height: 900,
      },
    });

    await expect(
      prisma.baseline.create({
        data: {
          websitePageId: page.id,
          viewportId: viewport.id,
          screenshotId: duplicateScreenshot.id,
          captureConfigHash,
          version: 2,
          status: "ACTIVE",
          approvedAt: new Date(),
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });

    const channel = await prisma.notificationChannel.create({ data: {
      workspaceId: workspace.id,
      name: "Database integration notifications",
      provider: "WEBHOOK",
      configCiphertext: "test-ciphertext",
      eventPreferences: ["WEBSITE_OFFLINE"],
      cooldownSeconds: 0,
      websites: { create: [{ websiteId: website.id }] },
    } });
    const delivery = await prisma.notificationDelivery.create({ data: {
      workspaceId: workspace.id,
      notificationChannelId: channel.id,
      websiteId: website.id,
      eventType: "WEBSITE_OFFLINE",
      dedupeKey: `notification-integration:${randomUUID()}`,
      payload: { title: "Offline" },
      status: "PENDING",
    } });
    await prisma.notificationDeliveryAttempt.create({ data: { deliveryId: delivery.id, retryGeneration: 0, attemptNumber: 1, status: "TEMPORARY_FAILURE", errorCode: "WEBHOOK_HTTP_503" } });
    expect(await prisma.notificationChannelWebsite.count({ where: { notificationChannelId: channel.id, websiteId: website.id } })).toBe(1);
    expect(await prisma.notificationDeliveryAttempt.count({ where: { deliveryId: delivery.id, retryGeneration: 0 } })).toBe(1);
    await prisma.notificationDeliveryAttempt.create({ data: { deliveryId: delivery.id, retryGeneration: 1, attemptNumber: 1, status: "STARTED" } });
    expect(await prisma.notificationDeliveryAttempt.count({ where: { deliveryId: delivery.id } })).toBe(2);
    await prisma.notificationChannel.delete({ where: { id: channel.id } });
    expect(await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: delivery.id }, select: { notificationChannelId: true } })).toMatchObject({ notificationChannelId: null });
    expect(await prisma.notificationDeliveryAttempt.count({ where: { deliveryId: delivery.id } })).toBe(2);
  });

  it("enforces one active incident per condition and persists timeline and outbox relations", async () => {
    const workspace = await prisma.workspace.create({ data: { name: "Incident integration fixture", slug: `${workspaceSlug}-incidents` } });
    const website = await prisma.website.create({ data: { workspaceId: workspace.id, name: "Incident fixture", rootUrl: "https://incident.example/", normalizedHost: "incident.example" } });
    const dedupeKey = `incident-integration:${randomUUID()}`;
    const attempts = await Promise.allSettled(Array.from({ length: 6 }, (_, index) => prisma.incident.create({ data: {
      workspaceId: workspace.id,
      websiteId: website.id,
      type: "WEBSITE_DOWN",
      severity: "CRITICAL",
      status: "OPEN",
      dedupeKey,
      title: `Concurrent outage ${index}`,
      detectedAt: new Date(),
    } })));
    const created = attempts.filter((attempt) => attempt.status === "fulfilled");
    expect(created).toHaveLength(1);
    const row = (created[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof prisma.incident.create>>>).value;

    const event = await prisma.incidentTimelineEvent.create({ data: { incidentId: row.id, type: "OPENED", eventKey: `incident-integration:${row.id}:opened`, summary: row.title } });
    const outbox = await prisma.notificationOutboxEvent.create({ data: {
      workspaceId: workspace.id,
      incidentId: row.id,
      type: "INCIDENT_CREATED",
      dedupeKey: `incident-created:${row.id}`,
      payload: { incidentId: row.id },
    } });
    expect(event.incidentId).toBe(row.id);
    expect(outbox.incidentId).toBe(row.id);
    expect(await prisma.incidentTimelineEvent.count({ where: { incidentId: row.id } })).toBe(1);

    await prisma.incident.update({ where: { id: row.id }, data: { status: "RESOLVED", resolvedAt: new Date() } });
    await expect(prisma.incident.create({ data: {
      workspaceId: workspace.id,
      websiteId: website.id,
      type: "WEBSITE_DOWN",
      severity: "CRITICAL",
      status: "OPEN",
      dedupeKey,
      title: "A later outage after recovery",
      detectedAt: new Date(),
    } })).resolves.toMatchObject({ dedupeKey, status: "OPEN" });
  });
});
