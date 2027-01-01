const { test, expect } = require("@playwright/test");
const { badgeLegend } = require("../../web/app-core.js");
const { openCollection, openFamily } = require("./helpers/landing");
const { setFilter } = require("./helpers/results");

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Accelerator badges (apple-metal, amd-rocm, npu) draw mono letters (MTL, ROC,
// NPU) inside the emblem's own SVG <text>, which precedes the <li>'s label
// span in DOM order and so in textContent — the same characteristic
// tests/e2e/card-badges.spec.js already works around for the card badge row.
// Anchoring to the end of the string tolerates that prefix without weakening
// the assertion: the label itself still must match exactly.
const names = legend => legend.badges.map(badge => new RegExp(`${escapeRegExp(badge.name)}$`));
const legend = page => page.locator("#badge-legend");
const items = page => page.locator("#badge-legend-items > li");

test("the legend lists the active scope's badges and follows the scope", async ({ page }) => {
  await page.goto("/?collection=inference");
  await expect(legend(page)).toBeVisible();
  await expect(items(page)).toHaveText(names(badgeLegend("inference")));

  await openCollection(page, "runtimes");
  await expect(items(page)).toHaveText(names(badgeLegend("runtimes")));

  // The family row lives inside Systems, so the reader opens Systems first.
  await openCollection(page, "systems");
  await expect(items(page)).toHaveText(names(badgeLegend("systems")));
  await openFamily(page, "memory_system");
  await expect(items(page)).toHaveText(names(badgeLegend("systems", "memory_system")));

  // The All families entry widens back out to every system family, and the
  // legend follows it (setDirectoryCollection's syncBadgeLegend() call).
  await setFilter(page, "systems", "family", "");
  await expect(items(page)).toHaveText(names(badgeLegend("systems")));
});

test("mixed scopes show only the families, sibling views name their own sets, and badge-less views show nothing", async ({ page }) => {
  await page.goto("/?collection=all");
  await expect(items(page)).toHaveCount(5);
  await expect(items(page).first()).toHaveText(/Type$/);
  // The legend follows the emblem row: a model card's flag sits after its type.
  await expect(items(page).nth(1)).toHaveText(/Maker risk statement$/);
  await expect(items(page).nth(2)).toHaveText(/Control and privacy$/);
  await expect(items(page).first()).not.toContainText("What kind of record it is");

  await openCollection(page, "models");
  await expect(legend(page)).toBeVisible();
  await expect(items(page)).toHaveText(names(badgeLegend("models")));

  await openCollection(page, "specifications");
  await expect(items(page)).toHaveText(names(badgeLegend("specifications")));

  await openCollection(page, "labs");
  await expect(items(page)).toHaveText(names(badgeLegend("labs")));

  await page.locator('.docs-button').click();
  await page.locator('[data-open-view="taxonomy"]').click();
  await expect(legend(page)).toBeHidden();
});

test("closing the legend leaves a Key chip and the choice survives a reload", async ({ page }) => {
  await page.goto("/?collection=systems");
  const chip = page.locator("#badge-legend-chip");
  await expect(chip).toBeHidden();
  await page.locator("#badge-legend-close").click();
  await expect(legend(page)).toBeHidden();
  await expect(chip).toBeVisible();
  await expect(chip).toHaveAttribute("aria-expanded", "false");
  // Focus follows the toggle so a keyboard reader is never dropped on <body>.
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("badge-legend-chip");

  await page.reload();
  await expect(legend(page)).toBeHidden();
  await expect(chip).toBeVisible();

  await chip.click();
  await expect(legend(page)).toBeVisible();
  await expect(chip).toBeHidden();
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("badge-legend-close");
});

async function checkGrid(page, columns) {
  const grid = page.locator("#badge-legend-items");
  await expect(items(page)).toHaveText(names(badgeLegend("models")));
  const layout = await grid.evaluate(list => {
    const rows = Array.from(list.children);
    return {
      columns: new Set(rows.map(item => item.offsetLeft)).size,
      fits: [list, ...rows].every(item => item.scrollWidth <= item.clientWidth),
      belowHeader: list.getBoundingClientRect().top >= document.querySelector("#badge-legend-close").getBoundingClientRect().bottom,
    };
  });
  expect(layout).toEqual({ columns, fits: true, belowHeader: true });
}

test("the compact key shows whole pairs and expands into a complete grid", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/?collection=models");
  const toggle = page.locator("#badge-legend-expand");
  await expect(toggle).toHaveAccessibleName("Expand key");
  await page.evaluate(() => document.fonts.ready);
  const url = page.url();
  const row = await page.locator("#badge-legend-items").evaluate(list => {
    const box = list.getBoundingClientRect();
    const shown = Array.from(list.children, item => item.getBoundingClientRect()).filter(item => item.top < box.bottom);
    return {
      fits: shown.every(item => item.bottom <= box.bottom && item.right <= box.right),
      count: shown.length,
    };
  });
  expect(row.fits).toBe(true);
  expect(row.count).toBeGreaterThan(0);
  expect(row.count).toBeLessThan(await items(page).count());
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(legend(page).getByRole("heading")).toHaveText("Model badges");
  await checkGrid(page, 4);
  await expect(items(page).last()).toBeInViewport({ ratio: 1 });
  await expectFooterClearsLegend(page);
  await toggle.press("Escape");
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(legend(page)).toBeVisible();
  expect(page.url()).toBe(url);
});

