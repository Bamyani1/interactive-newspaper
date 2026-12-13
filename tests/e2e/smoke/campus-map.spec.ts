import { test, expect, type Page } from "../fixtures";

// Every deep-zoom tile gets this 8px paper-colored JPEG, so the test doesn't
// depend on R2 (CI) or on the git-ignored public/map-tiles/ (local).
const TILE = Buffer.from(
  "/9j/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAgP/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCggIG//9k=",
  "base64"
);

async function openMap(page: Page) {
  await page.route(/\/map(-tiles|\/tiles)\/.+\.jpe?g$/, (route) =>
    route.fulfill({
      body: TILE,
      contentType: "image/jpeg",
      headers: { "access-control-allow-origin": "*" },
    })
  );
  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);
  await expect(page.locator('[data-ready="true"]')).toBeAttached();
  await expect(page.locator('svg[aria-label="Buildings"] g[data-building]')).toHaveCount(12);
}

async function findBuilding(page: Page, query: string) {
  await page.getByRole("combobox", { name: "Find a building" }).fill(query);
  await page.keyboard.press("Enter");
}

test.describe("campus map", () => {
  test("opens a building's card, with its photo and stories, and closes it", async ({ page }) => {
    await openMap(page);
    await expect(page).toHaveTitle(/Campus map, 1936/);
    await findBuilding(page, "Gray Chapel");
    const card = page.getByRole("dialog");
    await expect(card.getByRole("heading", { name: "Gray Chapel" })).toBeVisible();
    await expect(
      card.getByRole("button", { name: /open the story with this photo/i })
    ).toBeVisible();
    await expect(card.getByRole("heading", { name: "From the Transcript" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
  });

  test("steps through a guided tour", async ({ page }) => {
    await openMap(page);
    await page.getByRole("button", { name: "Take a guided tour" }).click();
    await page.getByRole("button", { name: /The Founding Walk/ }).click();
    await expect(page.getByText("Stop 1 of 3")).toBeVisible();
    await page.getByRole("button", { name: "Next stop" }).click();
    await expect(page.getByText("Stop 2 of 3")).toBeVisible();
    await page.getByRole("button", { name: "Exit tour" }).click();
    await expect(page.getByRole("button", { name: "Take a guided tour" })).toBeVisible();
  });

  test("switches between the restored print and the original scan", async ({ page }) => {
    await openMap(page);
    const original = page.getByRole("radio", { name: "Original scan" });
    await original.click();
    await expect(original).toHaveAttribute("aria-checked", "true");
    const restored = page.getByRole("radio", { name: "Restored print" });
    await restored.click();
    await expect(restored).toHaveAttribute("aria-checked", "true");
  });

  test("is linked from the site header on wide screens", async ({ page, isMobile }) => {
    test.skip(isMobile, "phones reach the map from the footer");
    await page.goto("/about");
    await page.getByRole("link", { name: "Campus map, 1936" }).click();
    await expect(page).toHaveURL(/\/map$/);
  });
});
