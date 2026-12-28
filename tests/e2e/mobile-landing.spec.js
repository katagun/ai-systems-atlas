const { test, expect } = require("@playwright/test");
const { openCollection, openView, searchAll } = require("./helpers/landing");
const { expectTouchTargets } = require("./helpers/layout");
const { hold } = require("./helpers/requests");
const { clearControl, searchBox } = require("./helpers/results");

for (const theme of ["light", "dark"]) {
  test(`mobile Elements families, compact collections and dock fit in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const familyTabs = page.locator("[data-element-family-tab]");
    await expect(familyTabs).toHaveText([/^Agents \d+$/, /^Memory \d+$/, /^Assistants \d+$/]);
    await expect(familyTabs.first()).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('.element-group[data-element-family="agent_system"]')).toBeVisible();
    for (const width of [320, 390, 767]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(page.locator("#mobile-nav")).toBeInViewport();
      await expect(page.locator(".door-search")).toBeVisible();
      await expect(page.locator(".door-jobs")).toBeVisible();
      await expect(page.locator(".site-header .tabs")).toBeHidden();
      for (const family of ["agent_system", "assistant_system", "memory_system"]) {
        await page.locator(`[data-element-family-tab="${family}"]`).click();
        await expect(page.locator(".element-group:visible")).toHaveCount(1);
        await expect(page.locator(`.element-group[data-element-family="${family}"]`)).toBeVisible();
      }
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await expectTouchTargets(page.locator("#mobile-nav button, [data-element-family-tab]"), width);
      const tiles = page.locator("#collection-tiles .tile-open");
      await expectTouchTargets(tiles, width);
      expect(await tiles.evaluateAll(buttons => buttons.every(button =>
        button.clientWidth >= button.closest("#collection-tiles").clientWidth - 2 && button.scrollWidth <= button.clientWidth,
      ))).toBe(true);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      expect(await page.locator(".collection-index-heading").evaluate(el => el.getBoundingClientRect().top)).toBeLessThan(760);
    }
    await openCollection(page, "models");
    await expect(page.locator("#models-directory-panel")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#front-door")).toBeVisible();
    for (const width of [768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.locator("#mobile-nav")).toBeHidden();
      await expect(page.locator(".element-group:visible")).toHaveCount(1);
      await expect(page.locator('.element-group[data-element-family="memory_system"]')).toBeVisible();
      await expect(familyTabs).toHaveCount(3);
      await expect(page.locator(".door-search")).toBeVisible();
      await expect(page.locator(".site-header #theme-toggle")).toBeVisible();
    }
  });
}

test("mobile navigation restores a role list through history and handles More focus", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?element=coding_agent&elementRecord=aider");
  await expect(page.locator("#record-dialog")).toBeVisible();
  await expect(page.locator("#record-dialog h1")).toHaveText("Aider");
  await expect(page).toHaveURL(/role=coding_agent/);
  await expect(page).toHaveURL(/layout=list/);
  await expect(page).not.toHaveURL(/element=/);
  await page.locator("#record-dialog .dialog-close").click();
  await expect(page).not.toHaveURL(/record=/);
  await page.locator('[data-mobile-nav="search"]').click();
  await expect(page.locator("#results-search")).toBeFocused();
  await expect(page).toHaveURL(/role=coding_agent/);
  await expect(page.locator('[data-mobile-nav="search"]')).not.toHaveAttribute("aria-current", "page");
  await page.locator('[data-mobile-nav="explore"]').click();
  await expect(page).toHaveURL(/view=explore/);
  await page.goBack();
  await expect(page).toHaveURL(/role=coding_agent/);
  await expect(page.locator("#project-grid")).toContainText("Aider");
  await page.locator('[data-mobile-nav="home"]').click();
  await expect(page.locator("#front-door")).toBeVisible();
  await expect(page).not.toHaveURL(/element=/);
  await openView(page, "finder");
  await expect(page.locator('[data-mobile-nav="finder"]')).toHaveAttribute("aria-current", "page");
  await openView(page, "explore");
  await expect(page).toHaveURL(/view=explore/);
  await page.goBack();
  await expect(page.locator("#finder")).toHaveClass(/is-active/);
  await openView(page, "api");
  await expect(page.locator("#api")).toHaveClass(/is-active/);
  await page.locator('[data-mobile-nav="more"]').click();
  await page.locator("#theme-toggle").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-mobile-nav="more"]')).toBeFocused();
  await page.locator('[data-mobile-nav="more"]').click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator("#mobile-more")).not.toBeVisible();
  await expect(page.locator(".site-header #theme-toggle")).toBeVisible();
  expect(errors).toEqual([]);
});

test("mobile overlays and the page footer remain above the bottom navigation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?collection=systems&family=agent_system&role=coding_agent");
  await page.locator('#project-grid [data-compare-id="aider"]').click();
  await expect(page.locator("#comparison-tray")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const dock = await page.locator("#mobile-nav").boundingBox();
  const tray = await page.locator("#comparison-tray").boundingBox();
  expect(tray.y + tray.height).toBeLessThanOrEqual(dock.y);
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
  expect(await page.locator("footer").evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(dock.y);
});

test("the dock steps aside for a keyboard-sized viewport change while searching", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Keep the first tap and resize in the editable preview until we have
  // checked the dock, then hand the focused field to the full catalog.
  const release = await hold(page, "**/app-core.js*");
  await page.goto("/");
  await page.locator('[data-mobile-nav="search"]').click();
  await searchAll(page, "Ollama");
  const dock = page.locator("#mobile-nav");
  const search = searchBox(page, "all");
  await expect(search).toBeFocused();
  await expect(dock).toBeVisible();
  // Chromium desktop cannot summon an OS keyboard; exercise the browser
  // viewport signal that the app listens for, including restoration.
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport, "height", { configurable: true, value: 450 });
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
  await expect(dock).toBeHidden();
  await expect(search).toBeFocused();
  release();
  await expect(page.locator("#all-directory-panel")).toBeVisible();
  await expect(dock).toBeHidden();
  await expect(search).toBeFocused();
  await page.evaluate(() => {
    delete window.visualViewport.height;
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
  await expect(dock).toBeVisible();
});

// #478's phone behaviour, on Task 3's controls (ruling R-T3-13): the
// filters stay in the closed sheet, the Filters button counts what is set,
// each constraint is a chip, and the bar names the current sort, so the
// first card is above the dock and nothing hides why the list is narrowed.
test("a phone keeps filters closed, shows them as chips, and searches the collection on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?reviewed=1&sort=release&collection=models");
  await expect(page.locator("#model-grid .project-card").first()).toBeVisible();
  await expect(page.locator("#filters-button .filters-count")).toHaveText("1");
  await expect(page.locator("#filter-sheet")).not.toHaveAttribute("open", "");
  await expect(page.locator("#model-type-filter")).toBeHidden();
  await expect(page.locator("#filter-chips")).toContainText("Review: Atlas reviewed");
  const options = page.locator(".options-caption");
  await expect(options).toHaveText("Release · Cards");
  await options.click();
  await expect(page.locator("#sort-filter")).toBeVisible();
  await expect(page.locator("#sort-filter")).toHaveValue("release");
  await page.keyboard.press("Escape");
  await expect(options).toBeFocused();
  await expect(clearControl(page)).toHaveText("Clear filters");
  const dock = await page.locator("#mobile-nav").boundingBox();
  const card = await page.locator("#model-grid .project-card").first().boundingBox();
  expect(card.y).toBeLessThan(dock.y);
  const padding = await page.locator("#results-search").evaluate(el => parseFloat(getComputedStyle(el).paddingRight));
  expect(padding).toBeLessThan(40);
  await page.locator("#filter-chips [data-chip-key='reviewed']").click();
  await expect(page).not.toHaveURL(/reviewed=/);
  await expect(page.locator("#filters-button .filters-count")).toHaveText("");
  await page.locator('[data-mobile-nav="search"]').click();
  await expect(page.locator("#results-search")).toBeFocused();
  await expect(page).toHaveURL(/collection=models/);
  await page.locator('[data-mobile-nav="home"]').click();
  await expect(page.locator("#front-door")).toBeVisible();
  await page.locator('[data-mobile-nav="search"]').click();
  await expect(page).toHaveURL(/collection=all/);
  await expect(page.locator("#results-search")).toBeFocused();
  await expect(page.locator('[data-mobile-nav="search"]')).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#filters-button")).toBeHidden();
});
