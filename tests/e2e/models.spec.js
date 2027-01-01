const { test, expect } = require("@playwright/test");
const { decodeModelPayload } = require("../../web/app-core.js");
const catalogCounts = require("./helpers/catalog-counts");
const { collectionEntry, entryCount, openCollection, viewTab } = require("./helpers/landing");
const { hold } = require("./helpers/requests");
const { clearFilters, recordView, search, setFilter } = require("./helpers/results");

const QWEN = "model-alibaba-qwen2-5-coder-0-5b";
const DEEPSEEK = "model-deepseek-deepseek-v4-pro";

const MODEL_PAGE_SIZE = 96;

async function expectModelPages(page, names, headings) {
  expect(names.length).toBeGreaterThan(0);
  for (let offset = 0; offset < names.length; offset += MODEL_PAGE_SIZE) {
    if (offset > 0) await page.locator("#model-pager [data-pager-next]").click();
    await expect(headings).toHaveText(names.slice(offset, offset + MODEL_PAGE_SIZE));
  }
}

test("Models exposes every source record and keeps Atlas reviews distinct", async ({ page }) => {
  await page.goto("/?collection=models");

  await expect(viewTab(page, "directory")).toHaveClass(/is-active/);
  await expect(page.locator("#models-directory-panel")).not.toHaveAttribute("hidden");
  await expect(page.locator("#model-result-count")).toHaveText(`${catalogCounts.models} models`);
  await expect(page.locator("#models-kicker")).toBeHidden();
  await page.locator("#model-method-toggle").click();
  await expect(page.locator("#models-kicker")).toBeVisible();
  await expect(page.locator("#models-kicker")).toContainText(`${catalogCounts.reviewedModels} Atlas reviewed`);
  await page.locator("#model-method-toggle").click();
  await expect(page.locator("#model-grid .project-card h2").first()).toHaveText(
    catalogCounts.topReviewedModelName(),
  );

  await page.locator('#model-pager select[aria-label="Results per page"]').selectOption(String(MODEL_PAGE_SIZE));

  // Source and modality filters can also match unreviewed imports after the reviewed rows.
  const reviewed = page.locator("#model-grid .project-card:not(.imported-model-card) h2");
  const all = page.locator("#model-grid .project-card h2");

  await setFilter(page, "models", "sourceModel", "source_available");
  await expectModelPages(page, catalogCounts.reviewedModelsWithSourceModel("source_available"), reviewed);

  await clearFilters(page, "models");
  await setFilter(page, "models", "license", "CC-BY-NC-4.0");
  await expectModelPages(page, catalogCounts.reviewedModelsWithLicense("CC-BY-NC-4.0"), all);

  await clearFilters(page, "models");
  await setFilter(page, "models", "modality", "image");
  await expectModelPages(page, catalogCounts.reviewedModelsWithModality("image"), reviewed);

  await clearFilters(page, "models");
  await setFilter(page, "models", "distribution", "developer_api");
  await expectModelPages(page, catalogCounts.reviewedModelsWithDistribution("developer_api"), all);

  await clearFilters(page, "models");
  await search(page, "Qwen2.5-Coder-0.5B");
  await page.locator(`#model-grid [data-model="${QWEN}"]`).click();
  const dialog = recordView(page, "model");
  await expect(dialog.locator("h1")).toHaveText("Qwen2.5-Coder-0.5B");
  await expect(dialog).toContainText("Model access and deployability score");
  await expect(dialog).toContainText("Access and deployability only");
  await expect(dialog).toContainText("models.dev ID: alibaba/qwen2.5-coder-0.5b");
  await expect(dialog).toContainText("Reported capabilities");
  await expect(dialog).toContainText("imported discovery metadata, not an Atlas capability test");
});

test("a model card keeps the release date, classification and actions visible while license IDs expand in place", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const record = require("../../web/models.json").models.find(row => row.id === "model-minico-minico-m2-1-1-7b");
  await page.goto("/?collection=models&reviewed=1&sort=release&q=Minico");
  const card = page.locator(`#model-grid article:has([data-model="${record.id}"])`);
  await expect(card.locator("time")).toHaveText(record.source_metadata.release_date);
  await expect(card.locator(".source-badge")).toBeVisible();
  await expect(card.locator(".model-review")).toHaveAttribute("data-policy", "ADR 058");
  await expect(card.locator(".license-badge").first()).toBeHidden();
  await page.evaluate(() => document.fonts.ready);
  const actions = await card.locator(".card-actions").boundingBox();
  expect(actions.y + actions.height).toBeLessThan((await page.locator("#badge-legend").boundingBox()).y);
  const toggle = card.locator("summary");
  const url = page.url();
  await toggle.click();
  await expect(card.locator(".license-badge")).toHaveText(record.licenses);
  await expect(card.locator(".license-badge").last()).toBeVisible();
  await toggle.press("Enter");
  await expect(card.locator(".license-badge").first()).toBeHidden();
  expect(page.url()).toBe(url);
  await page.setViewportSize({ width: 320, height: 667 });
  await toggle.click();
  await expect(card.locator(".license-badge").first()).toBeVisible();
  expect(await card.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
  await card.locator(".card-open").click();
  await expect(recordView(page, "model")).toContainText(record.description);
});

