const { test, expect } = require("@playwright/test");
const { chooseFinderGoal: shortlist, rankFinderBy, revealFinderGoal } = require("./helpers/finder");
const { collectionDot, openCollection, openView, searchAll } = require("./helpers/landing");
const { closeRecord, recordView } = require("./helpers/results");
const { FINDER_GOALS, finderGoalRecords } = require("../../web/app-core.js");
const { projects } = require("../../directory/projects.json");

// Reads where an element sits once the page stops scrolling. It first waits
// until scrollY holds still for five animation frames, then measures in the
// same evaluate, so nothing can move between the wait and the reading.
const settle = (page, selector) => page.locator(selector).evaluate(async element => {
  await new Promise(resolve => {
    let last = window.scrollY;
    let still = 0;
    const frame = () => requestAnimationFrame(() => {
      still = window.scrollY === last ? still + 1 : 0;
      last = window.scrollY;
      if (still >= 5) resolve();
      else frame();
    });
    frame();
  });
  const box = element.getBoundingClientRect();
  return {
    top: box.top,
    bottom: box.bottom,
    headerBottom: document.querySelector(".site-header").getBoundingClientRect().bottom,
    stickyBottom: Math.max(
      document.querySelector(".site-header").getBoundingClientRect().bottom,
      document.querySelector("#scope-strip").getBoundingClientRect().bottom,
      document.querySelector("#results-bar").getBoundingClientRect().bottom,
    ),
  };
});

// The priority row follows the task heading below all the goal tiles.
// Expanded directions can push the shortlist well down the page. "In view"
// is its top below the sticky header and above the bottom of
// the viewport, or above the phone's fixed bottom bar where there is one; the
// exact 12 px the page aims for is not asserted, because a shortlist still
// reading its scores can leave a desktop page too short to scroll that far.
async function expectPriorityRowInView(page, label) {
  const { top, headerBottom } = await settle(page, ".finder-priorities");
  const bottom = await page.evaluate(() => {
    const bar = document.querySelector("#mobile-nav");
    return getComputedStyle(bar).display === "none" ? window.innerHeight : bar.getBoundingClientRect().top;
  });
  expect(top, `${label}: the row clears the sticky header`).toBeGreaterThanOrEqual(headerBottom - 1);
  expect(top, `${label}: the row starts above the bottom of the screen`).toBeLessThan(bottom);
}

test("all phone directions fit above navigation and open without changing the Finder link", async ({ page }) => {
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 667 });
    await page.goto("/?view=finder");
    const toggles = page.locator(".finder-disclosure");
    await expect(toggles).toHaveCount(Object.keys(FINDER_GOALS).length);
    await page.evaluate(() => document.fonts.ready);
    const last = await toggles.last().boundingBox();
    expect(last.y + last.height).toBeLessThanOrEqual((await page.locator("#mobile-nav").boundingBox()).y);
    await expect(page.locator(".finder-goal:visible")).toHaveCount(0);
    for (const [direction, goals] of Object.entries(FINDER_GOALS)) {
      const group = page.locator(`[data-finder-direction="${direction}"]`);
      const button = group.locator(".finder-disclosure");
      await expect(button).toContainText(`${goals.length} tasks`);
      await button.press("Enter");
      await expect(button).toHaveAttribute("aria-expanded", "true");
      await expect(group.locator(".finder-goal:visible")).toHaveCount(goals.length);
      await button.press("Space");
      await expect(group.locator(".finder-goals")).toBeHidden();
    }
    await expect(page).toHaveURL(/\?view=finder$/);
  }
});

