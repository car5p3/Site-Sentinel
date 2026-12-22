import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: "list",
  use: { browserName: "chromium", headless: true, trace: "retain-on-failure", baseURL: "http://localhost:3000" },
  webServer: { command: "npm run dev --workspace @sitesentinel/web", cwd: "../..", url: "http://localhost:3000", reuseExistingServer: !process.env.CI, timeout: 120_000 },
});