test("the phone key wraps labels in two columns and scrolls below its controls on short screens", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/?collection=models");
  const chip = page.locator("#badge-legend-chip");
  const close = page.locator("#badge-legend-close");
  const grid = page.locator("#badge-legend-items");
  await chip.press("Enter");
  await expect(close).toBeFocused();
  await expect(page.locator("#badge-legend-expand")).toBeHidden();
  await page.evaluate(() => document.fonts.ready);
  await checkGrid(page, 2);
  const bottom = await legend(page).boundingBox();
  expect(bottom.y + bottom.height).toBeCloseTo((await page.locator("#mobile-nav").boundingBox()).y, 0);
  expect(await grid.evaluate(list => list.scrollHeight - list.clientHeight)).toBe(0);
  await page.setViewportSize({ width: 320, height: 568 });
  await checkGrid(page, 2);
  await expect(grid).toHaveAttribute("tabindex", "0");
  await grid.press("End");
  await expect(items(page).last()).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 667, height: 375 });
  await checkGrid(page, 2);
  await page.locator(".options-caption").click();
  await expect(legend(page)).toBeHidden();
  await page.locator("#options-done").click();
  await expect(legend(page)).toBeVisible();
  await close.press("Escape");
  await expect(chip).toBeFocused();
  await expect(legend(page)).toBeHidden();
  await chip.click();
  await page.reload();
  await expect(legend(page)).toBeVisible();
  await page.locator("#badge-legend-more").click();
  await expect(page.locator("#taxonomy")).toBeVisible();
});

test("the legend and its Key chip step aside for the comparison tray", async ({ page }) => {
  // The Compare control only exists once a family narrows the grid to one
  // score profile (comparisons are never comparable across families), so a
  // family must be selected before any [data-compare-id] button exists.
  await page.goto("/?collection=systems");
  await openFamily(page, "memory_system");
  await expect(legend(page)).toBeVisible();
  await page.locator("#project-grid [data-compare-id]").first().click();
  await expect(page.locator("#comparison-tray")).toBeVisible();
  await expect(legend(page)).toBeHidden();
  await expect(page.locator("#badge-legend-chip")).toBeHidden();

  // Clearing the comparison hands the edge back to the reader's stored choice.
  await page.locator("#comparison-clear").click();
  await expect(page.locator("#comparison-tray")).toBeHidden();
  await expect(legend(page)).toBeVisible();
  await expect(page.locator("#badge-legend-chip")).toBeHidden();
});

test("the Models legend also steps aside for the comparison tray", async ({ page }) => {
  // Unlike Systems, every reviewed-model card carries a Compare control with
  // no family narrowing needed first.
  await page.goto("/?collection=models");
  await expect(legend(page)).toBeVisible();
  await expect(items(page)).toHaveText(names(badgeLegend("models")));
  await page.locator('#model-grid [data-compare-id]').first().click();
  await expect(page.locator("#comparison-tray")).toBeVisible();
  await expect(legend(page)).toBeHidden();
  await expect(page.locator("#badge-legend-chip")).toBeHidden();

  await page.locator("#comparison-clear").click();
  await expect(page.locator("#comparison-tray")).toBeHidden();
  await expect(legend(page)).toBeVisible();
});