test("every goal is listed at once with a count, and the tallest column clears the fold", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/?view=finder");

  // The density claim the redesign rests on: 23 goals in five columns, with
  // the tallest column's last tile inside the first screen. Measured as the
  // lowest tile bottom anywhere on the page, so a taller column cannot hide,
  // and given the 16 px slack CI's Linux Chromium needs for font metrics.
  await expect(page.locator(".finder-goal")).toHaveCount(23);
  await expect(page.locator(".finder-group")).toHaveCount(5);
  await page.evaluate(() => document.fonts.ready);
  const lowest = await page.locator(".finder-goal").evaluateAll(tiles =>
    Math.max(...tiles.map(tile => tile.getBoundingClientRect().bottom)));
  expect(lowest).toBeLessThanOrEqual(1000);

  // Every column lists exactly its table's goals, so the direction split the
  // tables describe is the one the screen shows.
  const perGroup = await page.locator(".finder-group").evaluateAll(groups =>
    groups.map(group => group.querySelectorAll(".finder-goal").length));
  expect(perGroup).toEqual([5, 7, 3, 4, 4]);

  // Every tile carries a number, which is the whole point: the wizard's
  // choices named a job and never said how many would match it.
  const counts = await page.locator(".finder-goal .element-count").allInnerTexts();
  expect(counts).toHaveLength(23);
  for (const count of counts) expect(Number(count)).toBeGreaterThan(0);

  await page.setViewportSize({ width: 1280, height: 800 });
  const groups = await page.locator(".finder-group").evaluateAll(items => items.map(item => {
    const goals = item.querySelector(".finder-goals").getBoundingClientRect();
    return { top: goals.top, bottom: goals.bottom, total: item.querySelector(".element-family-heading > span").innerText };
  }));
  expect(new Set(groups.map(group => group.top)).size).toBe(1);
  groups.forEach((group, index) => {
    expect(group.total).toMatch(new RegExp(`^${perGroup[index]} tasks · \\d+ active$`));
    expect(group.bottom).toBeLessThanOrEqual(800);
  });
});

// The records figure is the total the five directions hold, not a floor: "over
// 293 active records" read as "more than 293".
test("the status line counts the jobs and the records they span before a job is chosen", async ({ page }) => {
  await page.goto("/?view=finder");
  await expect(page.locator("#finder-status")).toHaveText(
    /^\d+ jobs in 5 directions, across \d+ active records\. Choose one to see its three strongest reviewed matches\.$/,
  );
});

test("a goal's count matches the records the shortlist is drawn from", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=finder");
  await shortlist(page);

  // The expected count comes from the catalog and the goal predicate, never a
  // hardcoded number: it moves with each coding-agent or coding-workflow
  // record the catalog publishes.
  const goal = FINDER_GOALS.agent_system.find(entry => entry.id === "coding");
  const expected = finderGoalRecords("agent_system", goal, { projects }).length;
  await expect(page.locator("#finder-status")).toContainText(`Write and maintain software: ${expected} active records match`);
  await expect(page.locator(".finder-result-heading")).toContainText(`3 of ${expected} active records`);
});

