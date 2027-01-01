const { test, expect } = require("@playwright/test");
const { viewTab } = require("./helpers/landing");
const catalogCounts = require("./helpers/catalog-counts");
const { clearFilters, expectFilter, recordHeading, recordView, search, setFilter, sortControl } = require("./helpers/results");

const LAB_PAGE_SIZE = 96;

async function checkLabPages(page, names, checkCards) {
  const next = page.locator("#lab-pager [data-pager-next]");
  const cards = page.locator("#lab-grid .lab-card");
  if (!names.length) await expect(cards).toHaveCount(0);
  for (let offset = 0; offset < names.length; offset += LAB_PAGE_SIZE) {
    if (offset > 0) await next.click();
    await expect(cards.locator("h2")).toHaveText(names.slice(offset, offset + LAB_PAGE_SIZE));
    if (checkCards) await checkCards(cards);
  }
  await expect(next).toBeDisabled();
}

test("Labs lists every lab by name and filters by type, headquarters, and release distribution", async ({ page }) => {
  await page.goto("/?collection=labs");

  await expect(viewTab(page, "directory")).toHaveClass(/is-active/);
  await expect(page.locator("#labs-directory-panel")).not.toHaveAttribute("hidden");
  await expect(page.locator("#labs-kicker")).toHaveText(
    `${catalogCounts.labs} labs · developers of ${catalogCounts.labCoveredModels} of ${catalogCounts.reviewedModels} reviewed releases`,
  );
  await expect(page.locator("#lab-result-count")).toHaveText(`${catalogCounts.labs} labs · Unscored`);
  await page.locator("#lab-pager").getByLabel("Results per page").selectOption(String(LAB_PAGE_SIZE));
  // Geographic circles repeat the headquarters and reviewed research locations in
  // the card and dialog, so assistive technology skips the icons (ADR 052).
  // A named lab can move to a later page as the catalog grows.
  const flagsByLab = {};
  await checkLabPages(page, catalogCounts.labNames(), async cards => {
    await expect(cards.locator(".score-ring")).toHaveCount(0);
    await expect(cards.locator(".compare-toggle")).toHaveCount(0);
    await expect(cards.locator('.card-flag:not([aria-hidden="true"])')).toHaveCount(0);
    const counts = await cards.evaluateAll(elements => elements.map(card => [
      card.querySelector("[data-lab]").dataset.lab,
      card.querySelectorAll(".card-flag").length,
    ]));
    Object.assign(flagsByLab, Object.fromEntries(counts));
  });
  expect(flagsByLab).toMatchObject({
    "lab-langchain": 1,
    "lab-anthropic": 4,
    // Higgsfield AI is a San Francisco entity whose engineering sits in Almaty.
    "lab-higgsfield-ai": 2,
    "lab-hugging-face": 0,
  });
  expect(Object.values(flagsByLab).reduce((total, count) => total + count, 0)).toBe(catalogCounts.labFlagsOnCards());

  await setFilter(page, "labs", "type", "technology_company");
  await checkLabPages(page, catalogCounts.labNames(lab => lab.lab_type === "technology_company"));
  await clearFilters(page, "labs");
  await setFilter(page, "labs", "headquarters", "cn");
  await checkLabPages(page, catalogCounts.labNames(lab => lab.headquarters === "cn"));
  await clearFilters(page, "labs");
  await setFilter(page, "labs", "distribution", "downloadable_weights");
  await checkLabPages(page, catalogCounts.labsWithReleaseDistribution("downloadable_weights"));

  // The organization note is detail-only; the search index still reaches it.
  // A search orders by match rather than by name (ADR 040), so both sides are
  // sorted here: which labs match is the assertion, not where they land.
  await clearFilters(page, "labs");
  await search(page, "Hangzhou");
  const headings = await page.locator("#lab-grid .lab-card h2").allTextContents();
  expect(headings.sort()).toEqual([...catalogCounts.labsMatching("Hangzhou")].sort());
});

// The pill under a lab's name lists how its reviewed releases are distributed. A lab
// admitted on a system, robot or service can have no model releases (ADR 059).
test("a lab card shows its distribution pill only when its lab has reviewed releases to describe", async ({ page }) => {
  await page.goto("/?collection=labs");
  await page.locator("#lab-pager").getByLabel("Results per page").selectOption(String(LAB_PAGE_SIZE));
  // 1X Technologies is admitted on a reviewed robot and has no release to describe.
  const oneX = page.locator('#lab-grid .lab-card:has([data-lab="lab-one-x-technologies"])');
  await expect(oneX.locator("h2")).toHaveText("1X Technologies");
  await expect(oneX.locator(".role-badge")).toHaveCount(0);
  // Alibaba's reviewed releases still name their distribution.
  const alibaba = page.locator('#lab-grid .lab-card:has([data-lab="lab-alibaba"])');
  await expect(alibaba.locator(".role-badge")).toHaveText(/\S/);

  await checkLabPages(page, catalogCounts.labNames(), async cards => {
    const emptyPills = await cards.evaluateAll(elements => elements
      .filter(card => card.querySelector(".role-badge")?.textContent.trim() === "")
      .map(card => card.querySelector("h2").textContent));
    expect(emptyPills, "no card carries an empty pill").toEqual([]);
  });
});

