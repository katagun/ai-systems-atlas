const { test, expect } = require("@playwright/test");
const { openCollection, openView } = require("./helpers/landing");
const { hold } = require("./helpers/requests");
const { decodeModelPayload, filterModels } = require("../../web/app-core.js");
const { models } = decodeModelPayload(require("../../web/app/models.json"));
const descriptions = require("../../web/app/views/model-descriptions.json");
const ordered = filterModels(models, { sort: "score" });

function track(page) {
  const paths = [];
  page.on("request", request => paths.push(new URL(request.url()).pathname));
  return paths;
}

for (const width of [390, 1440]) {
  for (const sort of ["score", "release"]) {
    test(`Models opens linked ${sort} cards before the catalog at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const paths = track(page);
      const release = await hold(page, "**/app-core.js*");
      const newest = sort === "release";
      const records = newest ? filterModels(models, { sort, reviewed: "1" }) : ordered;
      const url = newest ? "/?collection=models&reviewed=1&sort=release" : "/?collection=models";
      await page.goto(url, { waitUntil: "commit" });
      const cards = page.locator(".starting-models .model-card");
      await expect(cards.locator("h2")).toHaveText(records.slice(0, 6).map(model => model.name));
      // Relative to the document, as moving keyboard focus can scroll
      // the card into view independently of the layout.
      const cardTop = card => card.evaluate(element => element.getBoundingClientRect().top + window.scrollY);
      await page.evaluate(() => document.fonts.ready);
      const top = await cardTop(cards.first());
      const first = cards.first().getByRole("link");
      expect(new URL(await first.getAttribute("href"), page.url()).searchParams.get("record")).toBe("model:" + records[0].id);
      await first.focus();
      await expect.poll(() => paths.includes("/app/models.json")).toBe(true);
      release();
      const full = page.locator("#model-grid .model-card");
      await expect(full.locator("h2")).toHaveText(records.slice(0, 24).map(model => model.name));
      await expect(full.first().locator(".card-open")).toBeFocused();
      await expect(page.locator("#model-start")).toBeHidden();
      await page.evaluate(() => document.fonts.ready);
      expect(Math.abs(top - await cardTop(full.first()))).toBeLessThan(28);
      await expect(full.first().locator("p").filter({ hasText: records[0].description })).toBeVisible();
      expect(paths.filter(path => path === "/app/models.json")).toHaveLength(1);
      expect(paths).toContain("/app/views/model-marks.json");
      for (const path of ["/logos.json", "/app/views/model-descriptions.json", "/app/search/models.json"]) expect(paths).not.toContain(path);
    });
  }
}

test("typing while the model rows are pending carries the last input and focus into results", async ({ page }) => {
  const release = await hold(page, "**/app/models.json*");
  await page.goto("/?collection=models");
  const early = page.locator("#model-start-search");
  await early.fill("Vidu");
  await early.fill("Claude Sonnet 4.6");
  release();
  await expect(page.locator("#results-search")).toHaveValue("Claude Sonnet 4.6");
  await expect(page.locator("#results-search")).toBeFocused();
  await expect(page.locator("#model-grid .card-open").first()).toContainText("Claude Sonnet 4.6");
  await expect(page).toHaveURL(url => url.searchParams.get("q") === "Claude Sonnet 4.6");
});

test("a late first batch cannot replace a different view", async ({ page }) => {
  const release = await hold(page, "**/app/views/model-start.json*");
  await page.goto("/?collection=models");
  await expect(page.locator("#model-grid .card-open").first()).toBeVisible();
  await openView(page, "taxonomy");
  release();
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#taxonomy")).toBeVisible();
  await expect(page.locator("#model-start")).toBeHidden();
});

test("an unavailable first batch and optional artwork still leave full cards", async ({ page }) => {
  await page.route(/\/model-(start|marks)\.json/, route => route.abort());
  await page.goto("/?collection=models");
  await expect(page.locator("#model-grid .card-open")).toHaveCount(24);
  await expect(page.locator("#model-grid .card-monogram").first()).toBeVisible();
  await expect(page.locator("#load-status")).toBeHidden();
});

test("a slow description response updates the current page in place only once", async ({ page }) => {
  const paths = track(page);
  const release = await hold(page, "**/model-descriptions.json*");
  await page.goto("/?collection=models&page=2");
  await expect(page.locator("#model-grid [data-model-description]").first()).toBeVisible();
  await page.locator("#model-pager [data-pager-next]").click();
  const row = ordered.slice(48, 72).find(model => descriptions[model.id]);
  const button = page.locator(`#model-grid [data-model="${row.id}"]`);
  await button.focus();
  release();
  await expect(page.locator(`[data-model-description="${row.id}"]`)).toHaveText(descriptions[row.id]);
  await expect(button).toBeFocused();
  await expect(page).toHaveURL(/page=3/);
  expect(paths.filter(path => path === "/app/views/model-descriptions.json")).toHaveLength(1);
  expect(paths).not.toContain("/app/views/model-start.json");
});

test("failed descriptions can be retried without losing pagination or opening a dialog", async ({ page }) => {
  await page.route("**/model-descriptions.json*", route => route.abort(), { times: 1 });
  await page.goto("/?collection=models&page=2");
  const retry = page.getByRole("button", { name: "Retry descriptions" }).first();
  await retry.click();
  await expect(page.locator("#model-grid")).not.toContainText("Description unavailable");
  await expect(page.locator("#record-dialog")).toBeHidden();
  await expect(page).toHaveURL(/page=2/);
});

test("an empty search can recover matches in unavailable model descriptions", async ({ page }) => {
  const row = models.find(model => descriptions[model.id]);
  const term = "zyxwvutqdesc";
  let attempts = 0;
  await page.route("**/model-descriptions.json*", route => {
    if (++attempts === 1) return route.abort();
    return route.fulfill({ json: { ...descriptions, [row.id]: term } });
  });
  await page.goto(`/?collection=all&q=${term}`);
  const grid = page.locator("#all-directory-grid");
  const retry = page.getByRole("button", { name: "Retry model descriptions" });
  await expect(retry).toBeVisible();
  await expect(grid.getByRole("link", { name: "Suggest it for review" })).toHaveCount(0);
  await retry.click();
  await expect(grid.locator("h2")).toHaveText([row.name]);
  expect(attempts).toBe(2);
});

test("a stale description file arriving before model cards can be retried from partial results", async ({ page }) => {
  const release = await hold(page, "**/app/models.json*");
  await page.route("**/model-descriptions.json*", route => route.fulfill({ json: {} }), { times: 1 });
  await page.goto("/?collection=all&q=Reachy");
  await page.waitForFunction(() => typeof modelDescriptions !== "undefined");
  release();
  const retry = page.getByRole("button", { name: "Retry model descriptions" });
  await expect(retry).toBeVisible();
  await expect(page.locator("#all-directory-grid h2")).toContainText(["Reachy Mini"]);
  await retry.focus();
  await page.locator("#results-search").focus();
  await expect(retry).toBeHidden();
  await expect(page).toHaveURL(/q=Reachy/);
});

test("a pending description does not prevent opening the model or switching collections", async ({ page }) => {
  const release = await hold(page, "**/model-descriptions.json*");
  const model = ordered.slice(24, 48).find(row => descriptions[row.id]);
  await page.goto("/?collection=models&page=2");
  await page.locator(`#model-grid [data-model="${model.id}"]`).click();
  await expect(page.locator("#record-dialog h1")).toHaveText(model.name);
  await page.keyboard.press("Escape");
  await openCollection(page, "systems");
  release();
  await expect(page.locator("#project-grid .card-open").first()).toBeVisible();
  await expect(page.locator("#project-grid")).not.toContainText(descriptions[model.id]);
});

test("filtered, record and comparison links skip the default first batch", async ({ page }) => {
  const paths = track(page);
  await page.goto("/?collection=models&modality=image");
  await expect(page.locator("#model-grid .card-open").first()).toBeVisible();
  await page.goto("/?record=model:" + ordered[0].id);
  await expect(page.locator("#record-dialog h1")).toHaveText(ordered[0].name);
  await page.goto("/?compare=model:" + ordered.slice(0, 2).map(row => row.id).join(","));
  await expect(page.locator("#comparison-dialog")).toBeVisible();
  expect(paths).not.toContain("/app/views/model-start.json");
});

test("the Models tile shows the leading scores while data is still in flight", async ({ page }) => {
  const release = await hold(page, "**/app/models.json*");
  await page.goto("/");
  await page.locator('[data-tile="models"] .tile-open').click();
  await expect(page.locator(".starting-models h2").filter({ hasText: ordered[0].name }).first()).toBeVisible();
  release();
  await expect(page.locator("#model-grid h2").first()).toHaveText(ordered[0].name);
  await page.goBack();
  await expect(page.locator("#front-door")).toBeVisible();
});

test("leaving the newest preview keeps the next view when Models arrives", async ({ page }) => {
  const release = await hold(page, "**/app/models.json*");
  await page.goto("/");
  await page.locator('[data-open-stage="model"]:visible').first().click();
  await expect(page.locator("#model-start-title")).toHaveText("Newest reviewed models");
  await openView(page, "taxonomy");
  await expect(page.locator("#taxonomy")).toBeVisible();
  release();
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#taxonomy")).toBeVisible();
  await expect(page.locator("#model-start")).toBeHidden();
});

test("a direct page skips the home tiles and requests its descriptions alongside the catalog", async ({ page }) => {
  const paths = track(page);
  const release = await hold(page, "**/app-core.js*");
  await page.goto("/?collection=models&page=2", { waitUntil: "commit" });
  await expect.poll(() => paths.includes("/app/views/model-descriptions.json")).toBe(true);
  await expect(page.locator("#front-door")).toBeHidden();
  await expect(page.locator("#load-status")).toBeVisible();
  release();
  await expect(page.locator("#model-grid .card-open")).toHaveCount(24);
  await expect(page.locator("#model-grid .model-card").first()).toBeVisible();
  expect(paths.filter(path => path === "/app/views/model-descriptions.json")).toHaveLength(1);
});
