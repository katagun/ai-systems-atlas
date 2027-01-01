const { test, expect } = require("@playwright/test");
const { search, searchBox } = require("./helpers/results");
const { hold } = require("./helpers/requests");

test("mixed results keep terms, the full review and score rules accessible in place", async ({ page }) => {
  const record = require("../../web/app/systems.json").systems.find(item => item.id === "claude");
  await page.goto("/?collection=all&q=claude");
  const grid = page.locator("#all-directory-grid");
  const card = grid.locator('article:has([data-project="claude"])');
  const help = page.locator("#scope-info");
  const note = page.locator('[data-scope-note="all"]');
  await expect(card.locator(".source-badge")).toBeVisible();
  await expect(grid.locator(".score-ring, .compare-toggle")).toHaveCount(0);
  const address = page.url();
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 667 });
    await expect(help).toHaveAccessibleName(/Why no scores/);
    await expect(note).toBeHidden();
    await help.press("Enter");
    await expect(note).toBeVisible();
    await expect(note).toContainText("Scores stay hidden here");
    await help.press("Enter");
    const terms = card.locator(".card-terms summary");
    await expect(card.locator(".license-badge")).toBeHidden();
    await terms.press("Enter");
    await expect(card.locator(".license-badge")).toHaveText(record.licenses);
    await expect(card.locator(".license-badge").first()).toBeVisible();
    await terms.press("Enter");
    const review = card.locator(".card-review summary");
    await review.press("Enter");
    const fullText = await card.locator(":scope > p, .card-review p").allTextContents();
    expect(fullText.join(" ")).toBe(record.description);
    await review.press("Enter");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(page).toHaveURL(address);
  }
  await card.locator(".card-open").click();
  await expect(page.locator("#record-dialog")).toBeVisible();
});

test("a selected role leaves room for the first row of card actions and expandable evidence", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/?collection=systems&family=agent_system&role=coding_agent");
  const grid = page.locator("#project-grid");
  const card = grid.locator('article:has([data-project="claude-code"])');
  await expect(card.locator(".source-badge")).toBeVisible();
  await expect(grid.locator(".role-badge, .family-label")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  const footer = await page.locator("#badge-legend").boundingBox();
  const actions = await grid.locator(".card-actions").evaluateAll(nodes =>
    nodes.slice(0, 3).map(node => node.getBoundingClientRect().bottom));
  expect(actions).toHaveLength(3);
  expect(new Set(actions).size).toBe(1);
  expect(actions[0]).toBeLessThan(footer.y);

  const record = require("../../web/app/systems.json").systems.find(item => item.id === "claude-code");
  const terms = card.locator(".card-terms summary");
  await terms.press("Enter");
  await expect(card.locator(".license-badge")).toHaveText(record.licenses);
  await expect(card.locator(".license-badge").last()).toBeVisible();
  await terms.click();
  await expect(card.locator(".license-badge").first()).toBeHidden();
  await page.setViewportSize({ width: 320, height: 667 });
  await card.locator(".card-review summary").click();
  const disclosure = card.locator(".card-review p");
  await expect(disclosure).toBeVisible();
  expect(record.description).toContain(await disclosure.textContent());
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page).not.toHaveURL(/record=/);
  await page.locator('[data-chip-key="role"]').click();
  await expect(grid.locator(".role-badge").first()).toBeVisible();
  await expect(grid.locator(".family-label")).toHaveCount(0);
});

