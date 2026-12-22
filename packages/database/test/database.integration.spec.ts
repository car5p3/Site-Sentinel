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
    await prisma.workspace.deleteMany({ where: { slug: workspaceSlug } });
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
        status: "APPROVED",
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
          status: "APPROVED",
          approvedAt: new Date(),
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});
