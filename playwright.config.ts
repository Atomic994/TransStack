import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  expect: { timeout: 12_000 },
  timeout: 60_000,
  use: { baseURL: "http://localhost:5270", locale: "en-US", serviceWorkers: "block", trace: "retain-on-failure" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: {
    command: "node --experimental-transform-types tests/e2e/server.ts",
    url: "http://localhost:5270/api/health/ready",
    reuseExistingServer: false,
  },
});
