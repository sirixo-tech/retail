import { expect, test } from "@playwright/test";

const MOCK_INITIAL_PAYLOAD = {
  data: {
    store: {
      id: "store-tv-1",
      name: "SelfX Express Kitchen",
      slug: "demo-store",
      city: "Hyderabad",
      order_prefix: "SX",
    },
    board_settings: {
      enabled: true,
      show_order_number: true,
      sound_on_ready: true,
      headline: "Customer Token Collection Display · Zero PII Public Screen",
    },
    settings: {
      enabled: true,
      theme: "dark",
      sound_alert: true,
      announcement_text:
        "Please present your receipt or token at the pickup counter.",
      collection_instructions: "Collect at Pickup Counter",
    },
    business_date: "20261111",
    ready: [
      {
        id: "ord-101",
        token_number: 101,
        display_token: "101",
        token_display: "101",
        order_number: "SX-101",
        channel: "counter",
        fulfillment: "counter",
        state: "ready",
        updated_at: "2026-11-11T10:04:00.000Z",
      },
      {
        id: "ord-102",
        token_number: 102,
        display_token: "102",
        token_display: "102",
        order_number: "SX-102",
        channel: "online",
        fulfillment: "pickup",
        state: "ready",
        updated_at: "2026-11-11T10:02:00.000Z",
      },
    ],
    preparing: [
      {
        id: "ord-105",
        token_number: 105,
        display_token: "105",
        token_display: "105",
        order_number: "SX-105",
        channel: "kiosk",
        fulfillment: "pickup",
        state: "preparing",
        updated_at: "2026-11-11T10:00:00.000Z",
      },
      {
        id: "ord-106",
        token_number: 106,
        display_token: "106",
        token_display: "106",
        order_number: "SX-106",
        channel: "online",
        fulfillment: "pickup",
        state: "preparing",
        updated_at: "2026-11-11T09:30:00.000Z", // overdue -> capped at 95%
      },
    ],
    server_time: "2026-11-11T10:05:00.000Z",
  },
};

test.describe("Customer Token Display — Classic & Animated Themes (1920x1080)", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test("renders ClassicBoard at 1920x1080 with existing layout and zero console errors", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await page.route("**/api/v1/order-board*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(MOCK_INITIAL_PAYLOAD),
      }),
    );

    await page.goto("/order-board?theme=classic");

    await expect(page.getByText("SelfX Express Kitchen")).toBeVisible();
    await expect(page.getByText("Ready · Please Collect")).toBeVisible();
    await expect(page.getByText("#101")).toBeVisible();
    await expect(page.getByText("#102")).toBeVisible();
    await expect(page.getByText("#105")).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });

  test("renders AnimatedBoard at 1920x1080 with hero card, progress bars <= 95%, and Calling Now overlay", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    let pollCount = 0;
    await page.route("**/api/v1/order-board*", (route) => {
      pollCount += 1;
      if (pollCount === 1) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(MOCK_INITIAL_PAYLOAD),
        });
      }
      // Second fetch: ord-105 moves to ready, ord-102 is collected
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            ...MOCK_INITIAL_PAYLOAD.data,
            ready: [
              {
                id: "ord-105",
                token_number: 105,
                display_token: "105",
                token_display: "105",
                order_number: "SX-105",
                channel: "kiosk",
                fulfillment: "pickup",
                state: "ready",
                updated_at: "2026-11-11T10:05:10.000Z",
              },
              MOCK_INITIAL_PAYLOAD.data.ready[0],
            ],
            preparing: [MOCK_INITIAL_PAYLOAD.data.preparing[1]],
            server_time: "2026-11-11T10:05:10.000Z",
          },
        }),
      });
    });

    await page.goto("/order-board?theme=animated");

    await expect(page.getByTestId("animated-order-board")).toBeVisible();
    await expect(page.getByTestId("hero-token-numeral")).toContainText("#101");
    await expect(page.getByTestId("secondary-ready-card")).toContainText(
      "#102",
    );

    // Check progress bar cap <= 95%
    const progressFills = page.getByTestId("preparing-progress-fill");
    await expect(progressFills).toHaveCount(2);
    const secondProgress = await progressFills
      .nth(1)
      .getAttribute("data-progress");
    expect(Number(secondProgress)).toBeLessThanOrEqual(95);

    // Trigger manual refresh to simulate next poll where #105 becomes ready and #102 is collected
    await page.getByTitle("Refresh Now").click();

    // Recently collected should show #102
    await expect(page.getByTestId("recently-collected-token")).toContainText(
      "#102",
    );

    // After 1.5s batch window, Calling Now overlay pops in with #105
    await expect(page.getByTestId("calling-now-overlay")).toBeVisible({
      timeout: 3000,
    });
    await expect(page.getByTestId("calling-token-numeral")).toContainText(
      "#105",
    );

    expect(consoleErrors).toEqual([]);
  });

  test("supports Public TV Link with store slug on animated theme", async ({
    page,
  }) => {
    await page.route(
      "**/api/v1/public/stores/demo-store/order-board*",
      (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(MOCK_INITIAL_PAYLOAD),
        }),
    );

    await page.goto("/order-board?slug=demo-store&theme=animated");
    await expect(page.getByTestId("animated-order-board")).toBeVisible();
    await expect(page.getByTestId("hero-token-numeral")).toContainText("#101");
  });
});
