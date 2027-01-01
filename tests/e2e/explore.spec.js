const { test, expect } = require("@playwright/test");
const { decodeModelPayload, labRelations } = require("../../web/app-core.js");
const { openView } = require("./helpers/landing");
const { hold } = require("./helpers/requests");
const { expectFilter, recordHeading, recordView } = require("./helpers/results");
const { models } = require("../../directory/models.json");
const { projects } = require("../../directory/projects.json");
const taxonomy = require("../../directory/taxonomy.json");
const { runtimes } = require("../../directory/local-runtimes.json");

test("Concepts presents the dimensions and weights for each published score profile", async ({ page }) => {
  await page.goto("/?view=taxonomy");
  const profiles = [...taxonomy.score_profiles, taxonomy.inference_service_score_profile,
    taxonomy.local_runtime_score_profile, taxonomy.model_score_profile];
  for (const profile of profiles) {
    const group = page.locator(".taxonomy-group").filter({ has: page.getByRole("heading", { name: profile.name, exact: true }) });
    const items = group.locator(".taxonomy-item");
    await expect(items).toHaveCount(profile.dimensions.length);
    await expect(items.locator("p")).toHaveText(profile.dimensions.map(item => item.definition));
    await expect(items.locator("strong")).toHaveText(profile.dimensions.map(item => new RegExp(`· ${Math.round(item.weight * 100)}%$`)));
  }
});

test("Explore counts reviewed releases and every matrix link matches its catalog slice", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await openView(page, "explore");
  await expect(page).toHaveURL(/view=explore/);
  await expect(page.locator("#explore-data-note")).toContainText(`${models.length} reviewed releases`);
  await expect(page.locator(".docs-button")).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#badge-legend")).not.toBeVisible();
  await expect(page.locator("#explore .score-ring, #explore .compare-toggle")).toHaveCount(0);
  const links = await page.locator("#model-access-content .access-matrix a").evaluateAll(items => items.map(item => ({
    href: item.getAttribute("href"), count: Number(item.querySelector("strong").textContent),
  })));
  expect(links.length).toBeGreaterThan(0);
  for (const { href, count } of links) {
    const params = new URLSearchParams(href.slice(1));
    const expected = models.filter(model => model.source_model === params.get("sourceModel")
      && model.distribution_modes.includes(params.get("distribution")));
    expect(count).toBe(expected.length);
    await page.goto(`/${href}`);
    await expect(page.locator("#model-result-count .result-total")).toHaveText(`${count} ${count === 1 ? "model" : "models"}`);
    await expect(page.locator("#model-grid .imported-model-card")).toHaveCount(0);
    await expectFilter(page, "models", "sourceModel", params.get("sourceModel"));
    await expectFilter(page, "models", "distribution", params.get("distribution"));
  }
  expect(errors).toEqual([]);
});

test("distribution links, record dialogs, reload and Back preserve the exploration path", async ({ page }) => {
  await page.goto("/?view=explore");
  for (const mode of taxonomy.model_distribution_modes) {
    const expected = models.filter(model => model.distribution_modes.includes(mode.id)).length;
    const link = page.locator(`.access-route-list a[href*="distribution=${mode.id}"]`);
    await expect(link.locator("strong")).toHaveText(String(expected));
  }
  const link = page.locator(".access-route-list a").first();
  await link.focus();
  await page.keyboard.press("Enter");
  await expectFilter(page, "models", "distribution", "downloadable_weights");
  await page.reload();
  await expectFilter(page, "models", "distribution", "downloadable_weights");
  await page.locator("#model-grid [data-model]").first().click();
  await expect(recordView(page, "model")).toBeVisible();
  await page.goBack();
  await expect(recordView(page, "model")).not.toBeVisible();
  await page.goBack();
  await expect(page.locator("#explore")).toBeVisible();
  await page.reload();
  await expect(page.locator("#explore-title")).toBeVisible();
});

test("exact combinations sum to the reviewed population with one row per release", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?view=explore");
  await expect(page.locator("#explore-data-note")).toContainText(`${models.length} reviewed releases`);
  const names = Object.fromEntries(taxonomy.model_distribution_modes.map(mode => [mode.name, mode.id]));
  const rows = await page.locator(".access-combos-section tbody tr:has(th)").evaluateAll(items => items.map(item => ({
    label: item.querySelector("th").textContent,
    count: Number(item.querySelector("strong").textContent),
    share: item.querySelector(".combo-share").textContent,
    interactive: Boolean(item.querySelector("button")),
  })));
  expect(rows.length).toBe(2 ** taxonomy.model_distribution_modes.length);
  let sum = 0;
  for (const { label, count, share, interactive } of rows) {
    const modes = label === "No recorded distribution" ? null : label.endsWith(" only")
      ? [names[label.replace(/ only$/, "")]]
      : label.split(" + ").map(name => names[name]);
    const expected = models.filter(model => {
      const actual = [...new Set(model.distribution_modes || [])].sort();
      return modes === null ? actual.length === 0 : actual.join("+") === [...modes].sort().join("+");
    });
    expect(count).toBe(expected.length);
    expect(share).toBe(`${Math.round(1000 * count / models.length) / 10}%`);
    expect(interactive).toBe(count > 0 && modes !== null);
    sum += count;
  }
  expect(sum).toBe(models.length);
  expect(errors).toEqual([]);
});