// The footer's clearance is the strip's measured height, applied once, so at
// the bottom of the page the footer sits flush above the strip: neither under
// it nor above a band of empty space.
async function expectFooterClearsLegend(page) {
  // `goto` resolves on load, before the data-driven first render; the legend
  // appears in the same task as that render, so wait for it before scrolling.
  await expect(page.locator("#badge-legend")).toBeVisible();
  // Jump to the end and poll until the page rests there: a smooth scroll can
  // look settled before it starts, and the end moves if the page grows after
  // the jump. Both edges then come from the one layout that met the condition.
  const edges = await page.waitForFunction(() => {
    const end = document.documentElement.scrollHeight - window.innerHeight;
    if (Math.abs(window.scrollY - end) > 0.5) {
      window.scrollTo({ top: end, behavior: "instant" });
      return null;
    }
    return {
      footerBottom: document.querySelector("footer").getBoundingClientRect().bottom,
      stripTop: document.querySelector("#badge-legend").getBoundingClientRect().top,
    };
  }).then(handle => handle.jsonValue());
  expect(edges.footerBottom).toBeLessThanOrEqual(edges.stripTop + 1);
  expect(edges.footerBottom).toBeGreaterThanOrEqual(edges.stripTop - 1);
}

test("the open legend never covers the site footer, and phones start collapsed", async ({ page, browser }) => {
  await page.goto("/?collection=inference");
  await expectFooterClearsLegend(page);

  const phone = await browser.newContext({ viewport: { width: 390, height: 800 }, baseURL: test.info().project.use.baseURL });
  const small = await phone.newPage();
  await small.goto("/?collection=inference");
  await expect(small.locator("#badge-legend")).toBeHidden();
  await expect(small.locator("#badge-legend-chip")).toBeVisible();
  const key = await small.locator("#badge-legend-chip").boundingBox();
  const header = await small.locator(".site-header").boundingBox();
  expect(key.y + key.height).toBeLessThanOrEqual(header.y + header.height);

  // The two-column sheet still reserves its full height above phone navigation.
  await small.goto("/?collection=systems");
  await small.locator("#badge-legend-chip").click();
  await expect(small.locator("#badge-legend")).toBeVisible();
  await expectFooterClearsLegend(small);
  await phone.close();
});

test("keyboard focus never lands under the open legend", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  // The tab loop settles the scroll after every Tab: under the page's smooth
  // scrolling that waits out ~150 real-time animations, which alone takes
  // ~18s on a fast machine and blows the 30s budget on slower CI runners.
  // Reduced motion is the app's own supported instant-scroll path
  // (styles.css) and changes neither focus order nor final layout, so the
  // overlap assertion below measures the same thing in a few seconds.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?collection=systems");
  await expect(legend(page)).toBeVisible();
  const covered = [];
  let stops = 0;
  for (let tab = 0; tab < 150; tab += 1) {
    await page.keyboard.press("Tab");
    // One round trip per Tab: wait out the focus scroll, then read the
    // focused stop and its overlap with the open strip in the same settled
    // layout. Two evaluates per stop would double the protocol cost of this
    // 150-stop loop for no extra signal.
    const stop = await page.evaluate(() => new Promise(resolve => {
      // Focus scrolling honours the page's `scroll-behavior: smooth`, so
      // measure only after it settles (instant under reduced motion above).
      let last = window.scrollY;
      const check = () => requestAnimationFrame(() => requestAnimationFrame(() => {
        if (window.scrollY !== last) {
          last = window.scrollY;
          check();
          return;
        }
        const element = document.activeElement;
        const strip = document.querySelector("#badge-legend");
        if (!element || element === document.body || strip.contains(element)) return resolve(null);
        const box = element.getBoundingClientRect();
        if (!box.width || !box.height) return resolve(null);
        const key = strip.getBoundingClientRect();
        const inside = box.top >= key.top && box.bottom <= key.bottom && box.left >= key.left && box.right <= key.right;
        const name = (element.getAttribute("aria-label") || element.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40);
        resolve({ inside, label: `${element.tagName.toLowerCase()} ${name}` });
      }));
      check();
    }));
    if (!stop) continue;
    stops += 1;
    if (stop.inside) covered.push(stop.label);
  }
  expect(stops).toBeGreaterThan(50);
  expect(covered).toEqual([]);
});

test("All badges opens the Taxonomy glossary without a tab stop on any emblem", async ({ page }) => {
  await page.goto("/?collection=systems");
  await expect(legend(page).locator("svg [tabindex], li[tabindex]")).toHaveCount(0);
  await page.locator("#badge-legend-more").click();
  await expect(page.locator("#taxonomy")).toHaveClass(/is-active/);
});
