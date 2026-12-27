const { test, expect } = require("@playwright/test");
const { collectionEntry, openView } = require("./helpers/landing");
const first = require("../../web/app/views/all-start.json");

async function hold(page, pattern) {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route(pattern, async route => { await gate; await route.continue(); });
  return release;
}

test("Search accepts edits on the first tap, before scripts, with a single handoff", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const release = await hold(page, "**/app-core.js*");
  await page.goto("/");
  const search = page.locator("#results-search");
  const dock = page.locator('[data-mobile-nav="search"]');
  await dock.click();
  await expect(search).toBeFocused();
  await search.fill("Vidu");
  await expect(page.locator("#all-progress")).toContainText("Vidu");
  await dock.click();
  await expect(search).toHaveValue("Vidu");
  await search.fill("Ollama");
  await expect(page.locator("#all-progress")).toContainText("Ollama");
  await search.evaluate(input => input.setSelectionRange(1, 4));
  release();
  await expect(page.locator("#all-directory-grid h2").first()).toHaveText("Ollama");
  await expect(page.locator("#search-progress")).toBeHidden();
  await expect(search).toBeFocused();
  expect(await search.evaluate(input => [input.selectionStart, input.selectionEnd])).toEqual([1, 4]);
  await expect(page).toHaveURL(url => url.searchParams.get("q") === "Ollama");
  await page.goBack();
  await expect(page.locator("#front-door")).toBeVisible();
  await expect(page).toHaveURL(url => !url.search);
});

for (const via of ["tile", "direct"]) {
  test(`Everything ${via} has correctly ordered unscored links before the app loads`, async ({ page }) => {
    const release = await hold(page, "**/app-core.js*");
    await page.goto(via === "tile" ? "/" : "/?collection=all", { waitUntil: "commit" });
    if (via === "tile") await collectionEntry(page, "all").click();
    const links = page.locator("#all-start a");
    await expect(links.locator("h2")).toHaveText(first.map(row => row.name));
    await expect(page.locator("#front-door")).toBeHidden();
    await expect(page.locator("#all-start .score-ring")).toHaveCount(0);
    for (const [i, row] of first.entries()) {
      const url = new URL(await links.nth(i).getAttribute("href"), page.url());
      expect(url.searchParams.get("record")).toBe(row.ref);
    }
    await links.first().focus();
    release();
    await expect(page.locator("#all-directory-grid .card-open").first()).toBeFocused();
    await expect(page.locator("#all-start")).toBeHidden();
    await expect(page.locator("#all-directory-grid h2")).toHaveCount(24);
    expect((await page.locator("#all-directory-grid h2").allTextContents()).slice(0, 6)).toEqual(first.map(row => row.name));
  });
}

test("a saved search takes the last edit, with no alphabetical preview or stale query", async ({ page }) => {
  const release = await hold(page, "**/app-core.js*");
  await page.goto("/?collection=all&q=Ollama", { waitUntil: "commit" });
  const input = page.locator("#results-search");
  await expect(input).toHaveValue("Ollama");
  await input.fill("Kilo Code");
  await expect(page.locator("#all-start a")).toHaveCount(0);
  release();
  await expect(page.locator("#all-directory-grid h2").first()).toHaveText("Kilo Code");
  await expect(page).toHaveURL(url => url.searchParams.get("q") === "Kilo Code");
});

test("leaving an early search cancels the handoff and a late preview", async ({ page }) => {
  const release = await hold(page, "**/app/views/all-start.json*");
  const scripts = await hold(page, "**/app-core.js*");
  await page.goto("/");
  await collectionEntry(page, "all").click();
  await page.locator("#results-search").fill("Ollama");
  await openView(page, "taxonomy");
  scripts();
  release();
  await expect(page.locator("#taxonomy")).toBeVisible();
  await expect(page.locator("#all-start")).toBeHidden();
  await openView(page, "directory");
  await expect(page.locator("#front-door")).toBeVisible();
  await expect(page.locator("#results-search")).toHaveValue("");
});

test("a stalled primary index cannot starve other searches or trigger a premature suggestion", async ({ page }) => {
  const release = await hold(page, "**/app/search/models.json*");
  const paths = [];
  page.on("request", request => paths.push(new URL(request.url()).pathname));
  await page.goto("/?collection=models&q=ZyxwvutQzz");
  await expect(page.locator("#search-progress")).toBeVisible();
  await expect.poll(() => paths.includes("/app/search/systems.json")).toBe(true);
  expect(paths.indexOf("/app/search/models.json")).toBeLessThan(paths.indexOf("/app/search/systems.json"));
  expect(paths).not.toContain("/exclusions.json");
  release();
  await expect(page.locator(".empty-search a")).toBeVisible();
  await expect(page.locator("#search-progress")).toBeHidden();
  const indexes = paths.filter(path => path.startsWith("/app/search/"));
  expect(indexes).toHaveLength(8);
  expect(new Set(indexes).size).toBe(8);
});

