/* global loadedDetail, state */
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { decodeModelPayload } = require("../../web/app-core.js");
const { collectionEntry, openCollection, openView, searchAll } = require("./helpers/landing");
const { closeRecord, recordHeading, recordView, search } = require("./helpers/results");

const VIEWS = ["Catalog", "Find your fit", "Concepts", "Published data"];

test("every view and a detail dialog render without console or page errors", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });

  await page.goto("/");
  await expect(collectionEntry(page, "all")).toBeVisible();
  for (const view of VIEWS) {
    if (view === "Concepts" || view === "Published data") {
      await page.locator(".docs-button").click();
      await page.getByRole("button", { name: view, exact: true }).click();
    } else {
      await page.getByRole("button", { name: view, exact: true }).click();
    }
  }
  await openView(page, "directory");
  await searchAll(page, "Kilo Code");
  await page.locator('#all-directory-grid [data-project="kilo-code"]').click();
  await expect(recordHeading(page, "system")).toHaveText("Kilo Code");

  expect(errors).toEqual([]);
});

// Opening a dialog paints the summary first. Its longest text can arrive
// with the detail payload or, for systems, the separate license evidence.
async function loadedDialog(page, kind, id) {
  const dialog = recordView(page, kind);
  await expect(dialog, `${kind} ${id} opens`).toBeVisible();
  await expect(dialog).toHaveAttribute("data-record-id", id);
  await page.waitForFunction(({ kind, id }) =>
    loadedDetail.has(`${kind}:${id}`) && (kind !== "system" || state.licenses.size > 0), { kind, id });
  await page.evaluate(() => document.fonts.ready);
  return dialog;
}

test("no view overflows the page horizontally at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(collectionEntry(page, "all")).toBeVisible();

  const overflow = () => page.evaluate(async () => {
    await document.fonts.ready;
    return document.documentElement.scrollWidth - window.innerWidth;
  });
  await openView(page, "taxonomy");
  await expect(page.locator("#taxonomy")).toBeVisible();
  expect(await overflow(), "Concepts overflows horizontally").toBeLessThanOrEqual(0);
  await openView(page, "api");
  await expect(page.locator("#api")).toBeVisible();
  expect(await overflow(), "Published data overflows horizontally").toBeLessThanOrEqual(0);
  for (const collection of ["systems", "inference", "runtimes", "models", "labs", "specifications"]) {
    await openView(page, "directory");
    await openCollection(page, collection);
    expect(await overflow(), `${collection} overflows horizontally`).toBeLessThanOrEqual(0);
  }
  await openView(page, "directory");
  await openCollection(page, "runtimes");
  await page.locator("#runtime-grid [data-local-runtime=\"ollama\"]").click();
  const runtime = await loadedDialog(page, "runtime", "ollama");
  const dialogOverflow = await runtime.evaluate(dialog => dialog.scrollWidth - dialog.clientWidth);
  expect(dialogOverflow).toBeLessThanOrEqual(0);
  await closeRecord(page, "runtime");
  await openView(page, "directory");
  await openCollection(page, "models");
  // Narrow first: high-scoring new records sort above older ones.
  await search(page, "Qwen2.5-Coder-0.5B");
  await page.locator('#model-grid [data-model="model-alibaba-qwen2-5-coder-0-5b"]').click();
  const model = await loadedDialog(page, "model", "model-alibaba-qwen2-5-coder-0-5b");
  const modelDialogOverflow = await model.evaluate(dialog => dialog.scrollWidth - dialog.clientWidth);
  expect(modelDialogOverflow).toBeLessThanOrEqual(0);
});

