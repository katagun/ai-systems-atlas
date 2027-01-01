const { test, expect } = require("@playwright/test");
const { allSearch, categoryEntry, collectionDot, collectionEntry, entryCount, familyEntry, openCollection, openView, pressedEntry, searchAll } = require("./helpers/landing");
const { finderHandoff } = require("./helpers/finder");
const { hold } = require("./helpers/requests");
const counts = require("./helpers/catalog-counts");
const { closeRecord, expectFilter, recordView, search, searchBox, setFilter, sortControl } = require("./helpers/results");

test("a bare URL opens the catalog with search, collection index and the role shortcut above the fold", async ({ page }) => {
  for (const [width, height] of [[1440, 900], [375, 812]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.locator("#front-door")).toBeVisible();
    await expect(page.locator("#directory-title")).toHaveText("Find AI tools. Know their terms.");
    const hint = width >= 1024 ? " by tool, model or lab" : "";
    await expect(page.locator("#door-search")).toHaveAttribute("placeholder", `Search ${counts.allDirectoryEntries.toLocaleString("en-US")} records${hint}`);
    await expect(page.locator(".collection-panel:not([hidden])")).toHaveCount(0);
    await expect(page).not.toHaveURL(/collection=/);
    const index = page.locator("#collection-index");
    await page.evaluate(() => document.fonts.ready);
    const top = await index.evaluate(element => element.getBoundingClientRect().top + window.scrollY);
    expect(top, `${width}: the collection index starts above the fold`).toBeLessThan(height);
    await expect(page.locator("#stage-elements-tab")).toBeInViewport();
    await page.locator("#stage-elements-tab").click();
    await expect(page.locator("#elements-title")).toBeFocused();
    await expect(page.locator("#elements-title")).toBeInViewport();
    await expect(page.locator("[data-tile]")).toHaveCount(9);
    await expect(page.locator(".atlas-map")).toHaveCount(0);
  }
});

test("By role reaches the same browser from the landing page and from results", async ({ page }) => {
  await page.goto("/");
  const heading = page.locator("#elements-title");
  const byRole = page.locator("[data-browse-roles]");
  await byRole.click();
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(byRole).toHaveAttribute("aria-current", "location");
  await expect(page.locator(".tabs [aria-current]")).toHaveCount(1);
  await page.locator('[data-element="coding_agent"]').click();
  await expect(page).toHaveURL(/role=coding_agent/);
  await expect(page.locator('[data-tab="directory"]')).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".tabs [aria-current]")).toHaveCount(1);
  await byRole.click();
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(page).toHaveURL("/");
  await expect(byRole).toHaveAttribute("aria-current", "location");
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator('[data-tab="directory"]')).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expectFilter(page, "systems", "role", "coding_agent");
});

test("the landing search arrow opens and focuses Everything before and after catalog load", async ({ page }) => {
  await page.goto("/");
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.locator("#door-submit").click();
    await expect(page.locator("#all-directory-panel")).toBeVisible();
    await expect(allSearch(page)).toBeFocused();
    await openView(page, "directory");
  }
});

test("the headline stays stable as search receives the record count", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const release = await hold(page, /\/home\.json/);
  await page.goto("/");
  const kicker = page.locator("#hero-kicker");
  await expect(page.locator("#directory-title")).toHaveText("Find AI tools. Know their terms.");
  await expect(page.locator("#door-search")).toHaveAccessibleName("Search the Atlas");
  await expect(page.locator("#door-search")).toHaveAccessibleDescription(/labs, and specifications/);
  await expect(kicker).toContainText("labs");
  await expect(kicker).toContainText("specifications");
  await expect(kicker).not.toContainText(/\d/);

  release();
  await expect(page.locator("#door-search")).toHaveAccessibleName(`Search ${counts.allDirectoryEntries.toLocaleString("en-US")} records`);
  await expect(page.locator("#directory-title")).toHaveText("Find AI tools. Know their terms.");
  await expect(kicker).toContainText("labs");
  await expect(kicker).not.toContainText(/\d/);
});

test("every tile counts what its collection lists, with the Models and packs splits", async ({ page }) => {
  await page.goto("/");
  const expected = {
    all: counts.allDirectoryEntries,
    systems: counts.projectsWithStatus("active"),
    models: counts.models,
    inference: counts.inferenceServices,
    runtimes: counts.localRuntimes,
    packs: counts.packs + counts.hostPackSystems,
    robots: counts.robots,
    labs: counts.labs,
    specifications: counts.specifications,
  };
  for (const [id, count] of Object.entries(expected)) {
    await expect(page.locator(`[data-tile="${id}"] .tile-count strong`), id).toHaveText(count.toLocaleString("en-US"));
  }
  await expect(page.locator('[data-tile="models"] .tile-count small')).toHaveText(`${counts.reviewedModels} reviewed · ${counts.models - counts.reviewedModels} imported`);
  await expect(page.locator('[data-tile="packs"] .tile-count small')).toHaveText(`${counts.packs} packs · ${counts.hostPackSystems} host-installed`);
});

test("switching collections after scrolling starts at the first result", async ({ page }) => {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/?collection=systems&family=agent_system&role=coding_agent&layout=list");
    await expect(page.locator("#project-grid tbody tr").first()).toBeVisible();
    await page.evaluate(() => window.scrollTo({ top: 1200, behavior: "instant" }));
    await openCollection(page, "runtimes");
    await expect(page.locator("#runtime-grid .card-open").first()).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  }
});

test("a tile opens its collection in results and Back returns to the front door", async ({ page }) => {
  await page.goto("/");
  await openCollection(page, "inference");
  await expect(page.locator("#inference-directory-panel")).toBeVisible();
  await expect(page.locator("#front-door")).toBeHidden();
  await expect(page).toHaveURL(/collection=inference/);
  await page.goBack();
  await expect(page.locator("#front-door")).toBeVisible();
  await expect(page).not.toHaveURL(/collection=/);
  await page.goForward();
  await expect(page.locator("#inference-directory-panel")).toBeVisible();
  await expect(page.locator("#front-door")).toBeHidden();
  await expect(pressedEntry(page)).toHaveAccessibleName(/^Inference services \d/);
});

