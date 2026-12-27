const { test, expect } = require("@playwright/test");
const { openCollection, openView } = require("./helpers/landing");

function requests(page) {
  const paths = [];
  page.on("request", request => paths.push(new URL(request.url()).pathname));
  return paths;
}

for (const width of [390, 1440]) {
  test(`the ${width}px landing page needs no catalog scripts, collection rows or hidden reports`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const paths = requests(page);
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.locator("[data-tile]")).toHaveCount(9);
    expect(paths.filter(path => path.endsWith(".json")).sort()).toEqual(["/app/views/home-marks.json", "/app/views/home.json"]);
    expect(paths.filter(path => path.endsWith(".js"))).toEqual(["/home.js"]);
    expect(paths).not.toContain("/catalog.css");
    expect(await page.locator("*").count()).toBeLessThan(1500);
    await expect(page.locator("#finder-content *, #system-deployment-content *, #model-access-content *")).toHaveCount(0);
  });
}

for (const [path, target, allowed] of [
  ["?view=taxonomy", "#taxonomy.is-active", []],
  ["?view=api", "#api.is-active", []],
  ["?view=explore", "#explore.is-active", ["runtimes"]],
  ["?collection=labs", "#lab-grid .card-open", ["labs"]],
  ["?collection=models", "#model-grid .card-open", ["models"]],
  ["?view=unknown&collection=models", "#model-grid .card-open", ["models"]],
  ["?collection=systems", "#project-grid .card-open", ["systems"]],
  ["?view=finder", "#finder-content .finder-goal", ["systems", "runtimes", "inference"]],
]) {
  test(`${path} fetches only collections it uses`, async ({ page }) => {
    const paths = requests(page);
    await page.goto("/" + path);
    await expect(page.locator(target).first()).toBeVisible();
    expect(paths.filter(p => p === "/catalog.css")).toHaveLength(1);
    expect(paths.filter(p => /^\/app\/[^/]+\.json$/.test(p)).sort()).toEqual(allowed.map(k => `/app/${k}.json`).sort());
  });
}

for (const name of ["systems", "models", "labs", "robots", "specifications", "packs", "inference", "runtimes"]) {
  test(`a failed ${name} request is isolated and retryable`, async ({ page }) => {
    const paths = requests(page);
    const url = `/app/${name}.json`;
    await page.route(`**${url}*`, route => route.abort(), { times: 1 });
    await page.goto(`/?collection=${name}`);
    await expect(page.locator("#load-status")).toContainText(name);
    await expect(page.locator("#front-door")).toBeVisible();
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.locator(`#${name}-directory-panel .project-card`).first()).toBeVisible();
    await expect(page.locator("#load-status")).toBeHidden();
    await openView(page, "directory");
    await openCollection(page, name);
    expect(paths.filter(path => path === url)).toHaveLength(2);
    expect(paths.filter(path => path === "/taxonomy.json")).toHaveLength(1);
  });
}

test("a missing collection leaves the other search results usable and recovers in place", async ({ page }) => {
  await page.route("**/app/models.json*", route => route.abort(), { times: 1 });
  await page.goto("/?collection=all");
  await expect(page.locator("#all-directory-grid .project-card").first()).toBeVisible();
  await expect(page.locator("#load-status")).toContainText("Partial results");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator("#load-status")).toBeHidden();
  await expect(page.locator("#all-directory-result-count")).toContainText(String(require("../../web/app/views/home.json").tiles.find(t => t.id === "all").count));
});

test("late data cannot take over from the reader’s newer choice", async ({ page }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route("**/app/models.json*", async route => { await held; await route.continue(); });
  await page.goto("/?collection=systems");
  const loading = page.waitForRequest("**/app/models.json*");
  await page.locator('#scope-strip [data-open-collection="models"]').click();
  await loading;
  await openView(page, "taxonomy");
  await expect(page.locator("#taxonomy")).toBeVisible();
  release();
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#taxonomy")).toBeVisible();
  await expect(page).toHaveURL(/view=taxonomy/);
  await openView(page, "directory");
  await openCollection(page, "models");
  await expect(page.locator("#model-grid .card-open").first()).toBeVisible();
});

