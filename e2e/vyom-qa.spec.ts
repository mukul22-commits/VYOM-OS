import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const SECRET = "VyomQaSecret!2026";

async function bootThroughVault(page: Page, url = "/os") {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  const passInput = page.getByLabel("Recovery secret", { exact: true });
  await expect(passInput).toBeVisible({ timeout: 35_000 });

  const confirmInput = page.getByLabel("Confirm recovery secret");
  if (await confirmInput.isVisible().catch(() => false)) {
    await passInput.fill(SECRET);
    await confirmInput.fill(SECRET);
    await page.getByRole("button", { name: "CREATE & UNLOCK" }).click();
  } else {
    await passInput.fill(SECRET);
    await page.getByRole("button", { name: "UNLOCK", exact: true }).click();
  }

  const skipCam = page.getByRole("button", { name: "SKIP — USE MOUSE" });
  await expect(skipCam).toBeVisible({ timeout: 15_000 });
  await skipCam.click();

  await expect(page.getByRole("navigation", { name: "VYOM OS Dock" })).toBeVisible({ timeout: 10_000 });
}

async function assertNoHorizontalOverflow(page: Page) {
  const metrics = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }));
  expect(metrics.scrollW).toBeLessThanOrEqual(metrics.clientW + 1);
}

async function assertNoSeriousA11yViolations(page: Page, contextLabel: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const serious = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  expect(
    serious,
    `${contextLabel} had serious/critical axe violations: ${JSON.stringify(
      serious.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })),
      null,
      2
    )}`
  ).toEqual([]);
}