test("exact combinations use one count per row with readable shares and full-width disclosure", async ({ page }) => {
  await page.goto("/?view=explore");
  const table = page.getByRole("table", { name: "Exact combinations" });
  await expect(table.getByRole("columnheader")).toHaveText(["Combination", "Releases", "Share"]);
  await page.evaluate(() => document.fonts.ready);
  const button = table.getByRole("button").first();
  const count = await button.textContent();
  expect(count).toMatch(/^\d+$/);
  await expect(button).toHaveAccessibleName(new RegExp(`^${count} releases? · `));
  const track = table.locator(".access-route-track").first();
  const ratio = await track.evaluate(bar => bar.firstElementChild.offsetWidth / bar.offsetWidth);
  expect(ratio).toBeCloseTo(Number(count) / models.length, 2);
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 740 });
    await expect(track).toBeHidden();
    await expectCellsToFit(table.locator("th, td:visible"), width);
    const box = await button.boundingBox();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    await button.press("Enter");
    const members = table.locator(".access-combo-members:visible");
    await expect(members.getByRole("button")).toHaveCount(Number(count));
    expect((await members.boundingBox()).width).toBeGreaterThan(.9 * (await table.boundingBox()).width);
    await expect(button).toHaveText(count);
    await button.press("Space");
    await expect(members).toHaveCount(0);
    await expect(button).toBeFocused();
  }
  await expect(page).toHaveURL(/\?view=explore$/);
});

test("combination members disclose and open record dialogs with Back restoring Explore", async ({ page }) => {
  await page.goto("/?view=explore");
  const toggle = page.locator(".access-combos-section [data-combo-members]").first();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const list = page.locator(".access-combos-section .access-combo-members").first();
  await expect(list).toBeVisible();
  const member = list.locator("button").first();
  const name = await member.textContent();
  await member.click();
  await expect(recordView(page, "model")).toBeVisible();
  await expect(recordHeading(page, "model")).toHaveText(name);
  await page.goBack();
  await expect(recordView(page, "model")).not.toBeVisible();
  await expect(page.locator("#explore")).toBeVisible();
  await expect(list).toBeVisible();
  await expect(member).toBeFocused();
});

test("trait co-occurrence rows sum to each family's active systems", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?view=explore");
  const active = projects.filter(project => project.status === "active");
  const deployment = page.locator("#system-deployment-content");
  await expect(deployment.locator("h4")).toHaveCount(3);
  const tables = await deployment.locator("table[id^='cooccur-']").evaluateAll(items => items.map(table => ({
    id: table.id,
    counts: Array.from(table.querySelectorAll("tbody th small"), cell => Number(cell.textContent.split(" ")[0])),
  })));
  expect(tables.length).toBeGreaterThan(0);
  for (const { id, counts } of tables) {
    const familyId = id.split("-").pop();
    const expected = active.filter(project => project.system_family === familyId);
    expect(counts.reduce((a, b) => a + b, 0), id).toBe(expected.length);
  }
  expect(errors).toEqual([]);
});

test("deployment flips axes on phones without changing links, shares or keyboard focus", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/?view=explore#deployment-title");
  const grid = page.locator("#deployment-heatmap");
  const counts = () => grid.locator("td").evaluateAll(items => items.map(cell =>
    [cell.querySelector("a")?.href, cell.innerText]).sort());
  await expect(grid).toBeVisible();
  const desktop = await counts();
  const families = await grid.locator("tbody tr").count();
  const modes = await grid.locator("thead th").count() - 1;
  const focused = grid.locator("a").nth(1);
  await focused.focus();
  const href = await focused.getAttribute("href");
  await page.setViewportSize({ width: 320, height: 667 });
  await expect(grid.locator("tbody tr")).toHaveCount(modes);
  await expect(grid.locator("thead th")).toHaveCount(families + 1);
  await expect(grid.locator("a:focus")).toHaveAttribute("href", href);
  expect(await counts()).toEqual(desktop);
  await expectCellsToFit(grid.locator("th, a"), 320);
  const picker = page.locator(".deployment-picker");
  await expect(picker).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await grid.evaluate(table => table.scrollIntoView({ block: "start", behavior: "instant" }));
  const pickerBox = await picker.boundingBox();
  const heading = await grid.locator("thead th").first().boundingBox();
  expect(heading.y).toBeCloseTo(pickerBox.y + pickerBox.height, 0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(grid.locator("tbody tr")).toHaveCount(families);
  expect(await counts()).toEqual(desktop);
});

test("license and provider tables keep every local-first outcome in view", async ({ page }) => {
  await page.goto("/?view=explore#deployment-title");
  const tables = page.locator('#local-license-table, [id^="cooccur-provider-local-"].deployment-table');
  await expect(tables).toHaveCount(4);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1280, 375, 320, 768]) {
    await page.setViewportSize({ width, height: 740 });
    await expectCellsToFit(tables.locator("th, .deployment-cell"), width);
    for (const table of await tables.all()) {
      const region = table.locator("..");
      await expect(region).not.toHaveAttribute("tabindex", "0");
      await expect(region).not.toHaveAttribute("aria-describedby");
      await expect(table.getByRole("columnheader").last()).toHaveText("Not recorded");
      const box = await table.boundingBox();
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(await region.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      const target = await table.locator(".deployment-cell").first().boundingBox();
      expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
    }
  }
  await expect(page.locator("#local-license-table-hint")).toBeHidden();
});

