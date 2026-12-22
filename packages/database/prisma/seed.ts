import { config as loadDotEnv } from "dotenv";
import { resolve } from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

loadDotEnv({ path: resolve(process.cwd(), "../../.env") });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL must be set before running the development seed.");
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

async function seedDevelopmentViewports() {
  const viewports = [
    { key: "desktop-default", name: "Desktop", width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
    { key: "tablet-default", name: "Tablet", width: 768, height: 1024, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
    { key: "mobile-default", name: "Mobile", width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  ];

  for (const viewport of viewports) {
    await prisma.viewport.upsert({
      where: { key: viewport.key },
      update: { ...viewport, isBuiltIn: true },
      create: { ...viewport, isBuiltIn: true },
    });
  }

  console.info("Seeded the built-in viewport presets. No user or monitoring results were created.");
}

seedDevelopmentViewports()
  .catch((error: unknown) => {
    console.error("Development seed failed.", error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
