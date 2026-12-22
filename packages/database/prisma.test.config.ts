import { config as loadDotEnv } from "dotenv";
import { resolve } from "node:path";
import { defineConfig } from "prisma/config";

loadDotEnv({ path: resolve(process.cwd(), "../../.env.test") });

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const expectedDatabase = process.env.TEST_POSTGRES_DB;
if (!testDatabaseUrl || !expectedDatabase) {
  throw new Error("Test migrations require TEST_DATABASE_URL and TEST_POSTGRES_DB in .env.test.");
}
const actualDatabase = new URL(testDatabaseUrl).pathname.replace(/^\//, "").split("/")[0];
if (actualDatabase !== expectedDatabase || !/_test$/i.test(actualDatabase)) {
  throw new Error("Refusing test migrations because TEST_DATABASE_URL does not name the configured *_test database.");
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: {
    url: testDatabaseUrl,
  },
});
