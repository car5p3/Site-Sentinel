import type { Config } from "jest";

const config: Config = {
  rootDir: ".",
  testRegex: "src/.*\\.spec\\.ts$",
  moduleNameMapper: { "^(\\.{1,2}/.*)\\.js$": "$1" },
  transform: { "^.+\\.ts$": ["ts-jest", { tsconfig: "tsconfig.json" }] },
  testEnvironment: "node",
};

export default config;
