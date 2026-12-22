import { config as loadDotEnv } from "dotenv";
import { resolve } from "node:path";

loadDotEnv({ path: resolve(__dirname, "../../../.env.test"), quiet: true });

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const expectedDatabase = process.env.TEST_POSTGRES_DB;
const testRedisUrl = process.env.TEST_REDIS_URL;
if (!testDatabaseUrl || !expectedDatabase || !testRedisUrl) {
  throw new Error("API integration tests require TEST_DATABASE_URL, TEST_POSTGRES_DB and TEST_REDIS_URL in .env.test.");
}

const actualDatabase = new URL(testDatabaseUrl).pathname.replace(/^\//, "").split("/")[0];
if (actualDatabase !== expectedDatabase || !/_test$/i.test(actualDatabase)) {
  throw new Error("Refusing API integration tests because TEST_DATABASE_URL does not point to the configured *_test database.");
}

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = testDatabaseUrl;
process.env.REDIS_URL = testRedisUrl;