test("the Everything tile is the A–Z list, and the Models, Labs, and Specifications tiles open their collections", async ({ page }) => {
  await page.goto("/");
  await openCollection(page, "all");
  await expect(page.locator("#all-directory-panel")).toBeVisible();
  await expect(page).toHaveURL(/collection=all/);
  for (const id of ["models", "labs", "specifications"]) {
    await page.goto("/");
    await openCollection(page, id);
    await expect(page.locator(`#${id}-directory-panel`)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`collection=${id}`));
  }
});

// Everything lists labs and specifications as well as the six kinds the box used
// to name (#404), so its hint names all eight, as the markup's own hint does.
test("the Everything search box names every kind it searches", async ({ page }) => {
  const hint = "Search systems, models, services, runtimes, packs, robots, labs, and specifications";
  await page.goto("/");
  await openCollection(page, "all");
  await expect(page.locator("#all-directory-panel")).toBeVisible();
  await expect(searchBox(page)).toHaveAttribute("placeholder", hint);
  await page.goto("/?collection=all");
  await expect(searchBox(page)).toHaveAttribute("placeholder", hint);
});

test("a category link opens the scope narrowed to it", async ({ page }) => {
  await page.goto("/");
  await page.locator("#door-categories").click();
  await familyEntry(page, "memory_system").click();
  await expectFilter(page, "systems", "family", "memory_system");
  await expect(page).toHaveURL(/family=memory_system/);
  await page.goto("/");
  await page.locator("#door-categories").click();
  await categoryEntry(page, "inference", "direct_model_api").click();
  await expectFilter(page, "inference", "type", "direct_model_api");
  await expect(page).toHaveURL(/type=direct_model_api/);
  await page.goto("/");
  await page.locator("#door-categories").click();
  await categoryEntry(page, "labs", "ai_company").click();
  await expect(page.locator("#labs-directory-panel")).toBeVisible();
  await expectFilter(page, "labs", "type", "ai_company");
});

test("expanded collection headings, category rows and counts align on laptops", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.locator("#door-categories").click();
  await expect(page.locator(".tile-categories").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator(".tile-toggle:visible")).toHaveCount(0);
  const columns = await page.locator("#collection-tiles .tile").evaluateAll(tiles => tiles.slice(0, 4).map(tile => {
    const rows = [...tile.querySelectorAll(".tile-category strong")].map(item => item.getBoundingClientRect());
    return {
      heading: tile.querySelector(".tile-name").getBoundingClientRect().y,
      first: rows[0].y,
      tops: rows.map(row => row.y),
      ends: rows.map(row => row.right),
    };
  }));
  expect(new Set(columns.map(column => column.heading)).size).toBe(1);
  expect(new Set(columns.map(column => column.first)).size).toBe(1);
  for (const column of columns) {
    expect(new Set(column.tops).size).toBe(column.tops.length);
    expect(new Set(column.ends).size).toBe(1);
  }
});

test("phone Categories opens Systems first and keeps each disclosure separate from the collection link", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  const toggle = page.locator("#door-categories");
  const systems = page.getByRole("button", { name: "Systems categories", exact: true });
  const services = page.getByRole("button", { name: "Inference services categories", exact: true });
  const open = page.locator(".tile-categories:visible");
  await toggle.press("Enter");
  await expect(systems).toHaveAttribute("aria-expanded", "true");
  await expect(services).toHaveAttribute("aria-expanded", "false");
  await expect(open).toHaveCount(1);
  await expect(open).toHaveId(await systems.getAttribute("aria-controls"));
  await expect(page.locator(".tile-marks:visible")).toHaveCount(0);
  await services.press("Space");
  await expect(services).toBeFocused();
  await expect(open).toHaveCount(2);
  await systems.press("Enter");
  await expect(open).toHaveId(await services.getAttribute("aria-controls"));
  await toggle.click();
  await expect(open).toHaveCount(0);
  await expect(page.locator(".tile-toggle:visible")).toHaveCount(0);
  await toggle.click();
  await expect(page).toHaveURL(/\/$/);
  await categoryEntry(page, "inference", "direct_model_api").click();
  await expectFilter(page, "inference", "type", "direct_model_api");
  await page.goBack();
  await expect(services).toHaveAttribute("aria-expanded", "true");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(familyEntry(page, "agent_system")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 667 });
  await expect(open).toHaveCount(1);
  await expect(systems).toHaveAttribute("aria-expanded", "false");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await openCollection(page, "inference");
  await expectFilter(page, "inference", "type", "");
});

test("typing on the front door searches everything and lands in results", async ({ page }) => {
  await page.goto("/");
  await searchAll(page, "Ollama");
  await expect(page.locator("#all-directory-panel")).toBeVisible();
  await expect(allSearch(page)).toHaveValue("Ollama");
  await expect(allSearch(page)).toBeFocused();
  await expect(page).toHaveURL(/q=Ollama/);
  await expect(page.locator("#all-directory-grid .project-card").first()).toContainText("Ollama");
});

// Before boot only the door's search is on screen, and a boot that is slow to
// land must not lose what was typed into it.
test("text typed on the front door before the page finishes loading still searches", async ({ page }) => {
  const release = await hold(page, /\/home\.json/);
  await page.goto("/");
  await page.locator("#door-search").fill("Ollama");
  release();
  await expect(page.locator("#all-directory-panel")).toBeVisible();
  await expect(allSearch(page)).toHaveValue("Ollama");
  await expect(page).toHaveURL(/q=Ollama/);
});

// The front door clears the query a collection left behind, so the text
// typed on the door is the search.
test("text typed on the front door replaces a query left in another collection", async ({ page }) => {
  await page.goto("/?collection=inference&q=vllm");
  await expect(searchBox(page, "inference")).toHaveValue("vllm");
  await openView(page, "directory");
  await searchAll(page, "Ollama");
  await expect(page.locator("#all-directory-panel")).toBeVisible();
  await expect(allSearch(page)).toHaveValue("Ollama");
  await expect(page).toHaveURL(/q=Ollama/);
});