test("a secondary index only updates the strip while the selected collection has results", async ({ page }) => {
  const release = await hold(page, "**/app/search/systems.json*");
  await page.goto("/?collection=models&q=Claude");
  await expect(page.locator("#search-progress")).toBeVisible();
  await page.waitForFunction(() => performance.getEntriesByType("resource").some(r => r.name.includes("/app/search/models.json")));
  const result = page.locator("#model-grid .card-open").first();
  await expect(result).toBeVisible();
  await result.focus();
  release();
  await expect(page.locator("#search-progress")).toBeHidden();
  await expect(result).toBeFocused();
});

test("optional first links can fail and a saved second page skips them entirely", async ({ page }) => {
  let attempts = 0;
  await page.route("**/app/views/all-start.json*", route => { ++attempts; return route.abort(); });
  await page.goto("/?collection=all");
  await expect(page.locator("#all-directory-grid .card-open")).toHaveCount(24);
  await page.goto("/?collection=all&page=2");
  await expect(page.locator("#all-directory-grid .card-open")).toHaveCount(24);
  await expect(page).toHaveURL(/page=2/);
  expect(attempts).toBe(1);
});

test("a saved search shows a late first match while other collections are still loading", async ({ page }) => {
  const releaseOthers = await hold(page, "**/app/{systems,inference,packs,robots,specifications,labs,models}.json*");
  const releaseRuntimes = await hold(page, "**/app/runtimes.json*");
  await page.goto("/?collection=all&q=Ollama");
  const grid = page.locator("#all-directory-grid");
  await expect(grid).toContainText("Loading the remaining collections");
  releaseRuntimes();
  await expect(grid.locator("h2").first()).toHaveText("Ollama");
  await expect(grid.locator(".card-open").first()).toBeEnabled();
  await expect(page.locator("#search-progress")).toBeVisible();
  releaseOthers();
  await expect(page.locator("#search-progress")).toBeHidden();
  await expect(grid.locator("h2").first()).toHaveText("Ollama");
  await expect(page).toHaveURL(/q=Ollama/);
});

test("an empty partial catalog waits for the remaining collections before declaring a miss", async ({ page }) => {
  const release = await hold(page, "**/app/models.json*");
  await page.goto("/?collection=all&q=ZyxwvutQzz");
  const grid = page.locator("#all-directory-grid");
  await expect(grid).toContainText("Loading the remaining collections");
  await expect(grid).not.toContainText("No matches");
  release();
  await expect(grid).toContainText("No matches for “ZyxwvutQzz”");
  await expect(page.locator("#search-progress")).toBeHidden();
});

test("a missing collection preserves an early query through partial results and retry", async ({ page }) => {
  const release = await hold(page, "**/app-core.js*");
  await page.route("**/app/models.json*", route => route.abort(), { times: 1 });
  await page.goto("/?collection=all", { waitUntil: "commit" });
  await page.locator("#results-search").fill("Ollama");
  release();
  await expect(page.locator("#load-status")).toContainText("Partial results");
  await expect(page.locator("#results-search")).toHaveValue("Ollama");
  await page.locator("#load-status button").click();
  await expect(page.locator("#load-status")).toBeHidden();
  await expect(page.locator("#all-directory-grid h2").first()).toHaveText("Ollama");
  await expect(page).toHaveURL(/q=Ollama/);
});

test("a return to mobile Home can still search before the remaining collections load", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const release = await hold(page, "**/app/models.json*");
  await page.goto("/?collection=systems");
  await expect(page.locator("#project-grid .card-open").first()).toBeVisible();
  await page.locator('[data-mobile-nav="home"]').click();
  await page.locator('[data-mobile-nav="search"]').click();
  const box = page.locator("#results-search");
  await expect(box).toBeFocused();
  await box.fill("Vidu S3");
  release();
  await expect(page.locator("#all-directory-grid")).toContainText("Vidu S3");
  await expect(box).toBeFocused();
  await expect(page).toHaveURL(url => url.searchParams.get("q") === "Vidu S3");
});
