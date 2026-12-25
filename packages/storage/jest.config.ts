import type { Config } from "jest";

const config: Config = {
  rootDir: ".",
  testMatch: ["**/*.spec.ts"],
  testPathIgnorePatterns: ["/dist/", "/node_modules/"],
  transform: { "^.+\\.ts$": ["ts-jest", { tsconfig: "tsconfig.json" }] },
  testEnvironment: "node",
};

export default config;