test("choosing a job presses its tile and writes the URL", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=finder");
  await expect(page.locator(".finder-goal[aria-pressed='true']")).toHaveCount(0);
  await expect(page.locator(".finder-priorities")).toHaveCount(0);

  await shortlist(page);
  await expect(page.locator('[data-finder-goal="coding"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".finder-goal[aria-pressed='true']")).toHaveCount(1);
  await expect(page).toHaveURL(/view=finder&direction=agent_system&job=coding&prefer=balanced/);
  // A job settles its own direction, so the priorities shown are that
  // family's and no other's.
  await expect(page.locator(".finder-priority")).toHaveCount(5);
  await expect(page.locator('[data-finder-priority="balanced"]')).toHaveAttribute("aria-checked", "true");
});

test("keyboard choice enters the ranking group and keeps focus through a rerank", async ({ page }) => {
  await page.goto("/?view=finder");
  await page.locator('[data-finder-goal="coding"]').press("Enter");
  const checked = page.locator('.finder-priority[aria-checked="true"]');
  await expect(checked).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".finder-result")).toHaveCount(3);
  await expect(checked).toBeFocused();
  await expect(checked).not.toHaveAttribute("data-finder-priority", "balanced");
  await expect(page.locator('.finder-priority[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press("ArrowLeft");
  await expect(checked).toHaveAttribute("data-finder-priority", "balanced");
  await expect(checked).toBeFocused();
  await expect(page).toHaveURL(/prefer=balanced/);
});

test("the task leads a single ranking row and the shortlist opens with room for recommendations", async ({ page }) => {
  for (const [width, height] of [[1280, 800], [390, 844], [320, 667]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/?view=finder&job=coding");
    await expect(page.locator(".finder-result")).toHaveCount(3);
    await page.evaluate(() => document.fonts.ready);
    const heading = await settle(page, ".finder-result-heading");
    const row = await page.locator(".finder-priorities").boundingBox();
    const first = await page.locator(width > 767 ? ".finder-result" : ".finder-pick").first().boundingBox();
    expect(heading.top).toBeGreaterThanOrEqual(heading.headerBottom - 1);
    expect(heading.bottom).toBeLessThanOrEqual(row.y);
    expect(row.height).toBeLessThanOrEqual(60);
    expect(first.y).toBeLessThan(height / 2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (width > 767) {
      await expect(page.getByRole("radio")).toHaveCount(5);
      const tops = await page.locator(".finder-tradeoff").evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
      expect(new Set(tops).size).toBe(1);
    } else {
      await expect(page.getByRole("combobox", { name: "Rank by" })).toBeVisible();
      await expect(page.locator(".finder-radios")).toBeHidden();
      const picks = page.locator(".finder-pick");
      await expect(picks).toHaveCount(3);
      const last = await picks.last().boundingBox();
      expect(last.y + last.height).toBeLessThan((await page.locator("#mobile-nav").boundingBox()).y);
      await expect(picks.locator("strong")).toHaveText(await page.locator(".finder-result h3").allTextContents());
      await expect(picks.locator("small")).toHaveText(await page.locator(".finder-result .source-badge").allTextContents());
      await expect(picks.locator(".finder-score")).toHaveText(await page.locator(".finder-result-top .finder-score small + span").allTextContents());
    }
  }
});

test("a phone match shows its own evidence, opens the record and survives Back without losing the ranking", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/?view=finder&job=coding");
  const picks = page.locator(".finder-pick");
  const panel = page.locator(".finder-result:visible");
  await expect(picks.first()).toHaveAttribute("aria-pressed", "true");
  const url = page.url();
  for (const pick of await picks.all()) {
    await pick.press("Enter");
    await expect(pick).toHaveAttribute("aria-pressed", "true");
    await expect(panel.locator("h3")).toHaveText(await pick.locator("strong").textContent());
    await expect(panel.locator(".finder-tradeoff")).toBeVisible();
    await expect(panel.locator(".license-row")).toBeVisible();
    expect(page.url()).toBe(url);
  }
  const name = await panel.locator("h3").textContent();
  await panel.locator(".card-open").click();
  await expect(recordView(page, "system").locator("h1")).toHaveText(name);
  await page.goBack();
  await expect(recordView(page, "system")).toBeHidden();
  await expect(panel.locator("h3")).toHaveText(name);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(panel).toHaveCount(3);
  await expect(picks.first()).toBeHidden();
});

test("the phone shortlist leads with the selected match’s caveat and keeps terms accessible", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/?view=finder&job=coding");
  const match = page.locator(".finder-result.is-current");
  const warning = match.locator(".finder-tradeoff");
  await expect(warning).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const { top, bottom } = await settle(page, ".finder-result.is-current .finder-tradeoff");
  expect(top).toBeGreaterThan((await page.locator(".finder-pick").last().boundingBox()).y);
  expect(bottom).toBeLessThanOrEqual((await page.locator("#mobile-nav").boundingBox()).y);
  expect(bottom).toBeLessThanOrEqual((await match.locator(".finder-description").boundingBox()).y);
  await expect(match.locator(".source-badge")).toBeHidden();
  await expect(match.getByRole("heading", { name: await page.locator(".finder-pick").first().locator("strong").textContent() })).toHaveCount(1);
  const terms = match.locator(".finder-terms summary");
  if (await terms.count()) {
    await terms.press("Enter");
    await expect(match.locator(".finder-terms span").first()).toBeVisible();
    await expect(page.locator("#record-dialog")).toBeHidden();
    await terms.press("Space");
    await expect(match.locator(".finder-terms span").first()).toBeHidden();
  }
});

test("Compare all shares only the ranked choices and keeps the previous catalog selection", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/?collection=systems&family=agent_system");
  await page.locator('#project-grid [data-compare-id="aider"]').click();
  await openView(page, "finder");
  await shortlist(page, "serve_workload");
  const records = page.locator(".finder-result h3");
  const names = await records.allTextContents();
  const ids = await page.locator("[data-finder-runtime]").evaluateAll(buttons => buttons.map(button => button.dataset.finderRuntime));
  const url = page.url();
  const compare = page.getByRole("button", { name: "Compare all 3" });
  await compare.click();
  const choices = page.locator(".comparison-table thead th strong");
  await expect(choices).toHaveCount(3);
  await expect(page.locator(".comparison-heading")).toContainText("hardware you operate");
  await page.locator("#comparison-copy-link").click();
  await expect(page.locator("#comparison-copy-status")).toHaveText("Comparison link copied.");
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(link).searchParams.get("compare")).toBe("runtime:" + ids.join(","));
  await page.keyboard.press("Escape");
  await expect(compare).toBeFocused();
  expect(page.url()).toBe(url);
  await openView(page, "directory");
  await expect(page.locator('#comparison-tray-items [data-unselect="aider"]')).toBeVisible();
  await page.goto(link);
  await expect(page.locator("#comparison-dialog")).toBeVisible();
  await expect(choices).toHaveCount(names.length);
  for (const [index, name] of names.entries()) await expect(choices.nth(index)).toContainText(name);
});

