import type { Config } from "jest";
import { resolve } from "node:path";

const config: Config = {
  rootDir: process.cwd(),
  testRegex: "test/.*\\.integration(?:-spec|\\.spec)\\.ts$",
  transform: { "^.+\\.(t|j)s$": ["ts-jest", { tsconfig: "tsconfig.test.json" }] },
  moduleNameMapper: { "^(\\.{1,2}/.*)\\.js$": "$1" },
  setupFiles: [resolve(process.cwd(), "test/setup-env.ts")],
  testEnvironment: "node",
};

export default config;
