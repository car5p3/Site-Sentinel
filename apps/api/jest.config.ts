import type { Config } from "jest";
const config: Config = {
  rootDir: ".",
  testRegex: ".*\\.(?:e2e-)?spec\\.ts$",
  testPathIgnorePatterns: ["<rootDir>/test/integration/"],
  moduleNameMapper: { "^(\\.{1,2}/.*)\\.js$": "$1" },
  transform: { "^.+\\.ts$": ["ts-jest", { tsconfig: "tsconfig.json" }] },
  setupFiles: ["<rootDir>/test/setup-unit-env.ts"],
  testEnvironment: "node",
};
export default config;