// A dialog's horizontal overflow came from its longest unbreakable run: a trust note or
// license scope quoting a URL, which set the min-content width of its cell, then of the
// block, then of the `1fr` grid track. The record carrying the longest such run is the one
// to check, and it moves as the catalog grows, so this reads the published payloads and
// opens whichever record is currently worst rather than naming one that a data batch can
// rename. Both halves of the fix are asserted here: no sideways scroll, and a label column
// wide enough that a word is not broken across lines to achieve it.
test("no record dialog overflows at 390px, and the worst one is the record with the longest unbreakable run", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const published = file => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "web", file), "utf8"));
  const collections = [
    ["inference", "inference", published("app/inference.json").inference],
    ["systems", "system", published("app/systems.json").systems],
    ["runtimes", "runtime", published("app/runtimes.json").runtimes],
    ["models", "model", decodeModelPayload(published("app/models.json")).models],
    ["packs", "pack", published("app/packs.json").packs],
    ["robots", "robot", published("app/robots.json").robots],
  ];
  // The longest run of characters a browser cannot break on: no space, hyphen, slash.
  const longestRun = record => (JSON.stringify(record).match(/[^\s"]{16,}/g) || [])
    .reduce((longest, run) => Math.max(longest, run.length), 0);

  for (const [scope, kind, records] of collections) {
    const worst = records.reduce((a, b) => (longestRun(b) > longestRun(a) ? b : a));
    await page.goto(`/?collection=${scope}&record=${kind}:${worst.id}`);
    const dialog = await loadedDialog(page, kind, worst.id);
    expect(await dialog.evaluate(node => node.scrollWidth - node.clientWidth), `${kind} ${worst.id} scrolls sideways`).toBeLessThanOrEqual(0);
    // The other half: removing the sideways scroll must not buy it by breaking words.
    // The trust table's label column is the one that collapsed when the prose column
    // became wrappable, so it is the one measured -- not the narrowest element, which is
    // the score column holding a single digit by design.
    const labels = await dialog.evaluate(node => [...node.querySelectorAll(".trust-table td:nth-child(1), .trust-table td:nth-child(2)")]
      .map(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return Math.max(0, ...[...range.getClientRects()].map(rect => rect.width));
      }));
    for (const width of labels) {
      expect(width, `${kind} ${worst.id} keeps its trust labels readable`).toBeGreaterThan(80);
    }
    await closeRecord(page, kind);
  }
});

test("the page loads without third-party runtime requests", async ({ page, baseURL }) => {
  const external = [];
  page.on("request", request => {
    if (!request.url().startsWith(baseURL)) external.push(request.url());
  });

  await page.goto("/", { waitUntil: "networkidle" });
  await expect(collectionEntry(page, "all")).toBeVisible();

  expect(external).toEqual([]);
});

test("the blog index and its posts are reachable and self-contained", async ({ page, baseURL }) => {
  const external = [];
  page.on("request", request => {
    if (!request.url().startsWith(baseURL)) external.push(request.url());
  });

  await page.goto("/blog/", { waitUntil: "networkidle" });
  await expect(page.locator("h1")).toHaveText("Writing");

  const first = page.locator(".post-list h2 a").first();
  await expect(first).toBeVisible();
  await first.click();

  // A post is a static page: no application script, no catalog fetch, nothing
  // third-party. Its only script is the inline theme stamp index.html also carries.
  await expect(page.locator("h1")).not.toHaveText("Writing");
  await expect(page.locator(".eyebrow")).toContainText("not a catalog record");
  expect(await page.locator("script[src]").count()).toBe(0);
  expect(external).toEqual([]);
});

test("the primary navigation links to the blog", async ({ page }) => {
  await page.goto("/");
  await expect(collectionEntry(page, "all")).toBeVisible();
  await page.locator(".docs-button").click();
  await page.locator(".site-header").getByRole("link", { name: "Blog" }).click();
  await expect(page).toHaveURL(/\/blog\/$/);
});

test("the blog's Docs menu opens without application script and lands on its views", async ({ page }) => {
  await page.goto("/blog/");
  const header = page.locator("header.site-header");
  await expect(header.getByRole("link", { name: "Concepts" })).toBeHidden();
  await header.locator("summary").click();
  await expect(header.getByRole("link", { name: "Concepts" })).toBeVisible();
  await header.getByRole("link", { name: "Concepts" }).click();
  await expect(page).toHaveURL(/\/\?view=taxonomy$/);
  await expect(page.locator("#taxonomy")).toBeVisible();
});

test("the blog carries the site header, and its view links land on the directory", async ({ page }) => {
  await page.goto("/blog/");
  const header = page.locator("header.site-header");
  await expect(header).toBeVisible();
  await header.locator("summary").click();
  await expect(header.getByRole("link", { name: "Blog" })).toHaveAttribute("aria-current", "page");

  // A post sits one level deeper than the index; its links must still resolve.
  await page.locator(".post-list h2 a").first().click();
  await expect(page.locator("header.site-header")).toBeVisible();
  await page.getByRole("link", { name: "Find your fit" }).click();
  await expect(page).toHaveURL(/\/\?view=finder$/);
  await expect(page.locator("#finder")).toBeVisible();

  await page.goto("/blog/");
  await page.locator("header.site-header").getByRole("link", { name: "Catalog", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("#directory")).toBeVisible();
});

test("the blog's theme control cycles and its choice follows the reader to the directory", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/blog/");
  const toggle = page.locator("#theme-toggle");
  await expect(toggle).toHaveAttribute("aria-label", "Theme: system");
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(toggle).toHaveAttribute("aria-label", "Theme: dark");
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#0f141b");

  // The choice is the site's, not the blog's: a post and the directory both honour it.
  await page.locator(".post-list h2 a").first().click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.locator("header.site-header").getByRole("link", { name: "Catalog", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("#theme-toggle")).toHaveAttribute("aria-label", "Theme: dark");
  await page.locator("#theme-toggle").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.+/);
});
