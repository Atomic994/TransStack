import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/v6",
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  use: { locale: "en-US", serviceWorkers: "block", trace: "retain-on-failure" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: [{
    command: "node --experimental-transform-types tests/e2e/server.ts",
    url: "http://localhost:5270/api/health/ready",
    reuseExistingServer: false,
  }, {
    command: "node --experimental-transform-types tests/v6/fixtures.ts",
    url: "http://localhost:55747/health",
    reuseExistingServer: false,
  }],
});