test("mobile ranking supports keyboard focus, history and widening to desktop", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?view=finder");
  const tile = await revealFinderGoal(page, "coding");
  await tile.press("Enter");
  const picker = page.getByRole("combobox", { name: "Rank by" });
  await expect(page.locator(".finder-result")).toHaveCount(3);
  await expect(picker).toBeFocused();
  await picker.selectOption("developer");
  await expect(picker).toBeFocused();
  await expect(page).toHaveURL(/prefer=developer/);
  await page.goBack();
  await expect(picker).toHaveValue("balanced");
  await expect(tile).toBeVisible();
  await page.goForward();
  await expect(picker).toHaveValue("developer");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole("radio", { name: "Composable developer framework" })).toBeChecked();
  await expect(picker).toBeHidden();
  await expect(page.locator(".finder-goal:visible")).toHaveCount(23);
});

test("choosing a priority reranks the shortlist and writes the URL", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=finder");
  await shortlist(page);
  const balanced = await page.locator(".finder-result h3").allInnerTexts();

  await page.locator('[data-finder-priority="developer"]').click();
  await expect(page).toHaveURL(/prefer=developer/);
  await expect(page.locator("#finder-status")).toContainText("ranked for “Composable developer framework”");
  await expect(page.locator(".finder-result-heading")).toContainText("ranked for “Composable developer framework”");
  await expect(page.locator('[data-finder-priority="developer"]')).toHaveAttribute("aria-checked", "true");

  // Direct use is a trait of the coding agents themselves, so both profiles
  // of it rank Claude Code first. The ranking is exercised by unit tests
  // over every record and every priority; what the screen owes is that the
  // choice lands and the label follows it.
  expect(await page.locator(".finder-result h3").allInnerTexts()).toEqual(balanced);
});