// Every lab's name also names its models, so the query is a word only a lab's
// own record holds (AI Singapore's note names the Infocomm Media Development
// Authority). This used to be a dead end in Everything -- the All grid summed six
// collections and omitted Labs, so the reader got an empty result and a pointer into
// the Labs scope. Everything holds every collection now, so the lab is listed where
// the search landed, and the pointer into Labs is what a narrower scope is for.
/* global activateView, searchIndexes */
test("a query only a lab answers lists the lab in Everything, and opens Labs on request", async ({ page }) => {
  await page.goto("/");
  await searchAll(page, "Infocomm");
  await page.waitForFunction(() =>
    ["systems", "inference", "runtimes", "models", "packs", "robots", "labs", "specifications"]
      .every(key => searchIndexes[key] !== undefined));
  await expect(page.locator("#all-directory-grid .empty-search")).toHaveCount(0);
  const labCard = page.locator("#all-directory-grid .lab-card");
  await expect(labCard).toHaveCount(1);
  await expect(labCard).toContainText("AI Singapore");
  await labCard.getByRole("button", { name: /^View details for / }).click();
  await expect(recordView(page, "lab")).toContainText("AI Singapore");
  await closeRecord(page, "lab");

  // The narrower scope still answers, and carries the query with it.
  await openCollection(page, "labs");
  await expect(page.locator("#labs-directory-panel")).toBeVisible();
  await expect(searchBox(page, "labs")).toHaveValue("Infocomm");
  await expect(page.locator("#lab-grid .project-card")).toHaveCount(1);
  await expect(page.locator("#lab-grid .project-card")).toContainText("AI Singapore");
});

// The door shows no cards, so it has no badges for the key to explain.
// The door is a clean start: the query left in the collection last shown is
// cleared on arrival, so a tile never opens with a search the door never showed.
test("a tile opened from the front door carries no query from the collection last shown", async ({ page }) => {
  await page.goto("/?collection=inference");
  await search(page, "vllm");
  await expect(page).toHaveURL(/q=vllm/);
  await openView(page, "directory");
  await expect(page.locator("#front-door")).toBeVisible();
  await openCollection(page, "runtimes");
  await expect(page.locator("#runtimes-directory-panel")).toBeVisible();
  await expect(searchBox(page, "runtimes")).toHaveValue("");
  await expect(page).not.toHaveURL(/[?&]q=/);
});

// A category link's count is what its collection lists narrowed to that one
// category, so the link clears any other facet a previous visit left set.
test("a category link opens its collection narrowed to that category alone", async ({ page }) => {
  await page.goto("/?collection=inference&delivery=reserved_capacity");
  await expectFilter(page, "inference", "delivery", "reserved_capacity");
  await openView(page, "directory");
  await page.locator("#door-categories").click();
  const link = categoryEntry(page, "inference", "direct_model_api");
  const count = Number(await link.locator("strong").textContent());
  await link.click();
  await expectFilter(page, "inference", "type", "direct_model_api");
  await expectFilter(page, "inference", "delivery", "");
  await expect(page).toHaveURL(address => {
    const keys = [...address.searchParams.keys()].sort();
    return keys.join(",") === "collection,type" && address.searchParams.get("type") === "direct_model_api";
  });
  await expect(page.locator("#inference-result-count")).toContainText(new RegExp(`^${count} services?\\b`));
});

// Each search index the door's search fetches on focus repaints the grids as
// it lands; the index must not be rebuilt under a reader's focus then.
test("a focused tile keeps its focus while the name index lands", async ({ page }) => {
  // Hold the indexes until a tile has focus, so they land under it.
  const release = await hold(page, "**/quick-search.json*");
  await page.goto("/");
  await expect(page.locator("#door-jobs button")).toHaveCount(5);
  await page.locator("#door-search").focus();
  const tile = collectionEntry(page, "all");
  await tile.focus();
  await expect(tile).toBeFocused();
  const landed = page.waitForResponse("**/quick-search.json*");
  release();
  await landed;
  await expect(tile).toBeFocused();
});

test("the badge key stays hidden on the front door and returns in results", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#front-door")).toBeVisible();
  await expect(page.locator("#badge-legend")).toBeHidden();
  await expect(page.locator("#badge-legend-chip")).toBeHidden();
  await openCollection(page, "inference");
  await expect(page.locator("#badge-legend")).toBeVisible();
});

test("a Finder job opens the Finder at its priority question", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#door-jobs button")).toHaveCount(5);
  await page.locator('#door-jobs [data-door-direction="agent_system"]').click();
  await expect(page.locator("#finder")).toHaveClass(/is-active/);
  // The Finder is one screen, so the job is chosen and its shortlist is what
  // the pill leaves open — there is no standing question left to answer.
  await expect(page.locator(".finder-result-heading h2")).toHaveText("Delegate general knowledge work");
  await expect(page.locator("#finder-status")).toContainText("match, ranked for");
});

test("tiles carry the three most recently reviewed marks and no example ranking", async ({ page }) => {
  // home-marks.json lands after first paint and fills each mark that has an icon; a
  // record with no mark keeps its monogram. Which of the newest records carry a
  // vendored mark changes with every promotion, and on 2026-10-13 none of the
  // twenty-four did, so the expectation is read from the files the page loads
  // instead of assumed. Models may also borrow a joined lab's mark, so the
  // vendored count is a floor, and every mark renders one way or the other.
  const logos = require("../../web/logos.json");
  const recent = ["systems", "inference", "runtimes", "specifications", "models", "packs", "labs", "robots"]
    .flatMap(name => require(`../../web/app/${name}.json`).recent || []);
  // Each payload lists its recent records by id, not as objects.
  const vendored = recent.filter(id => logos.records[id] && logos.icons[logos.records[id]]).length;
  const logosLanded = page.waitForResponse(response => response.url().includes("home-marks.json"));
  await page.goto("/");
  await expect(page.locator('[data-tile="inference"] .tile-marks .card-mark')).toHaveCount(3);
  await logosLanded;
  const marks = page.locator("#collection-index .tile-marks .card-mark");
  await expect(marks).toHaveCount(recent.length);
  await expect.poll(async () => page.locator("#collection-index .tile-marks .card-mark svg").count()).toBeGreaterThanOrEqual(vendored);
  const icons = await page.locator("#collection-index .tile-marks .card-mark svg").count();
  await expect(page.locator("#collection-index .tile-marks .card-monogram")).toHaveCount(recent.length - icons);
  await page.locator("#door-categories").click();
  const previews = await page.locator(".tile-marks").evaluateAll(strips => strips.map(strip => {
    const marks = [...strip.children];
    return {
      distinct: [...new Set(marks.map(mark => mark.innerHTML))],
      visible: marks.filter(mark => mark.getClientRects().length).map(mark => mark.innerHTML),
    };
  }));
  for (const preview of previews) expect(preview.visible).toEqual(preview.distinct);
});

