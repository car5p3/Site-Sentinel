import { config as loadDotEnv } from "dotenv";
import { resolve } from "node:path";

loadDotEnv({ path: resolve(__dirname, "../../../.env.test"), quiet: true });