test("early typing previews names and hands the last query to full search", async ({ page }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route("**/app-core.js*", async route => { await held; await route.continue(); });
  await page.goto("/");
  await page.locator("#door-search").fill("Vidu");
  await expect(page.locator("#name-preview")).toContainText("Vidu S3");
  await page.locator("#door-search").fill("Ollama");
  await expect(page.locator("#name-preview")).toContainText("Ollama");
  release();
  await expect(page.locator("#results-search")).toHaveValue("Ollama");
  await expect(page.locator("#all-directory-grid .project-card").first()).toContainText("Ollama");
  await expect(page.locator("#name-preview")).toBeHidden();
});

for (const file of ["home.json", "catalog.css", "app-core.js", "app.js", "taxonomy.json"]) {
  test(`the page can retry ${file} without reloading`, async ({ page }) => {
    // Firefox can request the script again after a preload fails. Keep
    // the resource offline until the reader actually sees the retry action.
    const pattern = `**/${file}*`;
    await page.route(pattern, route => route.abort());
    await page.goto(file === "home.json" ? "/" : "/?collection=models");
    const retry = page.getByRole("button", { name: "Retry" });
    await expect(retry).toBeVisible();
    await page.unroute(pattern);
    await retry.click();
    await expect(page.locator(file === "home.json" ? "[data-tile]" : "#model-grid .project-card").first()).toBeVisible();
  });
}

test("a slow collection leaves unrelated results usable", async ({ page }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route("**/app/models.json*", async route => { await held; await route.continue(); });
  await page.goto("/?collection=all");
  await expect(page.locator("#all-directory-result-count")).toContainText("Loading more");
  await expect(page.locator("#all-directory-grid .project-card").first()).toBeVisible();
  await page.locator("#results-search").fill("Vidu S3");
  release();
  await expect(page.locator('#all-directory-grid [data-model="model-shengshu-vidu-s3-avatar"]')).toBeVisible();
  await expect(page.locator("#all-directory-result-count")).not.toContainText("Loading more");
});

test("a failed collection can recover by opening it directly before returning to All", async ({ page }) => {
  await page.route("**/app/models.json*", route => route.abort(), { times: 1 });
  await page.goto("/?collection=all");
  await expect(page.locator("#load-status")).toContainText("Partial results");
  await openCollection(page, "models");
  await expect(page.locator("#model-grid .project-card").first()).toBeVisible();
  await openCollection(page, "all");
  await expect(page.locator("#all-directory-result-count")).not.toContainText("Partial results");
  await expect(page.locator("#load-status")).toBeHidden();
});

test("the phone retry control leaves the bottom navigation accessible", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/app/models.json*", route => route.abort(), { times: 1 });
  await page.goto("/?collection=models");
  const retry = page.getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  const status = await page.locator("#load-status").boundingBox();
  const navigation = await page.locator("#mobile-nav").boundingBox();
  expect(status.y + status.height).toBeLessThan(navigation.y);
  await retry.click();
  await expect(page.locator("#model-grid .card-open").first()).toBeVisible();
});

test("malformed asset stamps cannot add URL parameters to scripts or data", async ({ page }) => {
  await page.route("**/?collection=models", async route => {
    const response = await route.fetch();
    const body = (await response.text()).replaceAll(':"BUILD"', ':"bad&extra=value"');
    await route.fulfill({ response, body });
  });
  const urls = [];
  page.on("request", request => urls.push(new URL(request.url())));
  await page.goto("/?collection=models");
  await expect(page.locator("#model-grid .card-open").first()).toBeVisible();
  for (const path of ["/app-core.js", "/app.js", "/app/models.json"]) {
    const matches = urls.filter(url => url.pathname === path);
    expect(matches.length).toBeGreaterThan(0);
    for (const url of matches) expect(url.search).toBe("");
  }
});