test("the Directory tab and the brand mark return to the front door", async ({ page }) => {
  await page.goto("/?collection=systems");
  await expect(page.locator("#systems-directory-panel")).toBeVisible();
  await openView(page, "directory");
  await expect(page.locator("#front-door")).toBeVisible();
  await expect(page).not.toHaveURL(/collection=/);
  await page.goto("/?collection=runtimes");
  await page.locator(".brand-link").click();
  await expect(page.locator("#front-door")).toBeVisible();
});

test("results carry a sticky strip with exactly one pressed entry, families inside Systems", async ({ page }) => {
  await page.goto("/?collection=inference");
  const strip = page.locator("#scope-strip");
  await expect(strip).toBeVisible();
  await expect(strip.locator(".scope-row .scope-entry")).toHaveCount(9);
  await expect(pressedEntry(page)).toHaveCount(1);
  await expect(pressedEntry(page)).toHaveAccessibleName(/^Inference services \d/);
  await expect(strip.locator(".family-row")).toHaveCount(0);
  await expect(strip).toHaveCSS("position", "sticky");
  await openCollection(page, "systems");
  await expect(pressedEntry(page)).toHaveAccessibleName(/^Systems \d/);
  await expect(strip.locator(".family-row .family-entry")).toHaveCount(4);
  await expect(strip.locator('.family-row [aria-pressed="true"]')).toHaveAccessibleName(/^All families \d/);
  await familyEntry(page, "memory_system").click();
  await expect(strip.locator('.family-row [aria-pressed="true"]')).toHaveAccessibleName(/^Memory \d/);
  await expect(pressedEntry(page)).toHaveAccessibleName(/^Systems \d/);
  await expectFilter(page, "systems", "family", "memory_system");
});

test("up to tablet width a labelled switcher opens the full collection list and stays under the header", async ({ page }) => {
  for (const width of [320, 360, 390, 768, 960]) {
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/?collection=runtimes");
    const strip = page.locator("#scope-strip");
    const row = strip.locator(".scope-row");
    const picker = strip.locator(".scope-caption");
    await expect(picker).toHaveText("Local runtimes");
    await expect(picker).toHaveAccessibleName(/^Local runtimes \d+, switch collection$/);
    await expect(row).toBeHidden();
    await picker.click();
    await expect(pressedEntry(page)).toBeFocused();
    await expect(row.locator(".scope-name:visible")).toHaveCount(9);
    await expect(row.locator(".scope-count:visible")).toHaveCount(9);
    expect(await row.evaluate(el => el.scrollWidth - el.clientWidth), `${width}: no sideways scrolling`).toBe(0);
    await page.keyboard.press("Escape");
    await expect(picker).toBeFocused();
    await expect(row).toBeHidden();
    await expect(strip).toHaveCSS("position", "sticky");
    await expect(page.locator(".site-header")).toHaveCSS("position", "sticky");
    const headerHeight = await page.locator(".site-header").evaluate(element => element.getBoundingClientRect().height);
    await expect(strip).toHaveCSS("top", `${headerHeight}px`);
    await page.evaluate(() => window.scrollTo({ top: 500, behavior: "instant" }));
    expect((await strip.boundingBox()).y).toBe(headerHeight);
  }
});

test("above phone widths the strip sticks under the header", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?collection=systems");
  const headerHeight = await page.locator(".site-header").evaluate(element => element.getBoundingClientRect().height);
  await expect(page.locator("#scope-strip")).toHaveCSS("top", `${headerHeight}px`);
  await page.mouse.wheel(0, 2000);
  // Wait for smooth scrolling to stop before measuring (html { scroll-behavior: smooth }).
  await page.evaluate(() => new Promise(resolve => {
    let last = window.scrollY, still = 0;
    const frame = () => requestAnimationFrame(() => { still = window.scrollY === last ? still + 1 : 0; last = window.scrollY; if (still >= 5) resolve(); else frame(); });
    frame();
  }));
  const [stripTop, headerBottom] = await page.evaluate(() => [
    document.querySelector("#scope-strip").getBoundingClientRect().top,
    document.querySelector(".site-header").getBoundingClientRect().bottom,
  ]);
  expect(Math.abs(stripTop - headerBottom)).toBeLessThan(2);
});

test("a state dot marks a comparison in progress and Finder roles applied", async ({ page }) => {
  await page.goto("/?collection=systems&compare=system:aider,kilo-code");
  await expect(collectionDot(page, "systems")).toHaveClass(/is-compare/);
  // A compare link opens the comparison itself; close it to reach the tray.
  await page.locator("#comparison-dialog .dialog-close").click();
  await page.locator("#comparison-clear").click();
  await expect(page.locator("#scope-strip .state-dot")).toHaveCount(0);
  await page.goto("/?view=finder");
  await finderHandoff(page, "coding");
  await expect(collectionDot(page, "systems")).toHaveClass(/is-finder/);
  await page.locator("#finder-roles-chip").click();
  await expect(page.locator("#scope-strip .state-dot")).toHaveCount(0);
});

test("the Systems entry clears a family, and the Models entry opens its collection", async ({ page }) => {
  await page.goto("/?collection=systems&family=memory_system");
  await openCollection(page, "systems");
  await expectFilter(page, "systems", "family", "");
  await expect(page).not.toHaveURL(/family=/);
  await openCollection(page, "models");
  await expect(page.locator("#models-directory-panel")).toBeVisible();
  await expect(page).toHaveURL(/collection=models/);
});