test("Back and Forward retrace the three answers", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=finder");
  await shortlist(page);
  await page.locator('[data-finder-priority="developer"]').click();
  await expect(page.locator(".finder-result")).toHaveCount(3);

  await page.goBack();
  await expect(page).toHaveURL(/prefer=balanced/);
  await expect(page.locator('[data-finder-priority="balanced"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".finder-result")).toHaveCount(3);

  await page.goBack();
  await expect(page).toHaveURL(/view=finder$/);
  await expect(page.locator(".finder-result")).toHaveCount(0);
  await expect(page.locator(".finder-goal")).toHaveCount(23);

  await page.goForward();
  await expect(page).toHaveURL(/job=coding&prefer=balanced/);
  await expect(page.locator(".finder-result")).toHaveCount(3);
});

test("a shared link restores the same three answers and the same three records", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=finder");
  await shortlist(page);
  await page.locator('[data-finder-priority="local"]').click();
  const shared = new URL(page.url()).search;
  const before = await page.locator(".finder-result h3").allInnerTexts();

  await page.goto("/?view=finder");
  await expect(page.locator(".finder-result")).toHaveCount(0);

  await page.goto(`/${shared}`);
  await expect(page.locator(".finder-result")).toHaveCount(3);
  await expect(page.locator(".finder-result h3")).toHaveText(before);
  await expect(page.locator('[data-finder-priority="local"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#finder-status")).toContainText("ranked for “Local execution and control”");
});

test("a goal its direction contradicts, or no goal at all, leaves the URL", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto("/?view=finder&direction=local_runtime&job=coding&prefer=balanced");
  await expect(page).toHaveURL(/view=finder$/);
  await expect(page.locator(".finder-result")).toHaveCount(0);
  await expect(page.locator(".finder-goal")).toHaveCount(23);

  await page.goto("/?view=finder&direction=agent_system&job=not_a_job");
  await expect(page).toHaveURL(/view=finder$/);
  await expect(page.locator(".finder-goal")).toHaveCount(23);

  // A priority the chosen direction does not offer falls back to balanced
  // rather than ranking against a profile it was never written for.
  await page.goto("/?view=finder&job=coding&prefer=serving");
  await expect(page.locator('[data-finder-priority="balanced"]')).toHaveAttribute("aria-checked", "true");
});

test("Browse matches lands on the results and shows the Finder's role set as a removable filter", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=finder");
  await shortlist(page);
  await page.locator("[data-finder-directory]").click();

  // The results begin with the chips row, which holds the Finder chip, so
  // revealDirectoryResults lands the row's top within the same 12px margin
  // under the sticky stack that keepFinderInView uses. Landing on the panel
  // below it would leave the row under the bar.
  const { top: chipsTop, stickyBottom: sb } = await settle(page, "#filter-chips");
  expect(chipsTop).toBeLessThan(900);
  expect(chipsTop).toBeGreaterThanOrEqual(sb - 1);
  expect(chipsTop).toBeLessThanOrEqual(sb + 13);
  const chip = page.getByRole("button", { name: /Finder: Write and maintain software/ });
  await expect(chip).toBeVisible();
  await expect(page.locator("#result-count")).toContainText("Finder match");
  // The three answers belong to the Finder's own view, so the results URL
  // carries none of them.
  await expect(page).not.toHaveURL(/job=|prefer=|direction=/);

  await chip.click();
  // Targeted by id, not accessible name: the label empties on removal, so a
  // name-based locator would stop matching for that reason alone and read as
  // "hidden" regardless of whether the element itself was ever hidden.
  await expect(page.locator("#finder-roles-chip")).toBeHidden();
  await expect(page.locator("#result-count")).not.toContainText("Finder match");
});

// The Finder chip is the only sign that the Finder's roles narrow the list,
// so the handoff never leaves it under the sticky strip and bar (ruling R-T3-4).
test("after Browse matches the Finder chip sits below the sticky strip and bar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=finder");
  await shortlist(page);
  await page.locator("[data-finder-directory]").click();
  const { top, stickyBottom } = await settle(page, "#finder-roles-chip");
  expect(top, `chip top ${top}, sticky bottom ${stickyBottom}`).toBeGreaterThanOrEqual(stickyBottom);
  await expect(page.locator("#result-count")).toBeFocused();
});

test("removing the Finder chip by keyboard moves focus to the result count", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=finder");
  await shortlist(page);
  await page.locator("[data-finder-directory]").click();

  const chip = page.getByRole("button", { name: /Finder: Write and maintain software/ });
  await chip.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#finder-roles-chip")).toBeHidden();
  await expect(page.locator("#result-count")).toBeFocused();
});

test("Browse matches by keyboard moves focus to the result count", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=finder");
  await shortlist(page);

  // The Finder hides itself as it hands off, taking the focused button with it.
  await page.locator("[data-finder-directory]").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#result-count")).toBeFocused();
});

test("Browse matches opens its matches on their first page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?collection=systems&page=3");
  await expect(page.locator("#project-pager .pager-nav span")).toContainText("Page 3 of");
  await openView(page, "finder");
  await shortlist(page);
  await page.locator("[data-finder-directory]").click();

  await expect(page.locator("#result-count")).toContainText("Finder match");
  await expect(page.locator("#project-pager .pager-nav span")).toContainText("Page 1 of");
  await expect(page).not.toHaveURL(/page=/);
});

