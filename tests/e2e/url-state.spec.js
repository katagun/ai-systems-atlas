const { test, expect } = require("@playwright/test");
const { openCollection, openFamily, pressedEntry, pressedFamily } = require("./helpers/landing");
const { closeRecord, expectFilter, recordView, search, searchBox, setFilter, sortControl } = require("./helpers/results");

test("a family chip, a query, and a filter survive a reload", async ({ page }) => {
  await page.goto("/");
  await openFamily(page, "memory_system");
  await search(page, "graph");
  await setFilter(page, "systems", "license", "MIT");
  await expect(page).toHaveURL(/family=memory_system/);
  await expect(page).toHaveURL(/q=graph/);
  await expect(page).toHaveURL(/license=MIT/);
  const before = await page.locator("#result-count").textContent();

  await page.reload();
  await expectFilter(page, "systems", "family", "memory_system");
  await expect(searchBox(page, "systems")).toHaveValue("graph");
  await expectFilter(page, "systems", "license", "MIT");
  await expect(page.locator("#result-count")).toHaveText(before);
  await expect(pressedEntry(page)).toHaveAccessibleName(/^Systems /);
  await expect(pressedFamily(page)).toHaveAccessibleName(/^Memory /);
});

test("values a control cannot take are removed from the URL rather than half-applied", async ({ page }) => {
  await page.goto("/?collection=systems&family=nope&role=nope&q=agent&type=direct_model_api");
  await expectFilter(page, "systems", "family", "");
  await expect(searchBox(page, "systems")).toHaveValue("agent");
  await expect(page).not.toHaveURL(/family=/);
  await expect(page).not.toHaveURL(/role=/);
  await expect(page).not.toHaveURL(/type=/);
});

test("a comparison decides the family, and a disagreeing family is dropped", async ({ page }) => {
  await page.goto("/?collection=systems&family=memory_system&compare=system:kilo-code,aider");
  await expectFilter(page, "systems", "family", "agent_system");
  await expect(page).not.toHaveURL(/family=memory_system/);
});

test("the Models collection restores its query and filters", async ({ page }) => {
  await page.goto("/?collection=models&q=gemma&type=language_model");
  await expect(page.locator("#directory")).toHaveClass(/is-active/);
  await expect(page.locator("#models-directory-panel")).not.toHaveAttribute("hidden");
  await expect(searchBox(page, "models")).toHaveValue("gemma");
  await expectFilter(page, "models", "type", "language_model");
  await page.reload();
  await expect(searchBox(page, "models")).toHaveValue("gemma");
});

test("a page number restores, and changing scope clears the last scope's parameters", async ({ page }) => {
  await page.goto("/?page=2");
  await expect(page.locator("#all-directory-pager .pager-nav span")).toContainText("Page 2 of");

  await openCollection(page, "inference");
  await setFilter(page, "inference", "type", "direct_model_api");
  await expect(page).toHaveURL(/type=direct_model_api/);
  await openCollection(page, "runtimes");
  await expect(page).not.toHaveURL(/type=/);
  await expect(page).not.toHaveURL(/page=/);
});

test("a family chip opens its family on the first page", async ({ page }) => {
  await page.goto("/?collection=systems&page=5");
  await expect(page.locator("#project-pager .pager-nav span")).toContainText("Page 5 of");
  await openFamily(page, "memory_system");
  await expect(page.locator("#project-pager .pager-nav span")).toContainText("Page 1 of");
  await expect(page).not.toHaveURL(/page=/);
});

test("every scope's URL keys match its controls, and every control exists", async ({ page }) => {
  // AppCore.SCOPE_URL_PARAMS says which keys a scope writes, and app.js's
  // SCOPE_CONTROLS says which control holds each one. A key in only one of
  // them is never written, or always rejected on restore. `browseSort` is the
  // one key no control holds: it carries the sort from before a query, so it
  // belongs to exactly the scopes with a Sort.
  await page.goto("/?collection=systems");
  await page.locator("#systems-directory-panel").waitFor();
  const problems = await page.evaluate(() => {
    // Both are page globals. SCOPE_CONTROLS is a top-level const in a classic
    // script, so the page reaches it by name, though window does not hold it.
    /* global AppCore, SCOPE_CONTROLS */
    const params = AppCore.SCOPE_URL_PARAMS;
    const found = [];
    for (const scope of new Set([...Object.keys(params), ...Object.keys(SCOPE_CONTROLS)])) {
      const owned = params[scope] || {};
      const controls = SCOPE_CONTROLS[scope] || {};
      const urlKeys = Object.keys(owned).filter(key => key !== "browseSort").sort().join(",");
      const controlKeys = Object.keys(controls).sort().join(",");
      if (urlKeys !== controlKeys) found.push(`${scope}: URL keys [${urlKeys}], controls [${controlKeys}]`);
      if (Object.hasOwn(owned, "browseSort") !== Object.hasOwn(controls, "sort")) found.push(`${scope}: browseSort and a Sort control go together`);
      for (const [key, selector] of Object.entries(controls)) {
        if (!document.querySelector(selector)) found.push(`${scope}.${key}: nothing matches ${selector}`);
      }
    }
    return found;
  });
  expect(problems).toEqual([]);
});

