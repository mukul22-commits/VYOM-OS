import { defineConfig, devices } from "@playwright/test";
import fs from "node:fs";

const CHROMIUM_EXECUTABLE = "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell";
const hasBundledChromium = fs.existsSync(CHROMIUM_EXECUTABLE);

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: {
    timeout: 15_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: "test-results/playwright-report.json" }]],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: hasBundledChromium
      ? {
          executablePath: CHROMIUM_EXECUTABLE,
          args: ["--no-sandbox", "--disable-setuid-sandbox"],
        }
      : {
          args: ["--no-sandbox", "--disable-setuid-sandbox"],
        },
  },
  projects: [
    {
      name: "desktop-chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: "mobile-android-emulation",
      use: {
        ...devices["Pixel 5"],
      },
    },
    {
      name: "mobile-ios-emulation",
      use: {
        // Uses Chromium engine in container when WebKit binary is unavailable;
        // emulates iPhone viewport/DPR/touch/userAgent for layout/responsive verification.
        ...devices["iPhone 13"],
        browserName: "chromium",
      },
    },
    {
      name: "tablet-emulation",
      use: {
        viewport: { width: 768, height: 1024 },
        hasTouch: true,
        isMobile: true,
      },
    },
  ],
});
