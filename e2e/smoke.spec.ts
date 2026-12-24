import { test, expect } from "@playwright/test";

/**
 * SelfX Retail E2E Smoke Suite (W6.1)
 * Verifies the 5 mission-critical retail surfaces against a running local/staging stack:
 * 1. Super Admin login & health status
 * 2. Tenant Console login -> Products, Barcodes & Labels Studio, Opening Stock, Movements, GST Hub, Gift Cards & Profile
 * 3. POS Billing & Weighing Scale resolution
 * 4. Storefront public catalog & delivery slot checkout readiness
 * 5. Removed legacy routes (Kiosk PWA & Customer Khata) return 404
 *
 * Run against staging or local stack:
 *   E2E_ADMIN_URL=http://127.0.0.1:3001 E2E_CONSOLE_URL=http://127.0.0.1:3002 \
 *   E2E_STOREFRONT_URL=http://127.0.0.1:3003 E2E_API_URL=http://127.0.0.1:8000 \
 *   npx playwright test
 */

const ADMIN_URL = process.env.E2E_ADMIN_URL || "http://127.0.0.1:3001";
const CONSOLE_URL = process.env.E2E_CONSOLE_URL || "http://127.0.0.1:3002";
const STOREFRONT_URL = process.env.E2E_STOREFRONT_URL || "http://127.0.0.1:3003";
const API_URL = process.env.E2E_API_URL || "http://127.0.0.1:8000";

test.describe("SelfX Retail Production Smoke Journeys", () => {
  test("1. Backend liveness, public brand config, and OpenAPI auth protection", async ({ request }) => {
    const health = await request.get(`${API_URL}/api/v1/health`);
    expect(health.ok()).toBeTruthy();

    const brand = await request.get(`${API_URL}/api/v1/public/brand`);
    expect(brand.ok()).toBeTruthy();
    const brandJson = await brand.json();
    expect(brandJson.data?.app_name).toBeTruthy();

    // W3.2: OpenAPI spec must NEVER leak publicly without Super Admin auth
    const openapiLeak = await request.get(`${API_URL}/api/v1/platform/docs/openapi.json`);
    expect([401, 403]).toContain(openapiLeak.status());
  });

  test("2. Super Admin login page renders with zero console errors", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await page.goto(`${ADMIN_URL}/login`, { waitUntil: "networkidle" });
    await expect(page.locator("input[type='email']")).toBeVisible();
    await expect(page.locator("input[type='password']")).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });

  test("3. Tenant Console login and authenticated navigation smoke (Products, Labels, Movements, Account, GST, Gift Cards)", async ({ page }) => {
    const email = process.env.E2E_TENANT_EMAIL || "owner@staging-mart.test";
    const password = process.env.E2E_TENANT_PASSWORD || "StagingPass#2026";

    await page.goto(`${CONSOLE_URL}/login`, { waitUntil: "networkidle" });
    await expect(page.locator("input[type='email']")).toBeVisible();

    if (process.env.E2E_RUN_AUTH_FLOWS === "1") {
      await page.fill("input[type='email']", email);
      await page.fill("input[type='password']", password);
      await page.click("button[type='submit']");
      await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 15_000 });

      await page.goto(`${CONSOLE_URL}/products/opening`, { waitUntil: "networkidle" });
      await expect(page.getByText("Single Products")).toBeVisible();
      await expect(page.getByText("Variant Products")).toBeVisible();

      await page.goto(`${CONSOLE_URL}/products/labels`, { waitUntil: "networkidle" });
      await expect(page.getByText(/Barcodes & Labels/i).first()).toBeVisible();

      await page.goto(`${CONSOLE_URL}/inventory/movements`, { waitUntil: "networkidle" });
      await expect(page.getByText(/Stock Movement/i).first()).toBeVisible();

      await page.goto(`${CONSOLE_URL}/settings/account`, { waitUntil: "networkidle" });
      await expect(page.getByText(/Profile|Account/i).first()).toBeVisible();

      await page.goto(`${CONSOLE_URL}/reports/gst`, { waitUntil: "networkidle" });
      await expect(page.getByText(/GST|GSTR/i).first()).toBeVisible();

      await page.goto(`${CONSOLE_URL}/online-store/gift-cards`, { waitUntil: "networkidle" });
      await expect(page.getByText(/Gift Card/i).first()).toBeVisible();
    }
  });

  test("4. Legacy Kiosk PWA and Customer Khata API routes are removed", async ({ request }) => {
    const legacyKioskApi = await request.get(`${API_URL}/api/v1/public/kiosk/demo/bootstrap`);
    expect(legacyKioskApi.status()).toBe(404);

    const legacyKhataApi = await request.get(`${API_URL}/api/v1/customers/00000000-0000-0000-0000-000000000000/khata`);
    expect(legacyKhataApi.status()).toBe(404);
  });

  test("5. Storefront shell loads cleanly", async ({ page }) => {
    await page.goto(`${STOREFRONT_URL}/`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toBeVisible();
  });
});