async function positionDeploymentCaption(page, id, gap) {
  await page.locator(`#${id}-caption`).evaluate(async (target, gap) => {
    const edge = document.querySelector(".deployment-picker").getBoundingClientRect().bottom;
    window.scrollBy({ top: target.getBoundingClientRect().top - edge - gap, behavior: "instant" });
    await new Promise(requestAnimationFrame);
  }, gap);
}

// Reproduce the gaps left above the caption by the desktop panel and phone sheet.
for (const [width, height, gap] of [[1440, 900, 41], [375, 667, 108]]) {
  test(`deployment picker follows the visible report in both scroll directions at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/?view=explore#deployment-title");
    const url = page.url();
    const picker = page.locator("#deployment-jump");
    const counter = page.locator("#deployment-index span");
    const previous = "cooccur-provider-local-agent_system";
    const current = "cooccur-provider-deployment-agent_system";
    await expect(picker).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const ids = await picker.locator("option").evaluateAll(options => options.map(option => option.value));
    const expectReport = async id => {
      await expect(picker).toHaveValue(id);
      await expect(counter).toHaveText(`${ids.indexOf(id) + 1} / ${ids.length}`);
    };
    await picker.selectOption(previous);
    const caption = page.locator(`#${previous}-caption`);
    await expect(caption).toBeFocused();
    await expectReport(previous);

    await positionDeploymentCaption(page, current, gap);
    await expectReport(current);
    await expect(caption).toBeFocused();
    const row = page.locator(`#${current} tbody tr`).filter({ hasText: "Multi-provider" });
    const toggle = row.getByRole("button", { name: /Local CLI/ });
    await toggle.click();
    await expect(page.locator("#deployment-members")).toBeVisible();
    await expectReport(current);
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    await expectReport(current);
    await positionDeploymentCaption(page, previous, gap);
    await expectReport(previous);
    await expect(page).toHaveURL(url);
  });
}

for (const [width, height, timing] of [
  [1440, 900, "while fonts load"],
  [390, 844, "before the queued frame"],
  [375, 667, "on reload"],
]) {
  test(`early deployment choice ${timing} survives fragment restoration at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const path = "/?view=explore#deployment-title";
    if (timing === "on reload") {
      await page.goto(path);
      await expect(page.locator("#deployment-title")).toBeInViewport();
    }
    const release = await hold(page, "**/fonts/ibm-plex-sans-latin-500-*.woff2*");
    if (timing === "on reload") await page.reload({ waitUntil: "domcontentloaded" });
    else await page.goto(path, { waitUntil: "domcontentloaded" });
    const url = page.url();
    const picker = page.locator("#deployment-jump");
    const table = "cooccur-provider-local-agent_system";
    await expect(picker).toBeVisible();
    expect(await page.evaluate(() => document.fonts.status)).toBe("loading");
    const ids = await picker.locator("option").evaluateAll(options => options.map(option => option.value));
    if (timing === "before the queued frame") {
      // Choose after restoration queues its frame, but before that frame runs.
      await picker.evaluate((select, id) => {
        document.fonts.ready.then(() => {
          select.value = id;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        });
      }, table);
    } else {
      if (timing === "on reload") {
        // Let native scroll restoration start. Only the latest choice should win.
        await page.evaluate(async () => {
          for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
        });
        await picker.selectOption("cooccur-provider-deployment-agent_system");
      }
      await picker.selectOption(table);
    }
    release();
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
    });
    await expect(picker).toHaveValue(table);
    await expect(page.locator("#deployment-index span")).toHaveText(`${ids.indexOf(table) + 1} / ${ids.length}`);
    const caption = page.locator(`#${table}-caption`);
    await expect(caption).toBeFocused();
    const bar = await page.locator(".deployment-picker").boundingBox();
    expect((await caption.boundingBox()).y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    await expect(caption).toBeInViewport({ ratio: 1 });
    expect(page.url()).toBe(url);
  });
}

test("deployment picker respects short tables and updates on height-only resizes", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1400 });
  await page.goto("/?view=explore#deployment-title");
  const picker = page.locator("#deployment-jump");
  await expect(picker).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const short = "cooccur-local-deployment-agent_system";
  await picker.selectOption(short);
  // A longer table also fits below this one. Moving just past the caption
  // must not advance the picker while the short table is still in view.
  await positionDeploymentCaption(page, short, -40);
  await expect(page.locator(`#${short}`)).toBeInViewport();
  await expect(picker).toHaveValue(short);

  const next = "cooccur-provider-deployment-agent_system";
  await positionDeploymentCaption(page, next, 180);
  await expect(picker).toHaveValue(next);
  await page.setViewportSize({ width: 1440, height: 440 });
  await expect(picker).toHaveValue("cooccur-provider-local-agent_system");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(picker).toHaveValue(next);
});