test("the Finder chip stays clear of the result count, and its × glyph never wraps alone", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=finder");
  await shortlist(page);
  await page.locator("[data-finder-directory]").click();

  async function checkChipLayout() {
    const chip = page.locator("#finder-roles-chip");
    const chipBox = await chip.boundingBox();
    const countBox = await page.locator("#result-count").boundingBox();
    // The count follows the chip in the compact toolbar and may wrap below it.
    await expect(page.locator("#filter-chips #finder-roles-chip")).toBeVisible();
    await expect(page.locator("#result-count")).toBeVisible();
    expect(chipBox.x + chipBox.width <= countBox.x || chipBox.y + chipBox.height <= countBox.y).toBe(true);
    // A Range over the label text node reports one client rect per wrapped
    // line; the × marker sharing the last line's bottom edge means it wrapped
    // together with the label rather than landing alone on its own line.
    const markerGluedToLabel = await chip.evaluate(button => {
      const range = document.createRange();
      range.selectNodeContents(button.firstChild);
      const labelRects = range.getClientRects();
      const markerRect = button.querySelector('[aria-hidden="true"]').getBoundingClientRect();
      return Math.abs(labelRects[labelRects.length - 1].bottom - markerRect.bottom) < 2;
    });
    expect(markerGluedToLabel).toBe(true);
  }

  await checkChipLayout();
  await page.setViewportSize({ width: 375, height: 800 });
  await checkChipLayout();
});

// The role set still has no URL key of its own, so a Back that leaves Systems'
// URL state as it was must not widen the list the Finder chose (ruling R18).
test("Back after closing a record keeps the Finder's role set", async ({ page }) => {
  // The Systems dot must remain visible even while Inference services is active.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=finder");
  await shortlist(page);
  await page.locator("[data-finder-directory]").click();
  await expect(page.locator("#finder-roles-chip")).toBeVisible();
  const before = await page.locator("#result-count").textContent();
  await page.locator("#project-grid [data-project]").first().click();
  await expect(recordView(page, "system")).toBeVisible();
  await closeRecord(page, "system");
  await expect(recordView(page, "system")).toBeHidden();
  await page.goBack();
  await expect(page.locator("#finder-roles-chip")).toBeVisible();
  await expect(page.locator("#result-count")).toContainText("Finder match");
  await expect(page.locator("#result-count")).toHaveText(before);
  await expect(collectionDot(page, "systems")).toHaveClass(/is-finder/);

  // A Back inside another collection leaves Systems alone, as a strip switch
  // does. The Systems strip entry clears the family by design, so the way
  // back into Systems is Back to the entry the Finder landed on.
  await page.locator("#project-grid [data-project]").first().click();
  await closeRecord(page, "system");
  await expect(recordView(page, "system")).toBeHidden();
  await openCollection(page, "inference");
  await page.locator("#inference-grid [data-inference-service]").first().click();
  await expect(recordView(page, "inference")).toBeVisible();
  await page.goBack();
  await expect(recordView(page, "inference")).toBeHidden();
  await expect(page.locator("#inference-directory-panel")).toBeVisible();
  await expect(collectionDot(page, "systems")).toHaveClass(/is-finder/);
  await page.goBack();
  await expect(page.locator("#systems-directory-panel")).toBeVisible();
  await expect(page.locator("#finder-roles-chip")).toBeVisible();
  await expect(page.locator("#result-count")).toContainText("Finder match");
  await expect(page.locator("#result-count")).toHaveText(before);
  await expect(collectionDot(page, "systems")).toHaveClass(/is-finder/);
});

// The priority row. Choosing a job paints it, and the shortlist under it, below
// every goal tile, so the page scrolls it into view once per choice: on a click or
// keyboard choice, and when the Finder opens with a job already set.