test("a record opens while the browser refuses history writes", async ({ page }) => {
  // WebKit throws a SecurityError once a page makes too many history calls in
  // a short window, a budget every writer on the page shares. Chromium drops
  // such calls silently, so here both methods throw from the start.
  await page.addInitScript(() => {
    const refuse = () => { throw new DOMException("Too many calls to the History API.", "SecurityError"); };
    window.history.pushState = refuse;
    window.history.replaceState = refuse;
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?collection=systems");
  await search(page, "Aider");
  await page.locator('#project-grid [data-project="aider"]').click();
  await expect(recordView(page, "system")).toBeVisible();
  await closeRecord(page, "system");
  await expect(recordView(page, "system")).toBeHidden();
  await openFamily(page, "memory_system");
  await openCollection(page, "models");
  await expect(page.locator("#models-directory-panel")).not.toHaveAttribute("hidden");
  expect(errors).toEqual([]);
});

test("a comparison keeps the role and score sort chosen beside it", async ({ page }) => {
  await page.goto("/");
  await openFamily(page, "agent_system");
  await setFilter(page, "systems", "role", "coding_agent");
  await sortControl(page, "systems").selectOption("score");
  await page.locator('#project-grid [data-compare-id="kilo-code"]').click();
  await page.locator('#project-grid [data-compare-id="aider"]').click();
  await expect(page).toHaveURL(/compare=system%3Akilo-code%2Caider/);

  await page.reload();
  await expect(page.locator("#comparison-tray-title")).toHaveText("2 items selected");
  await expectFilter(page, "systems", "role", "coding_agent");
  await expect(sortControl(page, "systems")).toHaveValue("score");
  await expect(page).toHaveURL(/role=coding_agent/);
  await expect(page).toHaveURL(/sort=score/);
});

test("a restored query searches the same text a typed one does", async ({ page }) => {
  // The index is held, so the test watches the mechanism rather than trusting
  // the catalog: boot must request the index with nothing focused, and
  // "allowlist", which only the index's prose carries, must match nothing
  // until the index lands. A catalog change that puts the word in a boot
  // record fails the empty-grid check instead of passing without the index.
  let requested = false;
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route("**/app/search/systems.json*", async route => {
    requested = true;
    await held;
    await route.continue();
  });
  await page.goto("/?collection=systems&q=allowlist");
  await expect.poll(() => requested, { message: "boot requests the systems search index" }).toBe(true);
  await expect(page.locator("#result-count")).toHaveText(/^0 projects\b/);
  release();
  await expect(page.locator("#project-grid .project-card").first()).toBeVisible();
});

test("a restored page beside a query survives the index widening the matches", async ({ page }) => {
  // The boot records alone match "approval" on one page; its index widens that to two.
  await page.goto("/?collection=systems&q=approval&page=2");
  await expect(page.locator("#project-pager .pager-nav span")).toContainText("Page 2 of");
  await expect(page).toHaveURL(/page=2/);
});

test("a reader who changes a filter before the index lands keeps their own page", async ({ page }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route("**/app/search/systems.json*", async route => { await held; await route.continue(); });
  await page.goto("/?collection=systems&q=approval&page=2");
  await expect(page.locator("#project-pager .pager-nav span")).toHaveText("Page 1 of 1");
  await setFilter(page, "systems", "status", "");
  release();
  await expect(page.locator("#project-pager .pager-nav span")).toHaveText(/^Page 1 of [2-9]/);
  await expect(page).not.toHaveURL(/page=/);
});
