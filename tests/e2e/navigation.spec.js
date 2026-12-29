const { test, expect } = require("@playwright/test");
const { openView, viewTab } = require("./helpers/landing");
const { searchBox } = require("./helpers/results");

const styleOf = (page, selector, property) =>
  page.locator(selector).evaluate((element, name) => getComputedStyle(element)[name], property);

test("the primary navigation is plain text with an underline rather than a filled pill", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.goto("/");

  expect(await styleOf(page, ".site-header .tabs", "borderTopLeftRadius")).toBe("0px");
  expect(await styleOf(page, ".site-header .tabs", "borderTopWidth")).toBe("0px");
  expect(await styleOf(page, ".site-header .tabs", "backgroundColor")).toBe("rgba(0, 0, 0, 0)");
  expect(await styleOf(page, ".site-header .tab.is-active", "boxShadow")).toBe("none");
  expect(await styleOf(page, ".site-header .tab.is-active", "backgroundColor")).toBe("rgba(0, 0, 0, 0)");
  expect(await styleOf(page, ".site-header .tab.is-active", "borderBottomWidth")).toBe("2px");
  expect(await styleOf(page, ".site-header .tab.is-active", "borderTopLeftRadius")).toBe("0px");
});

for (const width of [390, 360, 320]) {
  test(`every navigation item is fully visible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    const fit = await page.locator("#mobile-nav").evaluate(nav => {
      const box = nav.getBoundingClientRect();
      const items = [...nav.querySelectorAll(":scope > *")].map(item => item.getBoundingClientRect());
      return {
        overflow: nav.scrollWidth - nav.clientWidth,
        outside: items.filter(item => item.left < box.left - 0.5 || item.right > box.right + 0.5).length,
        rows: new Set(items.map(item => Math.round(item.top))).size,
      };
    });
    expect(fit.overflow).toBeLessThanOrEqual(0);
    expect(fit.outside).toBe(0);
    if (width === 390) expect(fit.rows).toBe(1);
    await expect(page.locator("#mobile-nav")).toBeInViewport();
  });
}

test("choosing a view writes a shareable URL and reloading restores it", async ({ page }) => {
  await page.goto("/");

  await page.locator('.docs-button').click();
  await page.locator('[data-open-view="api"]').click();
  await expect(page.locator("#api")).toHaveClass(/is-active/);
  await expect(page).toHaveURL(/view=api/);

  await page.reload();
  await expect(page.locator("#api")).toHaveClass(/is-active/);
  await expect(page.locator('.docs-button')).toHaveClass(/is-active/);
  await expect(page.locator("#directory")).not.toHaveClass(/is-active/);
});

test("download formats share one address and preserve file links and field disclosures on resize", async ({ page }) => {
  const { tables } = require("../../web/analysis/manifest.json");
  await page.setViewportSize({ width: 320, height: 667 });
  await page.goto("/?view=api");
  const csv = page.locator("#csv-files");
  const json = page.locator("#json-files");
  const formats = page.locator(".download-formats");
  await expect(csv.locator(".export-link").first()).toBeInViewport({ ratio: 1 });
  const links = await csv.locator(".export-link").evaluateAll(nodes => nodes.map(a => a.getAttribute("href")));
  expect(links.sort()).toEqual(Object.keys(tables).map(key => `analysis/${key}.csv`).sort());
  await expect(csv.locator(".export-manifest")).toHaveAttribute("href", "analysis/manifest.json");
  await expect(json).toBeHidden();
  await formats.locator('[aria-controls="json-files"]').press("Enter");
  await expect(csv).toBeHidden();
  await expect(json.locator(".endpoint-link").first()).toBeInViewport({ ratio: 1 });
  const endpoint = json.locator(".endpoint").first();
  await endpoint.locator("summary").press("Enter");
  await expect(endpoint.locator(".endpoint-shape")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(formats).toBeHidden();
  await expect(csv).toBeVisible();
  await expect(json).toBeVisible();
  expect((await csv.boundingBox()).y).toBe((await json.boundingBox()).y);
  await page.setViewportSize({ width: 375, height: 667 });
  await expect(endpoint.locator(".endpoint-shape")).toBeVisible();
  await page.locator("#reuse-jump").click();
  await expect(page.locator("#api-reuse")).toBeFocused();
  await expect(page.locator("#api-reuse")).toBeInViewport({ ratio: 1 });
  await expect(page).toHaveURL("/?view=api");
});

test("returning to the directory drops the view parameter", async ({ page }) => {
  await page.goto("/?view=taxonomy");
  await expect(page.locator("#taxonomy")).toHaveClass(/is-active/);

  await openView(page, "directory");
  await expect(page.locator("#directory")).toHaveClass(/is-active/);
  await expect(page).not.toHaveURL(/view=/);
});

test("an unknown view parameter falls back to the directory rather than showing nothing", async ({ page }) => {
  await page.goto("/?view=records");

  await expect(page.locator("#directory")).toHaveClass(/is-active/);
  await expect(viewTab(page, "directory")).toHaveClass(/is-active/);
  await expect(page).not.toHaveURL(/view=/);
});

test("the active view's tab carries aria-current and no other tab does", async ({ page }) => {
  await page.goto("/");
  await expect(viewTab(page, "directory")).toHaveAttribute("aria-current", "page");

  await openView(page, "finder");
  await expect(viewTab(page, "finder")).toHaveAttribute("aria-current", "page");

  await page.goto("/?view=taxonomy");
  await expect(page.locator('.docs-button[aria-current="page"]')).toHaveCount(1);
});

test("a legacy sibling-view URL lands on its unified collection", async ({ page }) => {
  await page.goto("/?view=models&q=gemma");
  await expect(page.locator("#directory")).toHaveClass(/is-active/);
  await expect(page.locator("#models-directory-panel")).not.toHaveAttribute("hidden");
  await expect(searchBox(page, "models")).toHaveValue("gemma");
  await expect(page).not.toHaveURL(/view=models/);
  await expect(page).toHaveURL(/collection=models/);
});