test("short model license counts fit beside the classification and the desktop actions align", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?collection=models&reviewed=1&sourceModel=open_source");
  const cards = page.locator("#model-grid .model-card");
  await expect(cards.nth(2).locator(".model-licenses summary")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const actions = await cards.locator(".card-actions").evaluateAll(items => items.slice(0, 3).map(item => item.getBoundingClientRect().top));
  expect(new Set(actions).size).toBe(1);
  const card = page.locator("#model-grid .model-card:not(:has(.review-badge))").first();
  const toggle = card.locator(".model-licenses summary");
  for (const width of [1280, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const label = await card.locator(".source-badge").boundingBox();
    const button = await toggle.boundingBox();
    expect(button.x).toBeGreaterThan(label.x + label.width);
    expect(Math.abs(button.y + button.height / 2 - label.y - label.height / 2)).toBeLessThan(1);
    if (width <= 375) {
      expect(button.height).toBeGreaterThanOrEqual(44);
      expect((await card.locator(".compare-toggle").boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
  }
});

test("the model overview pairs the score breakdown with strengths and tradeoffs above the fold", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/?record=model:${QWEN}`);
  const dialog = recordView(page, "model");
  const record = require("../../web/models.json").models.find(model => model.id === QWEN);
  const profile = require("../../web/taxonomy.json").model_score_profile;
  const summary = dialog.locator(".model-summary");
  await expect(summary).toContainText("Access and deployability");
  await expect(summary).toContainText(`${record.score.overall} / 10`);
  const bars = dialog.locator(".score-table span");
  await expect(bars).toHaveCount(profile.dimensions.length);
  expect(await bars.evaluateAll(nodes => nodes.map(node => node.style.getPropertyValue("--score").trim())))
    .toEqual(profile.dimensions.map(d => `${record.score[d.id] * 10}%`));
  await page.evaluate(() => document.fonts.ready);
  await expect(dialog.locator(".model-jumps")).toBeHidden();
  await expect(bars.last()).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("heading", { name: "Tradeoffs" })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("link", { name: "immutable blob ↗" })).toBeInViewport({ ratio: 1 });
  const method = dialog.locator(".model-method");
  await expect(method.locator("p").first()).toBeHidden();
  await method.locator("summary").press("Enter");
  await expect(method.locator("p").last()).toBeVisible();
  await expect(method).toContainText(record.license_note);
});

test("more evidence expands beside the score without pushing the breakdown down", async ({ page }) => {
  const record = require("../../web/models.json").models.find(row => row.license_evidence.length > 3);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/?record=model:${record.id}`);
  const dialog = recordView(page, "model");
  const terms = dialog.locator(".detail-terms");
  await expect(terms.locator(".license-badge")).toHaveText(record.licenses);
  await expect(terms.locator(".model-evidence a").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const score = dialog.locator(".score-table");
  const top = await score.evaluate(table => table.offsetTop);
  await terms.locator("summary").first().click();
  const links = await terms.getByRole("link").evaluateAll(nodes => nodes.map(node => node.href));
  for (const item of record.license_evidence) {
    expect(links).toContain(item.url);
    if (item.immutable_url) expect(links).toContain(item.immutable_url);
  }
  expect(await score.evaluate(table => table.offsetTop)).toBe(top);
  await page.setViewportSize({ width: 320, height: 667 });
  expect(await dialog.locator(".dialog-body").evaluate(body => body.scrollWidth - body.clientWidth)).toBe(0);
});

test("phone model shortcuts and section menu move focus within the same record", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(`/?record=model:${QWEN}`);
  const dialog = recordView(page, "model");
  await expect(dialog.getByRole("link", { name: "immutable blob ↗" })).toBeInViewport({ ratio: 1 });
  const address = page.url();
  const jumps = dialog.getByRole("navigation", { name: "Model review" });
  await page.setViewportSize({ width: 320, height: 667 });
  expect(await dialog.locator(".dialog-body").evaluate(body => body.scrollWidth - body.clientWidth)).toBe(0);
  for (const label of ["Score breakdown", "Strengths", "Tradeoffs"]) {
    const heading = label === "Score breakdown" ? "Model access and deployability score" : label;
    await jumps.getByRole("button", { name: label }).press("Enter");
    const target = dialog.getByRole("heading", { name: heading });
    await expect(target).toBeFocused();
    await expect(target).toBeInViewport({ ratio: 1 });
  }
  await dialog.locator("#record-sections summary").click();
  await dialog.locator("#record-sections").getByRole("button", { name: "Licenses and terms" }).click();
  await expect(dialog.getByRole("heading", { name: "Licenses and terms" })).toBeFocused();
  expect(page.url()).toBe(address);
});

test("model license rationale stays open and focused when evidence arrives", async ({ page }) => {
  const release = await hold(page, `**/app/detail/model/${QWEN}.json*`);
  await page.goto(`/?record=model:${QWEN}`);
  const dialog = recordView(page, "model");
  const method = dialog.locator(".model-method");
  await method.locator("summary").press("Enter");
  await expect(method.locator("p").last()).toHaveText("—");
  await expect(dialog.locator(".score-table span")).toHaveCount(0);
  release();
  await expect(dialog.getByRole("link", { name: "immutable blob ↗" })).toBeVisible();
  await expect(method.locator("summary")).toBeFocused();
  await expect(method.locator("p").last()).toBeVisible();
  await expect(method.locator("p").last()).not.toHaveText("—");
});

test("reviewed model licensing distinguishes a declaration and a pinned license file", async ({ page }) => {
  const xiaomi = "model-xiaomi-mimo-v2-6-flash";
  const qwen = "model-alibaba-qwen3-embedding-8b";
  const declared = "Publisher-declared license";

  await page.goto("/?collection=models");
  await search(page, "MiMo-V2.6-Flash");
  const xiaomiButton = page.locator(`#model-grid [data-model="${xiaomi}"]`);
  await expect(xiaomiButton.locator("xpath=ancestor::article")).toContainText(declared);
  await xiaomiButton.click();
  await expect(recordView(page, "model").getByText(declared, { exact: true })).toBeVisible();
  await expect(recordView(page, "model").getByRole("link", { name: "publisher declaration ↗" })).toBeVisible();

  await page.goto(`/records/models/${xiaomi}/`);
  await expect(page.getByText(declared, { exact: true })).toBeVisible();

  await page.goto("/?collection=models");
  await search(page, "Qwen3-Embedding-8B");
  await page.locator(`#model-grid [data-model="${qwen}"]`).click();
  await expect(recordView(page, "model").getByRole("link", { name: "immutable blob ↗" })).toHaveAttribute(
    "href",
    "https://huggingface.co/Qwen/Qwen3-Embedding-8B/resolve/1d8ad4ca9b3dd8059ad90a75d4983776a23d44af/LICENSE",
  );
});

test("an imported models.dev record is unscored and opens attributed source details", async ({ page }) => {
  await page.goto("/?collection=models");
  await search(page, "Sarvam 105B");

  const card = page.locator("#model-grid .imported-model-card").filter({ hasText: "Sarvam 105B" });
  const source = decodeModelPayload(require("../../web/app/models.json")).models.find(row => row.id === "model-sarvam-sarvam-105b");
  await expect(card.locator("time")).toHaveText(source.source_metadata.release_date);
  await expect(card).not.toContainText("Namespace ·");
  await expect(card).toContainText("Imported metadata · Not Atlas reviewed");
  await expect(card.locator(".score-ring")).toHaveCount(0);
  await expect(card.locator(".compare-toggle")).toHaveCount(0);
  await card.locator('[data-model="model-sarvam-sarvam-105b"]').click();

  const dialog = recordView(page, "model");
  await expect(dialog.locator("h1")).toHaveText("Sarvam 105B");
  await expect(dialog).toContainText("models.dev source record · Not Atlas reviewed");
  await expect(dialog.locator(".model-summary, .model-jumps, .score-table, .model-method")).toHaveCount(0);
  await expect(dialog).toContainText("Atlas has not reviewed its identity boundary");
  await expect(dialog.getByRole("link", { name: "Open commit-pinned source record ↗" })).toBeVisible();
  await expect(dialog.locator(".record-link-row")).toHaveCount(0);
});

test("the Directory's collections include Models and its complete source count", async ({ page }) => {
  await page.goto("/");

  await expect(collectionEntry(page, "models")).toBeVisible();
  expect(await entryCount(page, "models")).toBe(catalogCounts.models);
  await openCollection(page, "models");
  await expect(viewTab(page, "directory")).toHaveClass(/is-active/);
  await expect(page.locator("#models-directory-panel")).not.toHaveAttribute("hidden");
  await expect(page.locator("#model-result-count")).toContainText(`${catalogCounts.models} models`);
});

test("Models comparisons stay inside the model-access profile and restore from the URL", async ({ page }) => {
  await page.goto("/?collection=models");

  // Either record can move off the first page as the catalog grows.
  await search(page, "Qwen2.5-Coder-0.5B");
  await page.locator(`#model-grid [data-compare-id="${QWEN}"]`).click();
  await search(page, "DeepSeek V4 Pro");
  await page.locator(`#model-grid [data-compare-id="${DEEPSEEK}"]`).click();
  await expect(page.locator("#comparison-tray-title")).toHaveText("2 items selected");
  await expect(page).toHaveURL(/compare=model(%3A|:)model-alibaba-qwen2-5-coder-0-5b/);

  await page.locator("#comparison-open").click();
  await expect(page.locator("#comparison-dialog .eyebrow")).toHaveText("Model access and deployability score");
  await expect(page.locator("#comparison-dialog thead")).toContainText("Qwen2.5-Coder-0.5B");
  await expect(page.locator("#comparison-dialog thead")).toContainText("DeepSeek V4 Pro");
  await expect(page.locator("#comparison-dialog")).toContainText("License Clarity · 22%");
  await expect(page.locator("#comparison-dialog")).toContainText("excludes output quality");
  await page.locator("#comparison-dialog .dialog-close").click();

  await page.reload();
  await expect(viewTab(page, "directory")).toHaveClass(/is-active/);
  await expect(page.locator("#models-directory-panel")).not.toHaveAttribute("hidden");
  await expect(page.locator("#comparison-dialog")).toBeVisible();
  await expect(page).toHaveURL(/collection=models/);
  await page.locator("#comparison-dialog .dialog-close").click();

  // The comparison survives staying inside its own collection scope; leaving
  // the scope clears it.
  await page.getByRole("button", { name: "Catalog", exact: true }).click();
  await expect(page.locator("#comparison-tray")).toBeVisible();
  await openCollection(page, "systems");
  await expect(page.locator("#comparison-tray")).toBeHidden();
  await expect(page).not.toHaveURL(/compare=/);
});

test("a reviewed model models.dev does not list yet says so and never prints null", async ({ page }) => {
  await page.route("**/app/models.json*", async route => {
    const response = await route.fetch();
    const payload = decodeModelPayload(await response.json());
    // Leave links and weights out of the summary. Even empty arrays would
    // render the final "No source links" message before detail arrives.
    const models = payload.models.map(model => model.id === QWEN ? { ...model, source_id: null } : model);
    await route.fulfill({ response, json: { ...payload, unlisted_reviewed_count: 1, models } });
  });
  // The full models.dev block, links included, arrives with the record's detail.
  await page.route(`**/app/detail/model/${QWEN}.json*`, async route => {
    const response = await route.fetch();
    const detail = await response.json();
    await route.fulfill({ response, json: { ...detail, source_metadata: { ...detail.source_metadata, links: [], weights: [] } } });
  });
  await page.goto("/?collection=models");

  await expect(page.locator("#models-kicker")).toContainText("1 not yet on models.dev");
  const card = page.locator(`#model-grid .project-card:has([data-model="${QWEN}"])`);
  await search(page, "Qwen2.5-Coder-0.5B");
  await expect(card.locator(".card-footer")).toContainText("Not yet listed on models.dev");
  await expect(card).not.toContainText("null");
  await expect(card.locator(".card-source-meta")).toHaveAttribute("title", "Reviewed by Atlas from developer documentation");

  await card.locator(`[data-model="${QWEN}"]`).click();
  const dialog = recordView(page, "model");
  await expect(dialog).toContainText("No source links recorded.");
  await expect(dialog).toContainText("Not yet listed on models.dev");
  await expect(dialog).not.toContainText("models.dev ID:");
  await expect(dialog).toContainText("Reviewed by Atlas from developer documentation");
  await expect(dialog).not.toContainText("Source links from models.dev");
  await expect(dialog).not.toContainText("reported by models.dev");
  await expect(dialog).not.toContainText("null");
});
