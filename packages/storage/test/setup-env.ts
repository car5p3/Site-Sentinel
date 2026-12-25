import { config as loadDotEnv } from "dotenv";
import { resolve } from "node:path";

loadDotEnv({ path: resolve(__dirname, "../../../.env.test"), quiet: true });

if (!process.env.S3_ENDPOINT || !process.env.S3_BUCKET || !process.env.S3_ACCESS_KEY_ID || !process.env.S3_SECRET_ACCESS_KEY) {
  throw new Error("Storage integration tests require the isolated S3 settings from .env.test.");
}

process.env.NODE_ENV = "test";