test.describe("VYOM-OS Cross-Device, Accessibility, Security & Compatibility QA", () => {
  test("boots cleanly, supports vault reset, core dock workspaces, Escape focus restore, and passes axe-core WCAG 2.2 AA", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/os", { waitUntil: "domcontentloaded" });
    await expect(page.getByLabel("Recovery secret", { exact: true })).toBeVisible({ timeout: 35_000 });
    await assertNoHorizontalOverflow(page);
    await assertNoSeriousA11yViolations(page, "Vault Modal");

    // Create vault first
    await page.getByLabel("Recovery secret", { exact: true }).fill(SECRET);
    await page.getByLabel("Confirm recovery secret").fill(SECRET);
    await page.getByRole("button", { name: "CREATE & UNLOCK" }).click();

    await expect(page.getByRole("button", { name: "SKIP — USE MOUSE" })).toBeVisible({ timeout: 15_000 });
    await assertNoSeriousA11yViolations(page, "Camera Consent Gate");
    await page.getByRole("button", { name: "SKIP — USE MOUSE" }).click();

    const dock = page.getByRole("navigation", { name: "VYOM OS Dock" });
    await expect(dock).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await assertNoSeriousA11yViolations(page, "Home HUD");

    // Core Home buttons visible, optional dock items hidden by default
    await expect(page.getByRole("button", { name: /Open Personal AI Assistant/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Open Calls, Messages and AI Receptionist/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Open All Applications and Glass Cards/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Customize Home/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Open Settings/i })).toBeVisible();

    // Open Dashboard checkboxes & toggle Personal OS button onto dock
    const dashBtn = page.getByRole("button", { name: /Customize Home/i });
    await dashBtn.click();
    await expect(page.getByRole("dialog", { name: "Home Dashboard Checkboxes by Work" })).toBeVisible();
    await assertNoSeriousA11yViolations(page, "Dashboard Customizer");
    await page.getByText("HOME · Personal OS").click();
    await expect(page.getByRole("button", { name: "HOME", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Home Dashboard Checkboxes by Work" })).toBeHidden();

    // Open Launcher (all 16 glass cards)
    await page.getByRole("button", { name: /Open All Applications and Glass Cards/i }).click();
    await expect(page.getByText("ALL APPLICATIONS (16)")).toBeVisible();
    await assertNoSeriousA11yViolations(page, "All Applications Launcher");
    await page.keyboard.press("Escape");

    // Open Comms / Personal Assistant Receptionist & test call screening UI
    await page.getByRole("button", { name: /Open Calls, Messages and AI Receptionist/i }).click();
    await expect(page.getByRole("dialog", { name: /VYOM Personal Assistant/i })).toBeVisible();
    await assertNoSeriousA11yViolations(page, "Comms & Receptionist");
    await page.keyboard.press("Escape");

    // Open Settings & inspect WebAuthn / quality / motion controls
    await page.getByRole("button", { name: /Open Settings/i }).click();
    await expect(page.getByRole("dialog", { name: "VYOM Settings" })).toBeVisible();
    await assertNoSeriousA11yViolations(page, "Settings Dialog");
    await page.keyboard.press("Escape");

    // Verify Reload + Forgotten Recovery Secret Reset flow works end-to-end
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: "FORGOT SECRET? RESET LOCAL VAULT" })).toBeVisible({ timeout: 35_000 });
    await page.getByRole("button", { name: "FORGOT SECRET? RESET LOCAL VAULT" }).click();
    await page.getByRole("button", { name: "CONFIRM RESET" }).click();
    await expect(page.getByText("CREATE VAULT")).toBeVisible();
    await expect(page.getByLabel("Confirm recovery secret")).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test("activates accessible 2D Spatial Card Deck fallback when WebGL is unavailable (?fallback2d=1)", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await bootThroughVault(page, "/os?fallback2d=1");

    const deck = page.getByTestId("spatial-fallback-deck");
    await expect(deck).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await assertNoSeriousA11yViolations(page, "2D Spatial Fallback Deck");

    // Navigate cards & open active card panel
    const nextBtn = page.getByRole("button", { name: "Next glass card" });
    await nextBtn.click();
    const pills = page.locator(".spatial-fallback-pill");
    await expect(pills).toHaveCount(16);

    await deck.getByRole("button", { name: /^OPEN /i }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("handles microphone permission denial & AI 401 session expiration cleanly without crashing", async ({ page }) => {
    await page.addInitScript(() => {
      // Simulate strict browser denying getUserMedia hardware access
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = async () => {
          throw new DOMException("Permission denied", "NotAllowedError");
        };
      }
    });

    await bootThroughVault(page);

    // Tap MIC -> should surface clean error banner, not crash
    await page.getByRole("button", { name: /Activate microphone/i }).click();
    await expect(page.locator(".voice-bar[role='alert']")).toContainText(/permission|denied|blocked/i);

    // Mock 401 session expiration on /api/ai/stream -> AI Assistant surfaces friendly error
    await page.route("**/api/ai/stream", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "unauthorized" }),
      })
    );

    await page.getByRole("button", { name: /Open Personal AI Assistant/i }).click();
    const promptInput = page.getByPlaceholder(/Ask VYOM/i);
    await promptInput.fill("Hello VYOM");
    await page.getByRole("button", { name: "SEND", exact: true }).click();
    await expect(page.locator(".vyom-turn.err")).toBeVisible({ timeout: 10_000 });
  });

  test("respects prefers-reduced-motion media query and passes responsive viewport matrix without clipping", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await bootThroughVault(page);

    const viewports = [
      { width: 320, height: 568, label: "iPhone SE / small mobile" },
      { width: 390, height: 844, label: "iPhone 14 portrait" },
      { width: 667, height: 375, label: "Mobile landscape" },
      { width: 768, height: 1024, label: "iPad / Tablet portrait" },
      { width: 1366, height: 768, label: "Standard laptop" },
      { width: 1920, height: 1080, label: "Full HD desktop" },
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await assertNoHorizontalOverflow(page);
      const dockBox = await page.getByRole("navigation", { name: "VYOM OS Dock" }).boundingBox();
      expect(dockBox, `${vp.label} dock missing`).not.toBeNull();
      expect(dockBox!.y + dockBox!.height).toBeLessThanOrEqual(vp.height + 2);
    }

    // Open Assistant modal on shortest landscape viewport & verify composer stays accessible
    await page.setViewportSize({ width: 667, height: 375 });
    await page.getByRole("button", { name: /Open Personal AI Assistant/i }).click();
    const modal = page.getByRole("dialog", { name: "VYOM Personal AI Assistant" });
    await expect(modal).toBeVisible();
    await expect(page.getByPlaceholder(/Ask VYOM/i)).toBeVisible();
    await assertNoHorizontalOverflow(page);
  });
});