test("scored phone lists lead with identity and keep Compare beside the score", async ({ page }) => {
  for (const scope of ["systems&family=agent_system", "inference", "runtimes", "models"]) {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/?collection=${scope}&layout=list`);
    const grid = page.locator(".collection-panel:visible .results-table");
    const scored = grid.locator("tbody tr:has(.compare-toggle)");
    await expect(scored.first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 667 });
      const fits = await scored.evaluateAll(rows => rows.every(row => {
        const box = selector => row.querySelector(selector).getBoundingClientRect();
        const name = box(".name-cell button");
        const score = box(".score-cell");
        const compare = box(".compare-toggle");
        return name.right <= score.left && score.right <= compare.left
          && compare.width >= 44 && compare.height >= 44 && compare.right <= row.getBoundingClientRect().right;
      }));
      expect(fits, `${scope} at ${width}px`).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  }
});

test("Systems lists keep roles and licenses distinct through phone, grouped and full columns", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?collection=systems&family=agent_system&layout=list");
  const grid = page.locator("#project-grid .results-table");
  const row = grid.locator("tbody tr").first();
  const role = row.locator(".role-cell");
  await expect(role).toBeVisible();
  const address = page.url();
  const badges = row.locator(".card-badge");
  const count = await badges.count();
  expect(count).toBeGreaterThan(0);
  expect((await role.boundingBox()).y).toBeGreaterThan((await row.locator(".link-button").boundingBox()).y);
  expect((await badges.first().boundingBox()).y).toBeGreaterThan((await role.boundingBox()).y);
  const summary = row.locator("summary:visible");
  await summary.press("Enter");
  await expect(row.locator("details[open]")).toHaveCount(1);
  await expect(page.locator("#record-dialog")).toBeHidden();
  await summary.press("Enter");
  await role.click();
  await expect(page.locator("#record-dialog")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(address);
  for (const width of [768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(row.locator(".list-identity .card-badge")).toHaveCount(count);
    await expect(badges).toHaveCount(count);
    const labels = await grid.locator("thead th").evaluateAll(headers =>
      [0, 3, 4, 6].map(index => getComputedStyle(headers[index], "::after").content));
    if (width < 1280) {
      ["role", "setup", "reviewed", "★"].forEach((label, index) => expect(labels[index]).toContain(label));
    } else {
      expect(labels).toEqual(["none", "none", "none", "none"]);
    }
    const starts = await grid.locator(".score-cell span").evaluateAll(scores => scores.map(s => s.getBoundingClientRect().x));
    expect(Math.max(...starts) - Math.min(...starts)).toBeLessThan(1);
    expect(await grid.evaluate(table => table.scrollWidth - table.clientWidth)).toBe(0);
  }
});

test("model names align across phones while only reviewed rows offer scores and Compare", async ({ page }) => {
  await page.goto("/?collection=models&layout=list&sort=name");
  const rows = page.locator("#model-grid tbody tr");
  const reviewed = rows.filter({ hasText: "Atlas reviewed" }).first();
  const imported = rows.filter({ hasText: "Source record" }).first();
  await expect(imported).toBeAttached();
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 667 });
    await expect(imported.locator(".list-model-meta > span")).toBeVisible();
    await expect(imported.locator(".compare-toggle")).toHaveCount(0);
    await expect(imported.locator(".score-cell")).toBeHidden();
    const name = await reviewed.locator(".name-cell button").boundingBox();
    const score = await reviewed.locator(".score-cell").boundingBox();
    const compare = await reviewed.locator(".compare-toggle").boundingBox();
    expect((await imported.locator(".name-cell button").boundingBox()).x).toBe(name.x);
    expect(compare.x).toBeGreaterThan(score.x);
    expect(score.x).toBeGreaterThan(name.x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await reviewed.locator(".compare-toggle").click();
  await expect(page.locator("#comparison-tray")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(imported.locator(".list-model-meta > span")).toBeHidden();
  await expect(imported.getByRole("cell", { name: "Source record" })).toBeVisible();
  await expect(reviewed.locator(".compare-toggle")).toHaveAttribute("aria-pressed", "true");
});

test("late review suggestions preserve focus on the empty search action", async ({ page }) => {
  const release = await hold(page, "**/exclusions.json*");
  await page.goto("/?collection=all&q=giraffegears");
  const clear = page.locator(".empty-actions #clear-filters");
  await clear.focus();
  release();
  await expect(page.getByRole("link", { name: "Suggest it for review" })).toBeVisible();
  await expect(clear).toBeFocused();
});

test("empty search offers one reset and restores the existing list, key and page controls", async ({ page }) => {
  await page.goto("/?collection=all&layout=list");
  const empty = page.locator(".empty-search");
  const pager = page.locator("#all-directory-pager");
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 720 });
    await search(page, "giraffegears");
    await expect(empty.getByRole("link", { name: "Suggest it for review" })).toBeVisible();
    await expect(page.locator("#clear-filters")).toHaveCount(1);
    await expect(pager).toBeHidden();
    await expect(page.locator("#badge-legend")).toBeHidden();
    await expect(page.locator("#badge-legend-chip")).toBeHidden();
    await expect(page.locator("#scope-notes")).toBeHidden();
    await empty.getByRole("button", { name: "Clear search" }).press("Enter");
    await expect(searchBox(page)).toBeFocused();
    await expect(searchBox(page)).toHaveValue("");
    await expect(page.locator("#all-directory-grid .results-table")).toBeVisible();
    await expect(pager).toBeVisible();
    await expect(page.locator("#badge-legend:visible, #badge-legend-chip:visible")).toHaveCount(1);
    await expect(page).toHaveURL(url => url.searchParams.get("layout") === "list" && !url.searchParams.has("q"));
  }
});
