import { test, expect, type Page } from "../fixtures";

// Every deep-zoom tile gets this 8px paper-colored JPEG, so the test doesn't
// depend on R2 (CI) or on the git-ignored public/map-tiles/ (local).
const TILE = Buffer.from(
  "/9j/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAgP/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCggIG//9k=",
  "base64"
);

async function openMap(page: Page, path = "/map") {
  await page.route(/\/map(-tiles|\/tiles)\/.+\.jpe?g$/, (route) =>
    route.fulfill({
      body: TILE,
      contentType: "image/jpeg",
      headers: { "access-control-allow-origin": "*" },
    })
  );
  const response = await page.goto(path);
  expect(response?.status()).toBe(200);
  await expect(page.locator('[data-ready="true"]')).toBeAttached();
  // the cover lifts once the map is in (two seconds at most)
  await expect(page.getByRole("status").filter({ hasText: "Unfolding the map" })).toBeHidden();
  await expect(page.locator('svg[aria-label="Buildings"] g[data-building]')).toHaveCount(23);
}

async function findBuilding(page: Page, query: string) {
  await page.getByRole("combobox", { name: "Find a place" }).fill(query);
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
    await expect(card.getByRole("region", { name: /in the paper.s photos/i })).toBeAttached();
    await expect(card.getByRole("link", { name: "Ask the archive about Gray Chapel" })).toHaveAttribute(
      "href",
      /^\/ask\?q=/
    );
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
  });

  test("takes a guided tour, one stop at a time", async ({ page }) => {
    await openMap(page);
    await page.getByRole("button", { name: "Take a guided tour" }).click();
    await page.getByRole("button", { name: /The Founding Walk/ }).click();
    const tour = page.getByRole("region", { name: "Tour: The Founding Walk" });
    await expect(tour.getByText("Stop 1 of 5")).toBeVisible();
    // the story takes the tour panel's place, and goes back to it. CI seeds
    // only three editions, so the stop's edition is answered here
    await page.route("**/api/editions/*", (route) => route.fulfill({ json: { articles: [] } }));
    await tour.getByRole("button", { name: "Read the whole story" }).click();
    await expect(tour).toBeHidden();
    await page.getByRole("button", { name: "Back to the tour" }).click();
    await expect(tour.getByText("Stop 1 of 5")).toBeVisible();
    await tour.getByRole("button", { name: "Next stop" }).click();
    await expect(tour.getByText("Stop 2 of 5")).toBeVisible();
    await tour.getByRole("button", { name: "Leave the tour" }).click();
    await expect(page.getByRole("button", { name: "Take a guided tour" })).toBeVisible();
  });

  test("shows one panel at a time beside the map", async ({ page }) => {
    await openMap(page);
    await page.getByRole("combobox", { name: "Find a place" }).fill("Gray Chapel");
    await page.keyboard.press("Enter");
    const card = page.getByRole("dialog");
    await expect(card.getByRole("heading", { name: "Gray Chapel" })).toBeVisible();
    await page.getByRole("button", { name: "Take a guided tour" }).click();
    await expect(page.getByRole("region", { name: "Guided tours" })).toBeVisible();
    await expect(card).toBeHidden();
  });

  test("lights the campus by year, and lists what was built since", async ({ page }) => {
    await openMap(page);
    await page.getByRole("button", { name: /In the news/ }).click();
    const years = page.getByRole("region", { name: "The campus in the news" });
    await expect(years.getByRole("slider", { name: "Year" })).toBeVisible();
    await expect(years.getByText(/issues? from 1950 in the archive/)).toBeVisible();
    await years.getByRole("button", { name: "Close the year slider" }).click();
    await page.getByRole("button", { name: "Built since 1936" }).click();
    await page.getByRole("button", { name: /Beeghly Library/ }).click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Beeghly Library" })).toBeVisible();
  });

  test("a tap on a building opens its card, not a story inside it", async ({ page, hasTouch }) => {
    test.skip(!hasTouch, "the tap's trailing click only follows a touch");
    await openMap(page);
    // the first building whose centre is the building itself, not the map's controls
    const spot = await page.evaluate(() => {
      for (const g of document.querySelectorAll<SVGGElement>("g[data-building]")) {
        const r = g.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const hit = document.elementFromPoint(x, y)?.closest("[data-building]");
        if (hit === g) return { x, y };
      }
      return null;
    });
    expect(spot).not.toBeNull();
    await page.touchscreen.tap(spot!.x, spot!.y);
    const card = page.getByRole("dialog");
    await expect(card.locator("#placard-title")).toBeVisible();
    // the card opens under the finger; the tap's click must not open its story
    await page.waitForTimeout(600);
    await expect(page.getByRole("button", { name: "Back to the building" })).toBeHidden();
  });

  test("keeps the open card in the address, and Back closes it", async ({ page }) => {
    await openMap(page);
    await findBuilding(page, "Gray Chapel");
    const card = page.getByRole("dialog");
    await expect(card.getByRole("heading", { name: "Gray Chapel" })).toBeVisible();
    await expect(page).toHaveURL(/\/map\?place=gray-chapel$/);

    await page.goBack();
    await expect(card).toBeHidden();
    await expect(page).toHaveURL(/\/map$/);
  });

  test("opens the card a link names", async ({ page }) => {
    await openMap(page, "/map?place=gray-chapel");
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Gray Chapel" })).toBeVisible();
  });

  test("is linked from the site header on wide screens", async ({ page, isMobile }) => {
    test.skip(isMobile, "phones reach the map from the footer");
    await page.goto("/about");
    await page.getByRole("link", { name: "Campus map, 1936" }).click();
    await expect(page).toHaveURL(/\/map$/);
  });
});
