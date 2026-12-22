import type { Config } from "jest";
const config: Config = { testEnvironment: "jsdom", roots: ["<rootDir>/src"], testMatch: ["**/*.test.ts?(x)"], setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"], moduleNameMapper: { "^@/(.*)$": "<rootDir>/src/$1" }, transform: { "^.+\\.(ts|tsx)$": ["ts-jest", { tsconfig: "tsconfig.test.json" }] } };
export default config;