// A grid repaints under the strip as a search runs; a reader's focus on a
// strip entry must survive it.
test("a focused strip entry keeps its focus while the grid repaints", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?collection=inference");
  const entry = collectionEntry(page, "runtimes");
  await entry.focus();
  await searchBox(page, "inference").evaluate(input => {
    input.value = "vllm";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(page).toHaveURL(/q=vllm/);
  await expect(entry).toBeFocused();
});

// The heading is the Directory view's focus target, so it must exist in
// results too: a switch into results from another view lands focus on it.
test("a switch into Directory results focuses its heading", async ({ page }) => {
  await page.goto("/?collection=systems");
  await page.locator("#systems-directory-panel [data-scope-note=systems] [data-open-tab=taxonomy]").click();
  await expect(page.locator("#taxonomy")).toHaveClass(/is-active/);
  await expect(page.locator("#taxonomy-title")).toBeFocused();
  // The Catalog tab returns to the front door by design; the switch that
  // lands in results is the app's own, as the Finder and record links use.
  await page.evaluate(() => activateView("directory"));
  await expect(page.locator("#systems-directory-panel")).toBeVisible();
  await expect(page.locator("#front-door")).toBeHidden();
  await expect(page.locator("#directory-title")).toBeFocused();
});

// Waits until scrollY holds still for five animation frames, since html
// scrolls smoothly, then runs `measure` in the same frame.
const settled = (page, measure) => page.evaluate(async source => {
  await new Promise(resolve => {
    let last = window.scrollY, still = 0;
    const frame = () => requestAnimationFrame(() => { still = window.scrollY === last ? still + 1 : 0; last = window.scrollY; if (still >= 5) resolve(); else frame(); });
    frame();
  });
  return new Function(`return (${source})()`)();
}, measure.toString());

test("the family row stays compact and desktop collections form a single labelled column", async ({ page }) => {
  for (const [width, height] of [[768, 1024], [1024, 768], [1280, 800], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/?collection=systems");
    const strip = page.locator("#scope-strip");
    await expect(strip.locator(".family-row")).toHaveCount(1);
    if (width <= 1000 || height <= 800) await strip.locator(".scope-caption").click();
    const left = await strip.locator(".scope-row .scope-entry").evaluateAll(entries => entries.map(entry => entry.getBoundingClientRect().left));
    expect(new Set(left).size, `${width}: one column`).toBe(1);
    await expect(strip.locator(".scope-name:visible")).toHaveCount(9);
    const height_ = await strip.evaluate(element => element.getBoundingClientRect().height);
    expect(height_, `${width}: the strip stays short`).toBeLessThanOrEqual(96);
  }
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.locator("#scope-strip .scope-caption").click();
  const services = collectionEntry(page, "inference");
  await expect(services.locator(".scope-name")).toHaveText("Inference services");
  await expect(services).toHaveAccessibleName(/^Inference services \d/);
});

// Focus moving back up a results grid must stop below the sticky header and
// strip, never under them (html's scroll-padding-top, measured by app.js).
// A control wholly off screen is scrolled to the middle anyway, so before
// each step the focused control sits 300 px below the strip: a card row up,
// the previous control is then on screen but under the strip, and only the
// scroll padding makes the browser scroll it clear.
test("focus walking back up the results stays clear of the strip", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?collection=systems");
  const controls = page.locator("#project-grid button:visible");
  await expect(controls.first()).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  await controls.last().focus();
  for (let step = 0; step < 8; step += 1) {
    await page.evaluate(() => {
      const stripBottom = document.querySelector("#scope-strip").getBoundingClientRect().bottom;
      window.scrollBy({ top: document.activeElement.getBoundingClientRect().top - stripBottom - 300, behavior: "instant" });
    });
    await page.keyboard.press("Shift+Tab");
    const [top, stripBottom, inGrid] = await settled(page, () => [
      document.activeElement.getBoundingClientRect().top,
      document.querySelector("#scope-strip").getBoundingClientRect().bottom,
      Boolean(document.activeElement.closest("#project-grid")),
    ]);
    expect(inGrid, `step ${step}: focus is still in the grid`).toBe(true);
    expect(top, `step ${step}: the focused control sits below the strip`).toBeGreaterThanOrEqual(stripBottom - 1);
  }
});

test("a record URL with no collection opens over its own collection's results", async ({ page }) => {
  await page.goto("/?record=runtime:ollama");
  await expect(recordView(page, "runtime")).toBeVisible();
  await closeRecord(page, "runtime");
  await expect(page.locator("#runtimes-directory-panel")).toBeVisible();
  await expect(page).toHaveURL(/collection=runtimes/);
  await expect(page).not.toHaveURL(/record=/);

  // A record opened over the All results keeps All (ruling R17).
  await page.goto("/?collection=all&record=pack:agent-toolkit");
  await page.reload();
  await expect(recordView(page, "pack")).toBeVisible();
  await expect(page.locator("#all-directory-panel")).toBeVisible();
  await closeRecord(page, "pack");
  await expect(page.locator("#all-directory-panel")).toBeVisible();
  await expect(page).toHaveURL(/collection=all/);
  await expect(page).not.toHaveURL(/record=/);
});

test("a comparison decides the scope before the collection's filters are applied", async ({ page }) => {
  await page.goto("/?collection=systems&family=memory_system&compare=inference:openai-api,anthropic-api");
  await expect(page.locator("#inference-directory-panel")).toBeVisible();
  await expectFilter(page, "systems", "family", "");
  await expect(page).not.toHaveURL(/family=/);
  await expect(page.locator("#comparison-tray")).toBeVisible();
});

test("Back after closing a record restores the filters the URL carries", async ({ page }) => {
  await page.goto("/?collection=systems");
  await setFilter(page, "systems", "license", "MIT");
  await expect(page).toHaveURL(/license=MIT/);
  const before = await page.locator("#result-count").textContent();
  await page.locator("#project-grid [data-project]").first().click();
  await expect(recordView(page, "system")).toBeVisible();
  await closeRecord(page, "system");
  await setFilter(page, "systems", "license", "Apache-2.0");
  await expect(page).toHaveURL(/license=Apache-2\.0/);
  await page.goBack();
  await expect(page).toHaveURL(/license=MIT/);
  await expectFilter(page, "systems", "license", "MIT");
  await expect(page.locator("#result-count")).toHaveText(before);
  await expect(recordView(page, "system")).toBeHidden();
});

// Typing replaces the entry a closed record left, so Back lands on the entry
// before the record, whose query the box and the results must show.
test("Back after closing a record restores the query the URL carries", async ({ page }) => {
  await page.goto("/?collection=systems");
  const index = page.waitForResponse(response => new URL(response.url()).pathname === "/app/search/systems.json");
  await search(page, "ollama");
  await index;
  await page.waitForFunction(() => searchIndexes.systems !== undefined);
  const before = await page.locator("#result-count").textContent();
  await page.locator("#project-grid [data-project]").first().click();
  await expect(recordView(page, "system")).toBeVisible();
  await closeRecord(page, "system");
  await search(page, "vllm");
  await expect(page).toHaveURL(/q=vllm/);
  await page.goBack();
  await expect(page).toHaveURL(/q=ollama/);
  await expect(searchBox(page, "systems")).toHaveValue("ollama");
  await expect(page.locator("#result-count")).toHaveText(before);
  await expect(recordView(page, "system")).toBeHidden();
});

test("Back and forward move between the front door, results, and a record", async ({ page }) => {
  await page.goto("/");
  await openCollection(page, "packs");
  await page.locator('#pack-grid [data-pack="agent-toolkit"]').click();
  await expect(recordView(page, "pack")).toBeVisible();
  await page.goBack();
  await expect(recordView(page, "pack")).toBeHidden();
  await expect(page.locator("#packs-directory-panel")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#front-door")).toBeVisible();
  await page.goForward();
  await expect(page.locator("#packs-directory-panel")).toBeVisible();
  await expect(pressedEntry(page)).toHaveAccessibleName(/^Agent packs \d/);
  await page.goForward();
  await expect(recordView(page, "pack")).toBeVisible();
  await expect(page.locator("#packs-directory-panel")).toBeVisible();
});

// A shared comparison link opens its table; Back to a comparison is not a
// request for the table, only for the selection the URL carries.
test("Back to a comparison restores the selection without opening its table", async ({ page }) => {
  await page.goto("/?collection=systems&family=agent_system&role=coding_agent");
  await page.locator('#project-grid [data-compare-id="kilo-code"]').click();
  await page.locator('#project-grid [data-compare-id="aider"]').click();
  await expect(page).toHaveURL(/compare=system%3Akilo-code%2Caider/);
  await page.locator('#project-grid [data-project="aider"]').click();
  await expect(recordView(page, "system")).toBeVisible();
  await page.goBack();
  await expect(recordView(page, "system")).toBeHidden();
  await expect(page.locator("#comparison-tray-title")).toHaveText("2 items selected");
  await expect(page.locator("#comparison-dialog")).toBeHidden();
});

test("a restored query with no sort lands on Best match", async ({ page }) => {
  await page.goto("/?collection=inference&q=router");
  await expect(sortControl(page, "inference")).toHaveValue("match");
});

// Following the skip link changes only the fragment, which fires popstate;
// nothing the URL's search carries changed, so nothing is restored.
test("the skip link restores nothing, so a sort chosen before typing still comes back", async ({ page }) => {
  await page.goto("/?collection=inference");
  await sortControl(page, "inference").selectOption("name");
  const index = page.waitForResponse(response => new URL(response.url()).pathname === "/app/search/inference.json");
  await search(page, "router");
  await index;
  await page.waitForFunction(() => searchIndexes.inference !== undefined);
  await expect(sortControl(page, "inference")).toHaveValue("match");
  const before = await page.locator("#inference-result-count").textContent();
  const urlSearch = new URL(page.url()).search;
  await page.locator(".skip-link").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);
  expect(new URL(page.url()).search).toBe(urlSearch);
  await expect(sortControl(page, "inference")).toHaveValue("match");
  await expect(page.locator("#inference-result-count")).toHaveText(before);
  await search(page, "");
  await expect(sortControl(page, "inference")).toHaveValue("name");
});

// A sort chosen before typing is what clearing the query gives back. Beside
// a query still listed by Best match the URL carries it as browseSort, so a
// reload keeps it (Phase 3 spec, section 8).
test("a sort chosen before typing survives a reload and returns when the query is cleared", async ({ page }) => {
  await page.goto("/?collection=inference");
  await sortControl(page, "inference").selectOption("name");
  await search(page, "router");
  await expect(sortControl(page, "inference")).toHaveValue("match");
  await page.reload();
  await search(page, "");
  await expect(sortControl(page, "inference")).toHaveValue("name");
  await expect(page).toHaveURL(/sort=name/);
});

// Presses Tab until `target` holds focus, as a keyboard reader reaches it.
async function tabTo(page, target) {
  for (let step = 0; step < 80; step += 1) {
    if (await target.evaluate(element => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab never reached the target");
}

// Opening a tile hides the front door that held the focused control, so
// focus moves to the pressed strip entry rather than falling to the page.
test("a tile or a category link opened by keyboard hands focus to the pressed strip entry", async ({ page }) => {
  for (const [open, panel, name] of [
    [page => collectionEntry(page, "inference"), "#inference-directory-panel", /^Inference services \d/],
    [page => collectionEntry(page, "systems"), "#systems-directory-panel", /^Systems \d/],
    [page => categoryEntry(page, "inference", "direct_model_api"), "#inference-directory-panel", /^Inference services \d/],
    [page => familyEntry(page, "memory_system"), "#systems-directory-panel", /^Systems \d/],
  ]) {
    await page.goto("/");
    await expect(page.locator("#door-jobs button")).toHaveCount(5);
    await page.locator("#door-search").focus();
    await tabTo(page, page.locator("#door-categories"));
    await page.keyboard.press("Enter");
    await tabTo(page, open(page));
    await page.keyboard.press("Enter");
    await expect(page.locator(panel)).toBeVisible();
    await expect(pressedEntry(page)).toHaveAccessibleName(name);
    await expect(pressedEntry(page)).toBeFocused();
  }
});

// The front door's URL is bare (spec, "URL and history"): a comparison in
// progress stays in memory there, so Back from a collection opened from the
// door lands on the door, and the Systems tile its dot marks reopens it.
test("a comparison in progress stays off the front door's URL and the Systems tile reopens it", async ({ page }) => {
  const start = async () => {
    await page.goto("/?collection=systems&family=agent_system&role=coding_agent");
    await page.locator('#project-grid [data-compare-id="kilo-code"]').click();
    await page.locator('#project-grid [data-compare-id="aider"]').click();
    await expect(page).toHaveURL(/compare=system%3Akilo-code%2Caider/);
    await openView(page, "directory");
    await expect(page.locator("#front-door")).toBeVisible();
  };
  await start();
  await expect(page).not.toHaveURL(/compare=/);
  await expect(collectionDot(page, "systems")).toHaveClass(/is-compare/);
  await openCollection(page, "inference");
  await expect(page.locator("#inference-directory-panel")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#front-door")).toBeVisible();
  await expect(page).not.toHaveURL(/[?&](collection|compare)=/);

  await start();
  await openCollection(page, "systems");
  await expect(page.locator("#systems-directory-panel")).toBeVisible();
  await expect(page.locator("#comparison-tray-title")).toHaveText("2 items selected");
  await expect(page.locator("#comparison-tray-items")).toContainText("Kilo Code");
  await expect(page.locator("#comparison-tray-items")).toContainText("Aider");
  await expectFilter(page, "systems", "family", "agent_system");
  await expect(page).toHaveURL(/compare=system%3Akilo-code%2Caider/);
});

test("the Systems tile reopens a Finder role set its dot marks", async ({ page }) => {
  await page.goto("/?view=finder");
  await finderHandoff(page, "coding");
  await expect(page.locator("#finder-roles-chip")).toBeVisible();
  const before = await page.locator("#result-count").textContent();
  await openView(page, "directory");
  await expect(page.locator("#front-door")).toBeVisible();
  await expect(collectionDot(page, "systems")).toHaveClass(/is-finder/);
  await openCollection(page, "systems");
  await expect(page.locator("#finder-roles-chip")).toBeVisible();
  await expect(page.locator("#result-count")).toHaveText(before);
  await expect(collectionDot(page, "systems")).toHaveClass(/is-finder/);
});

// A tile promises its collection's default view, so facets a previous visit
// left set are cleared on the way in, as a category link's are.
test("a tile opens what its count promises, whatever the last visit left set", async ({ page }) => {
  await page.goto("/");
  const count = await entryCount(page, "inference");
  await openCollection(page, "inference");
  await setFilter(page, "inference", "delivery", "reserved_capacity");
  await expect(page).toHaveURL(/delivery=reserved_capacity/);
  await page.goBack();
  await expect(page.locator("#front-door")).toBeVisible();
  await openCollection(page, "inference");
  await expectFilter(page, "inference", "delivery", "");
  await expect(page).toHaveURL(address => [...address.searchParams.keys()].join(",") === "collection"
    && address.searchParams.get("collection") === "inference");
  await expect(page.locator("#inference-result-count")).toContainText(new RegExp(`^${count} services?\\b`));
});

test("on a phone the family picker fits beside the collection picker and opens within the viewport", async ({ page }) => {
  for (const [width, height] of [[320, 640], [375, 812]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/?collection=systems");
    const strip = page.locator("#scope-strip");
    const row = strip.locator(".family-row");
    await expect(row.locator(".family-entry")).toHaveCount(4);
    await expect(row).toBeHidden();
    await strip.locator(".family-caption").click();
    await expect(row).toBeInViewport({ ratio: 1 });
    expect(await strip.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    expect((await strip.boundingBox()).height, `${width}: pickers fit a single row`).toBeLessThanOrEqual(60);
    await expect(row.locator(".family-entry").first()).toHaveAccessibleName(/^All families \d/);
    await expect(familyEntry(page, "memory_system")).toHaveAccessibleName(/^Memory \d/);
    await expect(familyEntry(page, "agent_system")).toHaveAccessibleName(/^Agents \d/);
    await expect(familyEntry(page, "assistant_system")).toHaveAccessibleName(/^Assistants \d/);
  }
});

test("Models, Systems, Labs, and Robots open as cards, newest first where a date sort exists", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(page.locator("#stage-elements-tab")).toHaveAttribute("aria-controls", "stage-elements");
  await expect(page.locator("#elements")).toBeVisible();

  await page.getByRole("button", { name: /^Latest reviewed models/ }).click();
  await expect(page.locator("#models-directory-panel")).toBeVisible();
  await expect(page.locator("#front-door")).toBeHidden();
  await expect(page.locator("#model-grid .project-card").first()).toBeVisible();
  await expect(page.locator("#model-grid.is-list")).toHaveCount(0);
  await expect(page).toHaveURL(/collection=models/);
  await expect(page).toHaveURL(/reviewed=1/);
  await expect(page).toHaveURL(/sort=release/);
  await expect(page).not.toHaveURL(/layout=list/);
  await page.locator('[data-set-layout="list"]').click();
  await expect(page).toHaveURL(/layout=list/);
  const reviews = await page.locator("#model-grid tbody tr td:nth-child(5)").allTextContents();
  expect(reviews.length).toBeGreaterThan(0);
  expect(reviews.every(review => review.trim() === "Atlas reviewed")).toBe(true);
  const released = await page.locator("#model-grid tbody tr td:nth-child(4)").allTextContents();
  let previous = null;
  for (const value of released) {
    const date = value.trim();
    if (!date) {
      previous = "";
      continue;
    }
    expect(previous, "an undated release sorts last").not.toBe("");
    if (previous) expect(date <= previous).toBe(true);
    previous = date;
  }
  await page.locator("#model-grid tbody .link-button").first().click();
  await expect(page.locator("#record-dialog")).toBeVisible();
  await page.locator("#record-dialog").getByRole("button", { name: "Close" }).click();
  await expect(page.locator("#record-dialog")).toBeHidden();

  await page.goto("/");
  await page.getByRole("button", { name: /^Recently reviewed systems/ }).click();
  await expect(page.locator("#systems-directory-panel")).toBeVisible();
  await expect(page.locator("#project-grid .project-card").first()).toBeVisible();
  await expect(page.locator("#project-grid.is-list")).toHaveCount(0);
  await expect(page).toHaveURL(/collection=systems/);
  await expect(page).toHaveURL(/sort=reviewed/);
  await expect(page).not.toHaveURL(/layout=list/);
  await page.locator('[data-set-layout="list"]').click();
  const reviewed = await page.locator("#project-grid tbody tr td:nth-child(6)").allTextContents();
  expect(reviewed.length).toBeGreaterThan(0);
  previous = null;
  for (const value of reviewed) {
    const date = value.trim();
    if (!date || date === "Not recorded") {
      previous = "";
      continue;
    }
    expect(previous, "a dated system sorts ahead of an undated one").not.toBe("");
    if (previous) expect(date <= previous).toBe(true);
    previous = date;
  }
  await page.locator("#project-grid tbody .link-button").first().click();
  await expect(page.locator("#record-dialog")).toBeVisible();
  await page.locator("#record-dialog").getByRole("button", { name: "Close" }).click();
  await expect(page.locator("#record-dialog")).toBeHidden();
  // Opening the record pushed an entry, and closing it replaces that entry,
  // so the first Back stays on the list and the next returns to the door.
  await page.goBack();
  await expect(page).toHaveURL(/sort=reviewed/);
  await page.goBack();
  await expect(page.locator("#elements")).toBeVisible();
  await expect(page.locator("#front-door")).toBeVisible();

  await page.locator('#door-categories[aria-expanded="false"]').click();
  await page.getByRole("button", { name: "All Labs as cards →", exact: true }).click();
  await expect(page.locator("#lab-grid .project-card").first()).toBeVisible();
  await expect(page.locator("#lab-grid.is-list")).toHaveCount(0);
  await expect(page).toHaveURL(/collection=labs/);
  await expect(page).not.toHaveURL(/layout=list/);

  await page.goto("/");
  await page.locator("#door-categories").click();
  await page.getByRole("button", { name: "All Robots as cards →", exact: true }).click();
  await expect(page.locator("#robot-grid .project-card").first()).toBeVisible();
  await expect(page.locator("#robot-grid.is-list")).toHaveCount(0);
  await expect(page).toHaveURL(/collection=robots/);
  await expect(page).not.toHaveURL(/layout=list/);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?collection=models&layout=list&sort=release&reviewed=1");
  await expect(page.locator(".options-caption")).toHaveText("Release · List");
  await page.locator(".options-caption").click();
  await expect(page.locator(".layout-toggle")).toBeVisible();
  await expect(page.locator("#model-grid.is-list .link-button").first()).toBeVisible();
  await page.locator('[data-set-layout="cards"]').click();
  await expect(page).not.toHaveURL(/layout=list/);
  await expect(page.locator("#model-grid .project-card").first()).toBeVisible();
});

test("a list Compare label stays inside its button", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/?family=agent_system&role=research_agent&layout=list&collection=systems");
  const singleLine = locator => locator.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getClientRects().length === 1;
  });
  const headers = page.locator("#project-grid thead th");
  await expect(headers.first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const [index, label] of [[4, "Local-first"], [6, "Score"]]) {
    await expect(headers.nth(index)).toHaveText(label);
    expect(await singleLine(headers.nth(index)), label).toBe(true);
  }
  const first = page.locator("#project-grid tbody tr").first();
  await expect(first.locator(".role-cell")).toBeHidden();
  await expect(page.locator(".scope-heading")).toHaveText("Research agent");
  expect(await singleLine(first.locator("td").nth(4)), "review date").toBe(true);
  expect(await singleLine(page.locator("#project-grid tbody tr").filter({ hasText: "Kosmos" }).locator("td").nth(6)), "stars").toBe(true);
  expect(await singleLine(page.locator("#project-grid tbody tr").filter({ hasText: "Open Deep Research" }).locator(".link-button")), "name").toBe(true);
  await expect(page.locator('[data-scope-note="systems"] [data-family-score="ready"]')).toBeVisible();
  await expect(page.locator('[data-scope-note="systems"] [data-family-score="needed"]')).toBeHidden();
  await page.evaluate(() => window.scrollTo({ top: 700, behavior: "instant" }));
  // In List, column headings replace the constraints as the rows scroll.
  const bar = await page.locator("#results-bar").boundingBox();
  const columns = await page.locator("#project-grid thead").boundingBox();
  expect(Math.abs(columns.y - bar.y - bar.height)).toBeLessThan(1);
  expect(columns.y + columns.height).toBeLessThan(200);
  await expect(page.locator(".scope-heading")).toBeInViewport();
  await expect(page.locator("#result-count")).toContainText("12 projects");
  await expect(page.locator("#filter-chips")).toContainText("Role: Research agent");
  const button = page.locator("#project-grid .compare-toggle").first();
  await button.scrollIntoViewIfNeeded();
  const fits = async () => button.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const rects = [...range.getClientRects()];
    const box = element.getBoundingClientRect();
    return rects.length === 1 && rects[0].left >= box.left - 1 && rects[0].right <= box.right + 1;
  });
  await expect(button).toHaveText("Compare");
  expect(await fits()).toBe(true);
  await button.click();
  await expect(button).toHaveText("Selected");
  expect(await fits()).toBe(true);
  await expect(page.locator("#project-grid .badge-help")).toHaveCount(0);
  await page.locator('[data-set-layout="cards"]').click();
  await expect(page.locator("#project-grid .project-card").first()).toBeVisible();
  await expect(page.locator("#project-grid .badge-help")).toHaveCount(0);
});
