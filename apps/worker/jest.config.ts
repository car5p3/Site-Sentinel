import type { Config } from "jest";

const config: Config = {
  rootDir: ".",
  testRegex: ".*\\.spec\\.ts$",
  moduleNameMapper: { "^(\\.{1,2}/.*)\\.js$": "$1" },
  transform: { "^.+\\.ts$": ["ts-jest", { tsconfig: "tsconfig.test.json" }] },
  testEnvironment: "node",
};

export default config;