// A lab is listed on any of four admission bases (taxonomy.json lab_admission_bases),
// so its note names all of them and its grid is named for the collection, not for
// the first basis.
test("the Labs note and grid describe every way a lab is admitted", async ({ page }) => {
  await page.goto("/?collection=labs");
  const note = page.locator('[data-scope-note="labs"]');
  await expect(note).toContainText(
    "A lab qualifies when Atlas has reviewed a model, system or robot it made or an inference service it operates.",
  );
  await expect(note).not.toContainText("a release it developed");
  // The rest of the note stands.
  await expect(note).toContainText("Releases keeps a lab with at least one reviewed release distributed that way");
  await expect(page.locator("#lab-grid")).toHaveAttribute("aria-label", "Labs");
});

test("a lab dialog joins the records that name the lab and browses its releases in Models", async ({ page }) => {
  await page.goto("/?collection=labs");
  await search(page, "Anthropic");
  await page.locator('#lab-grid .card-open[data-lab="lab-anthropic"]').click();

  const dialog = recordView(page, "lab");
  await expect(dialog.locator("h1")).toHaveText("Anthropic");
  await expect(page).toHaveURL(/record=lab(%3A|:)lab-anthropic/);
  const releases = catalogCounts.reviewedModelsDevelopedBy("lab-anthropic");
  await expect(dialog.getByRole("heading", { name: `Reviewed model releases · ${releases.length}` })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Anthropic API", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Claude Code", exact: true })).toBeVisible();
  // Detail-only fields paint once app/detail/lab/lab-anthropic.json lands.
  await expect(dialog.getByRole("link", { name: /Responsible Scaling Policy/ })).toBeVisible();
  await expect(dialog).toContainText("does not assess whether or how it is followed");

  // Models continues the dialog's newest-first list instead of the score order.
  await dialog.locator('[data-browse-lab-models="lab-anthropic"]').click();
  await expect(viewTab(page, "directory")).toHaveClass(/is-active/);
  await expect(page.locator("#models-directory-panel")).not.toHaveAttribute("hidden");
  await expectFilter(page, "models", "lab", "lab-anthropic");
  await expect(sortControl(page, "models")).toHaveValue("release");
  await page.locator('#model-pager select[aria-label="Results per page"]').selectOption("96");
  await expect(page.locator("#model-grid .project-card:not(.imported-model-card) h2")).toHaveText(
    catalogCounts.reviewedModelsDevelopedByNewestFirst("lab-anthropic"),
  );

  await clearFilters(page, "models");
  await expectFilter(page, "models", "lab", "");
  await expect(sortControl(page, "models")).toHaveValue("score");
});

test("a lab dialog fits a phone screen with its longest channel URL and name", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const id of [catalogCounts.labIdWithLongestChannel, catalogCounts.labIdWithLongestNameWord]) {
    await page.goto(`/?collection=labs&record=lab:${id}`);
    const dialog = recordView(page, "lab");
    // Channels are detail-only; measure once they have painted.
    await expect(dialog.locator(".lab-channel-link").first()).toBeVisible();
    expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth), id).toBe(0);
  }
});

test("a lab admitted on a system explains its empty release join instead of listing nothing", async ({ page }) => {
  // An explicit id, not a lookup by basis: three labs now share this basis and
  // the test asserts which one it means.
  await page.goto("/?collection=labs&record=lab:lab-stanford-nlp");
  const dialog = recordView(page, "lab");
  await expect(dialog.locator("h1")).toHaveText("Stanford NLP Group");
  await expect(dialog).toContainText("Recorded because:");
  await expect(dialog).toContainText("Reviewed system");

  // ADR 048: a research group joins from a system, so the Models block is empty
  // and has to say why rather than print a bare zero over an empty list.
  const releases = dialog.locator(".detail-block").filter({ hasText: "Reviewed model releases" });
  await expect(releases.locator("h3")).toHaveText("Reviewed model releases · 0");
  await expect(releases).toContainText("recorded on a system it built");
  await expect(dialog.locator("[data-browse-lab-models]")).toHaveCount(0);
  // Nothing in the catalog names the group, so that line is omitted, not blank.
  await expect(dialog).not.toContainText("Named in the catalog as");

  const systems = dialog.locator(".detail-block").filter({ hasText: "Systems it builds" });
  await expect(systems).toContainText("DSPy");
});

