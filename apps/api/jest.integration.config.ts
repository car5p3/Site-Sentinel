import type { Config } from "jest";

const config: Config = {
  rootDir: ".",
  testRegex: "test/integration/.*\\.integration-spec\\.ts$",
  transform: { "^.+\\.ts$": ["ts-jest", { tsconfig: "tsconfig.json" }] },
  moduleNameMapper: { "^(\\.{1,2}/.*)\\.js$": "$1" },
  setupFiles: ["<rootDir>/test/setup-env.ts"],
  testEnvironment: "node",
  maxWorkers: 1,
};

export default config;