test("priority row: choosing a job brings it into view, and choosing a priority does not scroll", async ({ page }) => {
  for (const [width, height] of [[375, 812], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/?view=finder");
    await shortlist(page);
    await expectPriorityRowInView(page, `${width} px, after choosing a job`);

    // A priority re-ranks the shortlist in place: the page asks for no scroll,
    // and the row stays where the reader sees it. scrollY itself is another
    // matter on a phone. Its status line above the tiles gains a line when the
    // ranking names a longer priority (the desktop line fits both), and
    // Chromium's scroll anchoring then moves scrollY by that line to keep the
    // row still, so the row is what is held still there and scrollY at 1440.
    await page.evaluate(() => {
      window.scrollRequests = 0;
      for (const method of ["scrollTo", "scroll", "scrollBy"]) {
        const request = window[method].bind(window);
        window[method] = (...args) => { window.scrollRequests += 1; return request(...args); };
      }
    });
    const place = () => page.evaluate(() => ({ scrollY: window.scrollY, rowTop: document.querySelector(".finder-priorities").getBoundingClientRect().top }));
    const before = await place();
    expect(before.scrollY, `${width} px: the page did scroll to the row`).toBeGreaterThan(0);
    await rankFinderBy(page, "developer");
    await expect(page).toHaveURL(/prefer=developer/);
    await expect(page.locator('[data-finder-priority="developer"]')).toHaveAttribute("aria-checked", "true");
    if (width < 768) await expect(page.locator("#finder-rank")).toHaveValue("developer");
    const after = await place();
    expect(await page.evaluate(() => window.scrollRequests), `${width} px: a priority asks for no scroll`).toBe(0);
    expect(Math.abs(after.rowTop - before.rowTop), `${width} px: the row stays where it was`).toBeLessThanOrEqual(1);
    if (width > 720) expect(after.scrollY, `${width} px: a priority leaves scrollY unchanged`).toBe(before.scrollY);
  }
});

test("priority row: a row already on screen below the header does not move the page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1400 });
  await page.goto("/?view=finder");
  await shortlist(page);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expectPriorityRowInView(page, "tall desktop");
});

// The shortlist first paints a placeholder and paints again when the reviewed
// scores arrive. The second paint leaves the page where the first put it.
test("priority row: the shortlist replacing its placeholder does not scroll the page again", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route(/\/app\/detail\/system\//, async route => {
    await held;
    await route.continue();
  });
  await page.goto("/?view=finder");
  const tile = await revealFinderGoal(page, "coding");
  await tile.click();
  await expect(page.getByRole("heading", { name: "Reading the reviewed scores…" })).toBeVisible();
  await expectPriorityRowInView(page, "while the scores load");
  const before = await page.evaluate(() => window.scrollY);
  expect(before, "the page scrolled to the row at the choice").toBeGreaterThan(0);

  release();
  await expect(page.locator(".finder-result")).toHaveCount(3);
  expect(await page.evaluate(() => window.scrollY), "the scores landing does not scroll").toBe(before);
});

// A goal tile carried the attribute the "Open shortlist →" banner's handler
// reads, so a tile click also ran openFinderAt, which asks the page for its top.
// From the last tile on a phone that sent the reader 1,700 px up, away from the
// shortlist their click had just chosen.
test("priority row: choosing a job from the last tile on a phone does not throw the page to the top", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/?view=finder");
  const last = page.locator(".finder-goal").last();
  await last.waitFor({ state: "attached" });
  for (const button of await page.locator(".finder-disclosure").all()) await button.click();
  await last.scrollIntoViewIfNeeded();
  const start = await page.evaluate(() => window.scrollY);
  expect(start, "the last tile sits far down the page").toBeGreaterThan(1000);
  // Everything from here on is recorded: how far up the page ever gets, and
  // every scroll the page itself asks for. The first is what the reader sees. The
  // second catches a request for the top that a later scroll to the row would
  // hide, since an explicit scroll cancels the glide it interrupts.
  await page.evaluate(() => {
    window.lowestScroll = window.scrollY;
    window.addEventListener("scroll", () => { window.lowestScroll = Math.min(window.lowestScroll, window.scrollY); });
    window.scrollCalls = [];
    const request = window.scrollTo.bind(window);
    window.scrollTo = (...args) => { window.scrollCalls.push(args); return request(...args); };
  });
  await last.click();
  // The last job has fewer than three matches, so the shortlist is awaited by
  // its first card rather than a count.
  await expect(page.locator(".finder-result").first()).toBeVisible();
  await settle(page, ".finder-priorities");
  const scrollCalls = await page.evaluate(() => window.scrollCalls);
  expect(scrollCalls.filter(([options]) => options?.top === 0), "a tile click never asks the page for its top").toEqual([]);
  // A line more or less in the status text above the tiles moves scrollY by that
  // line (scroll anchoring); a glide to the top is 1,700 px.
  expect(await page.evaluate(() => window.lowestScroll), "the page never went back up").toBeGreaterThanOrEqual(start - 100);
  await expectPriorityRowInView(page, "from the last tile");
});

