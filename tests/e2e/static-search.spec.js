const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { searchCatalog, searchPages, searchShell, namedPage, searchBucket } = require("../../scripts/build_search_pages.mjs");

// Exercise the same deploy-time transformations on a small fixture. Ordinary
// browser tests serve the committed, intentionally unstamped application.
const root = path.resolve(__dirname, "../../web");
const catalog = searchCatalog(root);
const buckets = searchPages({ ...catalog, names: ["Ollama", "Claude"] });
const item = buckets[searchBucket("ollama")].ollama;
const route = "/search/" + item.path + "/";
const shell = fs.readFileSync(path.join(root, "index.html"), "utf8");
const preview = namedPage(searchShell(shell, "BUILD", true), item);

async function hold(page, pattern) {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route(pattern, async request => { await gate; await request.continue(); });
  return release;
}

test.beforeEach(async ({ page }) => {
  await page.route(url => url.pathname === route || url.pathname === "/", request =>
    request.fulfill({ contentType: "text/html", body: new URL(request.request().url()).pathname === route
      ? preview : searchShell(shell, "BUILD") }));
  await page.route("**/search/data/*.json*", request => {
    const index = Number(new URL(request.request().url()).pathname.split("/").pop().split(".")[0]);
    return request.fulfill({ json: buckets[index] });
  });
});

for (const url of [route, "/?collection=all&q=Ollama"]) {
  test(`ranked links survive slow catalog and index downloads on ${url}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const scripts = await hold(page, "**/app-core.js*");
    const index = await hold(page, "**/app/search/systems.json*");
    await page.goto(url, { waitUntil: "commit" });
    const links = page.locator("#all-start a");
    await expect(links.locator("h2")).toHaveText(item.rows.map(row => row[1]));
    await expect(page.locator("#results-search")).toHaveValue("Ollama");
    await links.first().focus();
    scripts();
    const grid = page.locator("#all-directory-grid");
    await expect(grid.locator("a[data-first-entry]").first()).toBeFocused();
    await expect(grid.locator("h2")).toHaveText(item.rows.map(row => row[1]));
    await expect(page.locator("#all-directory-result-count")).toContainText(item.count + " entries");
    index();
    await expect(grid.locator(".card-open").first()).toBeFocused();
    await expect(grid.locator("h2")).toHaveText(item.rows.map(row => row[1]));
    await expect(page.locator("#search-permalink")).toHaveAttribute("href", "search/" + item.path + "/");
    await expect(page.locator("#search-progress")).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("a direct search works before the loader and keeps an early edit", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const styles = await hold(page, "**/styles.css*");
  const release = await hold(page, "**/home.js*");
  await page.goto(route, { waitUntil: "commit" });
  const input = page.locator("#results-search");
  await expect(page.locator("#all-start a").first()).toContainText("Ollama");
  const top = await input.evaluate(node => node.getBoundingClientRect().top);
  styles();
  await page.waitForFunction(() => !document.getElementById("search-critical"));
  const styledTop = await input.evaluate(node => node.getBoundingClientRect().top);
  expect(Math.abs(styledTop - top)).toBeLessThan(6);
  await input.fill("Kilo Code");
  release();
  await expect(page.locator("#all-directory-grid h2").first()).toHaveText("Kilo Code");
  await expect(input).toBeFocused();
  await expect(page).toHaveURL(url => url.pathname === "/" && url.searchParams.get("q") === "Kilo Code");
});

test("a preview link opens a record and Back returns to the same search", async ({ page }) => {
  const release = await hold(page, "**/app-core.js*");
  await page.goto(route, { waitUntil: "commit" });
  await page.locator("#all-start a").first().click({ noWaitAfter: true });
  await page.waitForURL(url => url.searchParams.get("record") === item.rows[0][0], { waitUntil: "commit" });
  release();
  await expect(page.locator("#record-dialog[open] h1")).toHaveText("Ollama");
  await page.goBack();
  await expect(page.locator("#all-directory-grid h2").first()).toHaveText("Ollama");
  await expect(page.locator("#results-search")).toHaveValue("Ollama");
});

test("a late snapshot cannot overwrite an edit and failures fall back to normal search", async ({ page }) => {
  const release = await hold(page, "**/search/data/*.json*");
  await page.goto("/?q=Ollama", { waitUntil: "commit" });
  await page.locator("#results-search").fill("Claude");
  release();
  await expect(page.locator("#all-directory-grid h2").first()).toContainText(/Claude/i);
  await page.route("**/search/data/*.json*", request => request.abort());
  await page.goto("/?q=Ollama");
  await expect(page.locator("#all-directory-grid .card-open").first()).toBeVisible();
  await expect(page.locator("#search-permalink")).toBeHidden();
});

test("paged and scoped URLs bypass mixed previews", async ({ page }) => {
  const requests = [];
  page.on("request", request => { if (request.url().includes("/search/data/")) requests.push(request.url()); });
  await page.goto("/?collection=all&q=Ollama&page=2");
  await expect(page.locator("#search-progress")).toBeHidden();
  await expect(page).toHaveURL(/page=2/);
  await page.goto("/?collection=models&q=Claude");
  await expect(page.locator("#model-grid .card-open").first()).toBeVisible();
  expect(requests).toEqual([]);
});