test("deployment picker reaches every table and a phone sheet restores the exact provider list after Back", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/?view=explore#deployment-title");
  const url = page.url();
  const picker = page.locator("#deployment-jump");
  const tables = page.locator("#system-deployment-content table");
  await expect(picker).toBeVisible();
  expect(await picker.locator("option").evaluateAll(options => options.map(option => option.value)))
    .toEqual(await tables.evaluateAll(items => items.map(table => table.id)));
  const id = "cooccur-provider-deployment-agent_system";
  await picker.selectOption(id);
  await expect(page.locator(`#${id}-caption`)).toBeInViewport({ ratio: 1 });
  await expectCellsToFit(page.locator(".deployment-report > p"), 375);
  await expect(page).toHaveURL(url);
  const row = page.locator(`#${id} tbody tr`).filter({ hasText: "Multi-provider" });
  const toggle = row.getByRole("button", { name: /Local CLI/ });
  const expected = projects.filter(project => project.status === "active" && project.system_family === "agent_system"
    && project.provider_relationship === "multi_provider" && project.deployment.includes("local_cli")).map(item => item.id).sort();
  await toggle.click();
  const sheet = page.locator("#deployment-sheet");
  await expect(sheet).toHaveAccessibleName(/Agent systems.*Multi-provider.*Local CLI/);
  const members = sheet.locator("li button");
  expect(await members.evaluateAll(buttons => buttons.map(button => button.dataset.project).sort())).toEqual(expected);
  await expectCellsToFit(members, 375);
  expect((await members.first().boundingBox()).width).toBeGreaterThan(300);
  await members.last().click();
  await expect(recordView(page, "system")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(url);
  await expect(members.last()).toBeFocused();
  await expect(members.last()).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(sheet).not.toBeVisible();
  await expect(toggle).toBeFocused();
  await expect(picker).toHaveValue(id);
});

test("co-occurrence drill-downs reach exact systems and dialogs with Back restoring Explore", async ({ page }) => {
  await page.goto("/?view=explore");
  const link = page.locator("#cooccur-local-deployment-agent_system a").first();
  const params = new URLSearchParams((await link.getAttribute("href")).slice(1));
  await link.click();
  await expect(page).toHaveURL(/collection=systems/);
  await expect(page).toHaveURL(new RegExp(`family=${params.get("family")}`));
  await expectFilter(page, "systems", "deployment", params.get("deployment"));
  await expectFilter(page, "systems", "localOnly", params.get("localOnly"));
  const expected = projects.filter(project => project.status === "active"
    && project.system_family === params.get("family")
    && String(project.local_first === true ? "1" : project.local_first === false ? "0" : "unknown") === params.get("localOnly")
    && (project.deployment || []).includes(params.get("deployment")));
  await expect(page.locator("#result-count")).toContainText(`${expected.length} projects ·`);
  await page.goBack();
  await expect(page.locator("#explore")).toBeVisible();
  const toggle = page.locator("#cooccur-provider-local-agent_system [data-cooccur-members]").first();
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const member = page.locator("#deployment-members [data-project]").first();
  const name = await member.textContent();
  await member.click();
  await expect(recordView(page, "system")).toBeVisible();
  await expect(recordHeading(page, "system")).toHaveText(name);
  await page.goBack();
  await expect(recordView(page, "system")).not.toBeVisible();
  await expect(page.locator("#explore")).toBeVisible();
  await expect(member).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.fonts.ready);
  const tables = page.locator("#system-deployment-content .deployment-table");
  await expectCellsToFit(tables.locator("a:visible, button:visible"), 390);
});

test("lab relationships count covered releases and disclose unmatched developers", async ({ page }) => {
  const labs = require("../../directory/labs.json").labs;
  const names = new Set(labs.flatMap(lab => lab.catalog_names));
  const missing = models.filter(model => !names.has(model.developer));
  const covered = models.length - missing.length;
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?view=explore");
  await expect(page.locator("#lab-relationships")).toBeVisible();
  await expect(page.locator("#lab-relationships-data-note")).toHaveText(`${labs.length.toLocaleString("en-US")} labs cover ${covered.toLocaleString("en-US")} of ${models.length.toLocaleString("en-US")} reviewed releases.`);
  const unmatched = [...new Set(missing.map(model => model.developer))].sort();
  if (unmatched.length) {
    await expect(page.locator("#lab-relationships-content")).toContainText(`Developer names matching no lab: ${unmatched.join(", ")}.`);
  }
  const rows = await page.locator("#lab-relationships-content tbody tr").evaluateAll(items => items.map(item => ({
    name: item.querySelector("th").textContent,
    count: Number(item.querySelector("strong").textContent),
  })));
  expect(rows.length).toBe(labs.length);
  expect(rows.reduce((total, row) => total + row.count, 0)).toBe(covered);
  for (const row of rows) {
    const lab = labs.find(entry => entry.name === row.name);
    const expected = models.filter(model => (lab.catalog_names || []).includes(model.developer)).length;
    expect(row.count).toBe(expected);
  }
  expect(errors).toEqual([]);
});