// A phone's bottom bar is fixed over the last 64 px of the screen, so a row whose
// top sits behind it is inside the viewport and still out of the reader's sight.
test("priority row: a row that would land behind the phone's bottom bar is scrolled clear of it", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/?view=finder");
  await shortlist(page);
  // Park the page with the row 32 px above the bottom edge of the screen, then
  // choose another job from a tile that is on screen. Left where it is, the new
  // row would sit under the bar.
  const offset = await page.locator(".finder-priorities").evaluate(row => row.getBoundingClientRect().top + window.scrollY);
  await page.evaluate(top => window.scrollTo({ top, behavior: "instant" }), offset - 780);
  const barTop = await page.locator("#mobile-nav").evaluate(bar => bar.getBoundingClientRect().top);
  expect(barTop, "the parked row is behind the bar").toBeLessThan(780 - 26);
  await page.locator(".finder-goal:visible").nth(-3).click();
  await expect(page.locator(".finder-result").first()).toBeVisible();
  await expectPriorityRowInView(page, "from behind the bottom bar");
});

test("priority row: a Finder link that names a job opens with it in view on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  // `direction` only makes a link legible; the job alone restores both.
  for (const query of ["view=finder&direction=agent_system&job=coding&prefer=balanced", "view=finder&job=coding"]) {
    await page.goto(`/?${query}`);
    await expect(page.locator(".finder-result")).toHaveCount(3);
    // Web fonts swap in after boot and can move the row a few pixels.
    await page.evaluate(() => document.fonts.ready);
    await expectPriorityRowInView(page, query);
  }
});

test("priority row: a front-door job button, clicked from a scrolled page, opens the Finder with it in view", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.evaluate(() => window.scrollTo({ top: 300, behavior: "instant" }));
  await page.locator('#door-jobs [data-door-direction="agent_system"]').click();
  await expect(page.locator("#finder")).toHaveClass(/is-active/);
  await expect(page.locator(".finder-result")).toHaveCount(3);
  await expectPriorityRowInView(page, "front-door job");
});

test("priority row: the search banner's Open shortlist opens the Finder with it in view on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  // Boot payloads arrive after load. Reading goals before they land caches an
  // empty list, and a later search then has nothing eligible to shortlist.
  // Phones hide the other families, so the first tile can be attached and hidden.
  await page.locator("[data-element]").first().waitFor({ state: "attached" });
  // Any Finder goal with records to shortlist, asked for by its own label.
  const goal = await page.locator("#door-jobs button").first().textContent();
  await searchAll(page, goal);
  const hint = page.locator('[data-job-hint="all"]');
  await expect(hint).toContainText("Looks like a job:");
  await hint.getByRole("button", { name: /Open shortlist/ }).click();
  await expect(page.locator("#finder")).toHaveClass(/is-active/);
  await expect(page.locator(".finder-result")).toHaveCount(3);
  await expectPriorityRowInView(page, "search banner");
});

// Both scrolls are instant, as the Directory's own handoff is, so reduced
// motion has nothing to switch off. Measured at once, with no wait for the page
// to settle: an animated scroll would still be on its way.
test("priority row: with reduced motion the row is in place the moment a job is chosen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?view=finder");
  const tile = await revealFinderGoal(page, "coding");
  await tile.click();
  // The row is looked up when measuring: the shortlist repaints as its scores
  // land, and a handle taken before that would point at a detached copy.
  const { top, headerBottom } = await page.evaluate(() => ({
    top: document.querySelector(".finder-priorities").getBoundingClientRect().top,
    headerBottom: document.querySelector(".site-header").getBoundingClientRect().bottom,
  }));
  expect(top).toBeGreaterThanOrEqual(headerBottom - 1);
  expect(top).toBeLessThan(812);
});