test("a lab's dialog names the work location its card's second circle stands for", async ({ page }) => {
  await page.goto("/?collection=labs&record=lab:lab-higgsfield-ai");
  const dialog = recordView(page, "lab");

  // The San Francisco entity and the Almaty engineering are two different facts,
  // and the dialog keeps them apart rather than folding one into the other.
  await expect(dialog).toContainText("Headquarters:");
  await expect(dialog).toContainText("United States");
  await expect(dialog).toContainText("Work also happens in: Kazakhstan");

  // A lab with no reviewed work location prints no such line at all.
  await page.goto("/?collection=labs&record=lab:lab-hugging-face");
  await expect(recordView(page, "lab")).not.toContainText("Work also happens in:");
});

test("a service qualifies its operator without crediting it for hosted models", async ({ page }) => {
  await page.goto("/?collection=labs&record=lab:lab-deepinfra");
  const dialog = recordView(page, "lab");
  await expect(dialog).toContainText("Reviewed inference service");
  await expect(dialog).toContainText("Reviewed model releases · 0");
  await expect(dialog).toContainText("an inference service it operates");
  await expect(dialog.locator("[data-browse-lab-models]")).toHaveCount(0);
  await expect(dialog.locator('[data-open-inference="deepinfra"]')).toBeVisible();
});

test("a lab joined to systems but to no release says so instead of listing nothing", async ({ page }) => {
  await page.goto("/?collection=labs&record=lab:lab-hugging-face");
  const dialog = recordView(page, "lab");
  await expect(recordHeading(page, "lab")).toHaveText("Hugging Face");
  await expect(dialog).toContainText("Recorded because:");
  await expect(dialog).toContainText("Reviewed system");
  // The parent line is omitted rather than blank: the record names no parent.
  await expect(dialog).not.toContainText("Parent organization:");

  // No reviewed release to join, so no control offers to browse zero releases.
  const releases = dialog.locator(".detail-block").filter({ hasText: "Reviewed model releases" });
  await expect(releases.locator("h3")).toHaveText("Reviewed model releases · 0");
  await expect(dialog.locator("[data-browse-lab-models]")).toHaveCount(0);

  // Every join the record does have, across four collections.
  await expect(dialog.locator(".detail-block").filter({ hasText: "Systems it builds" })).toContainText("smolagents");
  await expect(dialog.locator(".detail-block").filter({ hasText: "Systems it builds" })).toContainText("LeRobot");
  await expect(dialog.locator(".detail-block").filter({ hasText: "Inference services it operates" }))
    .toContainText("Hugging Face Inference Endpoints");
  await expect(dialog).toContainText("Named in the catalog as:");

  // The card names systems inline and counts the joins it does not list in tags.
  // Search for it rather than counting on its place in the A-Z list: the grid
  // pages 24 labs at a time, and every lab admitted ahead of "Hugging Face"
  // moves its card toward the second page.
  await page.goto("/?collection=labs&q=Hugging%20Face");
  const card = page.locator('#lab-grid .lab-card:has([data-lab="lab-hugging-face"])');
  await expect(card.locator('.lab-related-label:text-matches("Systems it builds")')).toHaveText("Systems it builds · 2");
  await expect(card.locator(".tags span")).toHaveText(["2 inference services", "1 local runtime"]);
});

test("a model dialog links to the lab that developed the release", async ({ page }) => {
  await page.goto("/?collection=models&record=model:model-deepseek-deepseek-v4-pro");
  await expect(recordHeading(page, "model")).toHaveText("DeepSeek V4 Pro");

  await recordView(page, "model").locator('[data-open-lab="lab-deepseek"]').click();
  await expect(recordHeading(page, "lab")).toHaveText("DeepSeek");
  await expect(recordView(page, "lab")).toBeVisible();
  await expect(page).toHaveURL(/record=lab(%3A|:)lab-deepseek/);
});

test("a lab share page names the organization and opens the lab in the Atlas", async ({ page }) => {
  await page.goto("/records/labs/lab-anthropic/");

  await expect(page).toHaveTitle("Anthropic · peacefulcoexistance");
  await expect(page.locator("h1")).toHaveText("Anthropic");
  await expect(page.locator("main")).toContainText("Responsible Scaling Policy");

  await page.getByRole("link", { name: /Open in the directory/ }).click();
  await expect(page).toHaveURL(/record=lab(%3A|:)lab-anthropic/);
  await expect(recordHeading(page, "lab")).toHaveText("Anthropic");
});