test("lab namespaces stack under their labs on phones without losing sort, links or column headers", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/?view=explore#lab-relationships-title");
  const table = page.locator(".lab-releases");
  const counts = page.locator(".lab-counts");
  await expect(counts.locator("p")).toBeHidden();
  await counts.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(counts.locator("p")).toContainText("Linked results also include imports");
  const sort = page.locator("#lab-release-order");
  await sort.selectOption("name");
  await expect(table.getByRole("columnheader")).toHaveText(["Lab", "Reviewed releases", "Models.dev namespaces"]);
  const row = table.locator("tbody tr:has(a)").first();
  const link = row.getByRole("link");
  const href = await link.getAttribute("href");
  const name = row.getByRole("rowheader");
  const namespace = row.getByRole("cell").last();
  const bar = row.locator(".access-route-track");
  for (const width of [375, 320, 1280]) {
    await page.setViewportSize({ width, height: 812 });
    await expect(sort).toHaveValue("name");
    await expect(link).toHaveAttribute("href", href);
    await expect(link.locator("strong")).toHaveCSS("text-decoration-line", "underline");
    const [lab, source, track, count] = await Promise.all([name, namespace, bar, link.locator("strong")].map(item => item.boundingBox()));
    if (width < 768) {
      expect(source.x).toBeCloseTo(lab.x, 0);
      expect(source.y).toBeGreaterThanOrEqual(lab.y + lab.height - 1);
      expect(track.x + track.width).toBeLessThan(count.x);
      expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
    } else {
      expect(source.x).toBeGreaterThan(track.x + track.width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await sort.selectOption("fewest");
  await expect(table.getByRole("link").locator("strong").filter({ hasText: /^0$/ })).toHaveCount(0);
  await expect(page).toHaveURL(/\?view=explore#lab-relationships-title$/);
});

test("Explore follows shared fragments below sticky topics and sorts lab counts without changing links", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/?view=explore#lab-relationships-title");
  const title = page.locator("#lab-relationships-title");
  const topics = page.locator(".explore-sections");
  await expect(title).toBeInViewport();
  await expect(topics.locator("[aria-current]")).toHaveText("Lab relationships");
  const nav = await topics.boundingBox();
  const edge = nav.y + nav.height;
  expect((await title.boundingBox()).y).toBeGreaterThanOrEqual(edge - 1);
  const table = page.locator(".lab-releases");
  const rows = table.locator("tbody tr");
  const values = await rows.evaluateAll(items => items.map(row => {
    const bar = row.querySelector(".access-route-track");
    return {
      count: Number(row.querySelector("strong").textContent),
      fraction: bar.firstElementChild.getBoundingClientRect().width / bar.getBoundingClientRect().width,
      name: row.querySelector("th").textContent,
    };
  }));
  const counts = values.map(row => row.count);
  expect(counts).toEqual([...counts].sort((a, b) => b - a));
  for (const row of values) expect(row.fraction).toBeCloseTo(row.count / counts[0], 2);
  const order = page.locator("#lab-release-order");
  await order.selectOption("name");
  await expect(table.locator("th[aria-sort=ascending]")).toHaveText("Lab");
  const names = values.map(row => row.name).sort((a, b) => a.localeCompare(b));
  await expect(rows.locator("th")).toHaveText(names);
  await order.selectOption("reverse");
  await expect(rows.locator("th")).toHaveText(names.reverse());
  await order.selectOption("fewest");
  await expect(rows.locator("strong")).toHaveText(counts.reverse().map(String));
  await expect(page).toHaveURL(/\?view=explore#lab-relationships-title$/);
  await page.evaluate(() => window.scrollBy({ top: 600, behavior: "instant" }));
  expect((await table.locator("thead th").first().boundingBox()).y).toBeCloseTo(edge, 0);
  expect((await topics.boundingBox()).y).toBeCloseTo(nav.y, 0);
});

for (const [width, height] of [[1440, 900], [375, 667]]) {
  test(`reloading Lab relationships keeps the heading and sort below the sticky topics at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/?view=explore#lab-relationships-title");
    const title = page.locator("#lab-relationships-title");
    await expect(title).toBeInViewport();
    const address = page.url();

    // Hold the report's medium weight only. The header must load for native
    // scroll restoration to start before the report fonts finish loading.
    const release = await hold(page, "**/fonts/ibm-plex-sans-latin-500-*.woff2*");
    await page.reload({ waitUntil: "domcontentloaded" });
    await title.waitFor();
    const fontStatus = await page.evaluate(async () => {
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      return document.fonts.status;
    });
    release();
    expect(fontStatus).toBe("loading");

    // An instant jump can look correct for one frame before the browser moves again.
    const gaps = await page.evaluate(async () => {
      await document.fonts.ready;
      for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
      const edge = document.querySelector(".explore-sections").getBoundingClientRect().bottom;
      return ["#lab-relationships-title", "#lab-release-order"].map(selector =>
        document.querySelector(selector).getBoundingClientRect().top - edge);
    });
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(-1);
    await expect(title).toBeInViewport({ ratio: 1 });
    await expect(page.locator("#lab-release-order")).toBeInViewport({ ratio: 1 });
    await expect(page.locator("#explore-topics [aria-current]")).toHaveText("Lab relationships");
    expect(page.url()).toBe(address);
  });
}

test("phone Explore fits the access routes and the topic picker navigates the same fragments", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?view=explore");
  const bars = page.locator(".access-route-list");
  await expect(bars).toBeInViewport();
  const chart = await bars.boundingBox();
  expect(chart.y + chart.height).toBeLessThan((await page.locator("[data-mobile-nav=explore]").boundingBox()).y);
  await page.locator(".explore-method summary").click();
  await expect(page.locator(".explore-method .explore-compact")).toContainText("imported records excluded");
  const picker = page.locator(".explore-sections button");
  await picker.click();
  const labs = page.locator('#explore-topics a[href="#lab-relationships-title"]');
  await labs.focus();
  await page.keyboard.press("Escape");
  await expect(picker).toBeFocused();
  await expect(labs).toBeHidden();
  await picker.click();
  await labs.click();
  await expect(page).toHaveURL(/#lab-relationships-title$/);
  await expect(page.locator("#lab-relationships-title")).toBeInViewport();
  await expect(picker).toContainText("Lab relationships");
  await expect(picker).toHaveAttribute("aria-expanded", "false");
  await page.goBack();
  await expect(bars).toBeInViewport();
  await page.goForward();
  await expect(page.locator("#lab-relationships-title")).toBeInViewport();
});

test("lab relationship drill-downs reach the lab's releases and imports with Back restoring Explore", async ({ page }) => {
  await page.goto("/?view=explore#lab-relationships-title");
  const link = page.locator("#lab-relationships-content tbody a").first();
  const params = new URLSearchParams((await link.getAttribute("href")).slice(1));
  const row = link.locator("xpath=ancestor::tr");
  const lab = require("../../directory/labs.json").labs.find(item => item.id === params.get("lab"));
  const related = labRelations(lab, decodeModelPayload(require("../../web/app/models.json")));
  await expect(row.locator("strong")).toHaveText(String(related.models.length));
  const count = related.models.length + related.sourceRows.length;
  await link.click();
  await expect(page).toHaveURL(/collection=models/);
  await expectFilter(page, "models", "lab", params.get("lab"));
  await expect(page.locator("#model-result-count .result-total")).toHaveText(`${count} ${count === 1 ? "model" : "models"}`);
  await page.goBack();
  await expect(page.locator("#explore")).toBeVisible();
  const labless = page.locator("#lab-relationships-content [data-open-lab]").first();
  if (await labless.count()) {
    const name = await labless.textContent();
    await labless.click();
    await expect(recordView(page, "lab")).toBeVisible();
    await expect(recordHeading(page, "lab")).toHaveText(name);
    await page.goBack();
    await expect(recordView(page, "lab")).not.toBeVisible();
    await expect(page.locator("#explore")).toBeVisible();
    await expect(labless).toBeFocused();
    await expect(labless).toBeInViewport();
  }
});

// Measure every cell in one browser call per viewport as the catalog grows.
async function expectCellsToFit(locator, width) {
  const cells = await locator.evaluateAll(items => items.map(cell => ({
    target: cell.getAttribute("href") || cell.getAttribute("aria-label") || cell.textContent.trim(),
    overflow: cell.scrollWidth - cell.clientWidth,
  })));
  expect(cells.length).toBeGreaterThan(0);
  expect(cells.filter(cell => cell.overflow > 0), `Overflowing cells at ${width}px`).toEqual([]);
}

for (const theme of ["light", "dark"]) {
  test(`Explore fits desktop and phones in ${theme} without additional payloads`, async ({ page, baseURL }) => {
    const external = [];
    const details = [];
    page.on("request", request => {
      if (!request.url().startsWith(baseURL)) external.push(request.url());
      if (request.url().includes("/app/detail/")) details.push(request.url());
    });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/?view=explore");
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.locator(".access-matrix")).toHaveCount(3);
      await page.evaluate(() => document.fonts.ready);
      const main = await page.locator("main").boundingBox();
      const explore = await page.locator("#explore").boundingBox();
      expect(explore.x).toBe(main.x);
      expect(explore.width).toBe(main.width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      await expectCellsToFit(page.locator(".access-matrix a"), width);
      if (width < 400) {
        const matrix = page.locator("#matrix-view");
        if (width === 390) await matrix.click();
        await expect(matrix).toHaveAttribute("aria-pressed", "true");
        const scroll = page.locator(".runtime-matrix-scroll");
        await expect(page.locator("#runtime-scroll-hint")).toBeVisible();
        await scroll.focus();
        // The same scroll region survives both phone widths.
        await scroll.evaluate(element => { element.scrollLeft = 0; });
        await page.keyboard.press("ArrowRight");
        await expect.poll(() => scroll.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
      }
    }
    await expect(page.locator("#deployment-heatmap")).toBeVisible();
    expect(await page.locator("#deployment-heatmap").evaluate(table => table.scrollWidth <= table.parentElement.clientWidth)).toBe(true);
    await expect(page.locator("#deployment-heatmap").locator("..")).not.toHaveAttribute("tabindex", "0");
    for (const table of ["#cooccur-provider-deployment-agent_system", "#cooccur-local-deployment-agent_system"]) {
      const scroll = page.locator(table).locator("..");
      const hint = page.locator(`${table}-hint`);
      await expect(hint).toBeVisible();
      await expect(scroll).toHaveAttribute("aria-describedby", `${table.slice(1)}-hint`);
      const gap = await scroll.evaluate(region => {
        const note = document.getElementById(region.getAttribute("aria-describedby"));
        return region.getBoundingClientRect().top - note.getBoundingClientRect().bottom;
      });
      expect(gap).toBeGreaterThanOrEqual(0);
      await scroll.focus();
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => scroll.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    }
    await page.getByText("About these counts", { exact: true }).click();
    await expect(page.locator(".explore-method")).toContainText("not market share");
    expect(external).toEqual([]);
    expect(details).toEqual([]);
  });
}

test("the runtime matrix responds to the first horizontal arrow after resizing", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?view=explore#runtime-matrix-title");
  await page.locator("#matrix-view").click();
  const url = page.url();
  const region = page.locator(".runtime-matrix-scroll");
  await region.focus();
  // Observe the key before the browser can start an animated scroll. A resize
  // or a second key can interrupt that animation before it moves the table.
  await page.evaluate(() => {
    window.addEventListener("keydown", event => {
      window.matrixKey = { left: event.target.scrollLeft, handled: event.defaultPrevented };
    });
  });
  for (const width of [320, 890, 800, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(region).toBeFocused();
    await region.evaluate(element => { element.scrollLeft = 0; });
    await page.keyboard.press("ArrowRight");
    const right = await page.evaluate(() => window.matrixKey.left);
    expect(right).toBeGreaterThan(0);
    expect(await region.evaluate(element => element.scrollLeft)).toBe(right);
    await page.keyboard.press("ArrowLeft");
    expect(await page.evaluate(() => window.matrixKey.left)).toBe(0);
    await expect(region).toBeFocused();
    expect(page.url()).toBe(url);
  }
  await page.keyboard.press("Shift+ArrowRight");
  expect(await page.evaluate(() => window.matrixKey.handled)).toBe(false);
  await region.locator("a").first().focus();
  await page.keyboard.press("ArrowRight");
  expect(await page.evaluate(() => window.matrixKey.handled)).toBe(false);
});

test("runtime headings stay under Explore and only wide matrices prompt scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/?view=explore#runtime-matrix-title");
  const header = page.locator(".runtime-matrix thead th").first();
  await expect(page.locator(".runtime-matrix tbody tr").nth(7)).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#runtime-scroll-hint")).toBeHidden();
  await page.evaluate(() => window.scrollBy({ top: 530, behavior: "instant" }));
  const topics = await page.locator(".explore-sections").boundingBox();
  expect((await header.boundingBox()).y).toBeCloseTo(topics.y + topics.height, 0);
  await page.setViewportSize({ width: 890, height: 720 });
  const region = page.locator(".runtime-matrix-scroll");
  await expect(page.locator("#runtime-scroll-hint")).toBeVisible();
  await region.evaluate(element => element.scrollTo(120, 150));
  const bounds = await region.boundingBox();
  expect((await header.boundingBox()).y).toBeCloseTo(bounds.y, 0);
  expect((await header.boundingBox()).x).toBeCloseTo(bounds.x, 0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.locator("#runtime-scroll-hint")).toBeHidden();
});

test("phone runtime list uses only recorded traits and shares the matrix filters and links", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/?view=explore#runtime-matrix-title");
  const list = page.locator(".runtime-list");
  await expect(list.locator("tbody tr").nth(2)).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#runtime-scroll-hint")).toBeHidden();
  const about = page.getByRole("button", { name: "About these results" });
  await about.click();
  await expect(page.locator("#runtime-matrix-note .explore-compact")).toContainText("Catalog review date");
  await expect(page.locator("#runtime-matrix-note")).toContainText("full endpoint parity");
  await about.click();
  const groups = { accelerators: "runtime_accelerators", model_formats: "runtime_model_formats", api_styles: "inference_api_styles" };
  for (const [field, group] of Object.entries(groups)) {
    await page.locator("#matrix-columns").selectOption(field);
    const rows = await list.locator("tbody tr").evaluateAll(items => items.map(row =>
      [row.querySelector("th").textContent, [...row.querySelectorAll("li")].map(item => item.textContent)]));
    expect(rows).toEqual([...runtimes].sort((a, b) => a.name.localeCompare(b.name)).map(runtime =>
      [runtime.name, taxonomy[group].filter(item => runtime[field].includes(item.id)).map(item => item.name)]));
  }
  const toggle = page.locator("#matrix-filters");
  await toggle.click();
  await page.locator("#matrix-accelerator").selectOption("metal");
  await page.locator("#matrix-format").selectOption("gguf");
  await toggle.click();
  await expect(toggle).toContainText("(2)");
  const url = page.url();
  const names = await list.locator("tbody a").evaluateAll(links => links.map(link => link.href));
  expect(names.length).toBeGreaterThan(0);
  await page.locator("#matrix-view").click();
  await expect(list).toBeHidden();
  expect(await page.locator(".runtime-matrix tbody a").evaluateAll(links => links.map(link => link.href))).toEqual(names);
  await page.locator("#matrix-view").click();
  await expect(list).toBeVisible();
  expect(page.url()).toBe(url);
  await page.reload();
  await expect(toggle).toContainText("(2)");
  await expect(list.locator("tbody tr")).toHaveCount(names.length);
  await expect(page.locator("#matrix-columns")).toHaveValue("api_styles");
  await toggle.click();
  await page.locator("#matrix-reset").click();
  await expect(list.locator("tbody tr")).toHaveCount(runtimes.length);
  await expect(page).not.toHaveURL(/runtimeAccelerator|runtimeFormat|matrix=/);
});

test("runtime matrix cells match reviewed traits in every feature group", async ({ page }) => {
  await page.goto("/?view=explore");
  const ordered = [...runtimes].sort((a, b) => a.name.localeCompare(b.name));
  const groups = { accelerators: "runtime_accelerators", model_formats: "runtime_model_formats", api_styles: "inference_api_styles" };
  for (const [field, group] of Object.entries(groups)) {
    await page.locator("#matrix-columns").selectOption(field);
    const columns = taxonomy[group].filter(item => runtimes.some(runtime => runtime[field].includes(item.id)));
    await expect(page.locator(".runtime-matrix tbody th a")).toHaveText(ordered.map(runtime => runtime.name));
    const cells = await page.locator(".runtime-matrix tbody tr").evaluateAll(rows => rows.map(row => [...row.querySelectorAll("td")].map(cell => cell.classList.contains("is-recorded"))));
    expect(cells).toEqual(ordered.map(runtime => columns.map(column => runtime[field].includes(column.id))));
  }
});

test("runtime filters, catalog handoff, details and Back restore the matrix", async ({ page }) => {
  await page.goto("/?view=explore");
  await page.locator("#matrix-accelerator").selectOption("metal");
  await page.locator("#matrix-format").selectOption("gguf");
  await page.locator("#matrix-columns").selectOption("api_styles");
  const matches = runtimes.filter(runtime => runtime.accelerators.includes("metal") && runtime.model_formats.includes("gguf"));
  await expect(page.locator("#runtime-matrix-count")).toHaveText(`${matches.length} of ${runtimes.length} reviewed runtimes`);
  await expect(page).toHaveURL(/runtimeAccelerator=metal/);
  await page.reload();
  await expect(page.locator("#matrix-accelerator")).toHaveValue("metal");
  await expect(page.locator("#matrix-format")).toHaveValue("gguf");
  await expect(page.locator("#matrix-columns")).toHaveValue("api_styles");
  await page.locator("#runtime-matrix-browse").click();
  await expectFilter(page, "runtimes", "accelerator", "metal");
  await expectFilter(page, "runtimes", "modelFormat", "gguf");
  await expect(page.locator("#runtime-grid .project-card")).toHaveCount(matches.length);
  await page.goBack();
  await expect(page.locator("#matrix-format")).toHaveValue("gguf");
  const first = page.locator(".runtime-matrix tbody a").first();
  const name = await first.textContent();
  await first.click();
  await expect(recordHeading(page, "runtime")).toHaveText(name);
  await page.goBack();
  await expect(page.locator("#explore")).toBeVisible();
  await expect(page.locator("#matrix-columns")).toHaveValue("api_styles");
  await page.locator("#matrix-reset").click();
  await expect(page.locator("#runtime-matrix-count")).toHaveText(`${runtimes.length} of ${runtimes.length} reviewed runtimes`);
  await expect(page).not.toHaveURL(/runtimeAccelerator|runtimeFormat|matrix=/);
});

test("runtime matrix handles empty slices and invalid URL values without inventing support", async ({ page }) => {
  await page.goto("/?view=explore&matrix=constructor&runtimeAccelerator=invalid&runtimeFormat=invalid");
  await expect(page.locator("#matrix-columns")).toHaveValue("accelerators");
  await expect(page).not.toHaveURL(/constructor|invalid/);
  const pair = taxonomy.runtime_accelerators.flatMap(accelerator => taxonomy.runtime_model_formats.map(format => [accelerator.id, format.id]))
    .find(([accelerator, format]) => runtimes.some(runtime => runtime.accelerators.includes(accelerator))
      && runtimes.some(runtime => runtime.model_formats.includes(format))
      && !runtimes.some(runtime => runtime.accelerators.includes(accelerator) && runtime.model_formats.includes(format)));
  await page.locator("#matrix-accelerator").selectOption(pair[0]);
  await page.locator("#matrix-format").selectOption(pair[1]);
  await expect(page.locator("#runtime-matrix-content")).toContainText("No reviewed runtimes match both filters");
  await expect(page.locator(".runtime-matrix")).toHaveCount(0);
  await openView(page, "directory");
  await expect(page).not.toHaveURL(/runtimeAccelerator|runtimeFormat|matrix=/);
});


test("system analysis cells match active catalog slices and preserve exploration history", async ({ page }) => {
  const { projects } = require("../../directory/projects.json");
  const active = projects.filter(project => project.status === "active");
  await page.goto("/?view=explore#deployment-title");
  await expect(page.locator("#deployment-data-note")).toContainText(`${active.length} active reviewed systems`);
  const links = await page.locator(".deployment-table a").evaluateAll(items => items.map(item => ({ href: item.getAttribute("href"), count: Number(item.querySelector("strong").textContent) })));
  expect(links.length).toBeGreaterThan(0);
  for (const { href, count } of links) {
    const params = new URLSearchParams(href.slice(1));
    const matches = active.filter(project => (!params.has("family") || project.system_family === params.get("family"))
      && (!params.has("deployment") || project.deployment.includes(params.get("deployment")))
      && (!params.has("sourceModel") || project.source_model === params.get("sourceModel"))
      && (!params.has("localOnly") || project.local_first === (params.get("localOnly") === "1")));
    expect(count).toBe(matches.length);
  }
  for (const selector of ['#deployment-heatmap a', '#local-license-table a[href*="localOnly=1"]', '#local-license-table a[href*="localOnly=0"]']) {
    const link = page.locator(selector).first();
    const count = await link.locator("strong").textContent();
    const href = await link.getAttribute("href");
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#result-count")).toContainText(`${count} `);
    await page.reload();
    await expect(page.locator("#result-count")).toContainText(`${count} `);
    const params = new URLSearchParams(href.slice(1));
    if (params.has("localOnly")) await expectFilter(page, "systems", "localOnly", params.get("localOnly"));
    await page.locator("#project-grid [data-project]").first().click();
    await expect(recordView(page, "system")).toBeVisible();
    await page.goBack();
    await expect(recordView(page, "system")).not.toBeVisible();
    await page.goBack();
    await expect(page.locator("#system-deployment")).toBeVisible();
    await expect(page).toHaveURL(/view=explore#deployment-title/);
  }
  await page.goto("/?collection=systems&localOnly=unknown");
  await expectFilter(page, "systems", "localOnly", "unknown");
  await expect(page.locator("#project-grid .project-card")).toHaveCount(0);
});
