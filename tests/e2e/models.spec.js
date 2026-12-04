const { test, expect } = require("@playwright/test");
const catalogCounts = require("./helpers/catalog-counts");
const { collectionEntry, entryCount, openCollection, viewTab } = require("./helpers/landing");
const { clearFilters, recordView, search, setFilter } = require("./helpers/results");

const QWEN = "model-alibaba-qwen2-5-coder-0-5b";
const DEEPSEEK = "model-deepseek-deepseek-v4-pro";

test("Models exposes every source record and keeps Atlas reviews distinct", async ({ page }) => {
  await page.goto("/?collection=models");

  await expect(viewTab(page, "directory")).toHaveClass(/is-active/);
  await expect(page.locator("#models-directory-panel")).not.toHaveAttribute("hidden");
  await expect(page.locator("#model-result-count")).toHaveText(
    `${catalogCounts.models} models · ${catalogCounts.reviewedModels} Atlas reviewed; source imports are unscored`,
  );
  await expect(page.locator("#model-grid .project-card h2").first()).toHaveText(
    catalogCounts.topReviewedModelName(),
  );

  // Filtered expectations name every match, so page past the default 24.
  await page.locator('#model-pager select[aria-label="Results per page"]').selectOption("96");

  await setFilter(page, "models", "sourceModel", "source_available");
  await expect(page.locator("#model-grid .project-card:not(.imported-model-card) h2")).toHaveText(
    catalogCounts.reviewedModelsWithSourceModel("source_available"),
  );
  await setFilter(page, "models", "license", "CC-BY-NC-4.0");
  await expect(page.locator("#model-grid .project-card h2")).toHaveText(
    catalogCounts.reviewedModelsWithLicense("CC-BY-NC-4.0"),
  );

  await clearFilters(page, "models");
  await setFilter(page, "models", "modality", "image");
  // More than one page at 96: name page one, then page two.
  const imageNames = catalogCounts.reviewedModelsWithModality("image");
  await expect(page.locator("#model-grid .project-card:not(.imported-model-card) h2")).toHaveText(
    imageNames.slice(0, 96),
  );
  await page.locator("#model-pager [data-pager-next]").click();
  await expect(page.locator("#model-grid .project-card:not(.imported-model-card) h2")).toHaveText(
    imageNames.slice(96, 192),
  );
  if (imageNames.length > 192) {
    await page.locator("#model-pager [data-pager-next]").click();
    await expect(page.locator("#model-grid .project-card:not(.imported-model-card) h2")).toHaveText(
      imageNames.slice(192),
    );
  }

  await clearFilters(page, "models");
  await setFilter(page, "models", "distribution", "developer_api");
  // More than one page at 96: name page one, then page two.
  const apiNames = catalogCounts.reviewedModelsWithDistribution("developer_api");
  await expect(page.locator("#model-grid .project-card h2")).toHaveText(apiNames.slice(0, 96));
  await page.locator("#model-pager [data-pager-next]").click();
  await expect(page.locator("#model-grid .project-card h2")).toHaveText(apiNames.slice(96, 192));
  if (apiNames.length > 192) {
    await page.locator("#model-pager [data-pager-next]").click();
    await expect(page.locator("#model-grid .project-card h2")).toHaveText(apiNames.slice(192));
  }

  await clearFilters(page, "models");
  await page.locator(`#model-grid [data-model="${QWEN}"]`).click();
  const dialog = recordView(page, "model");
  await expect(dialog.locator("h1")).toHaveText("Qwen2.5-Coder-0.5B");
  await expect(dialog).toContainText("Model access and deployability score");
  await expect(dialog).toContainText("Access and deployability only");
  await expect(dialog).toContainText("models.dev ID: alibaba/qwen2.5-coder-0.5b");
  await expect(dialog).toContainText("Reported capabilities");
  await expect(dialog).toContainText("imported discovery metadata, not an Atlas capability test");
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
  await expect(card).not.toContainText("Namespace ·");
  await expect(card).toContainText("Imported metadata · Not Atlas reviewed");
  await expect(card.locator(".score-ring")).toHaveCount(0);
  await expect(card.locator(".compare-toggle")).toHaveCount(0);
  await card.locator('[data-model="model-sarvam-sarvam-105b"]').click();

  const dialog = recordView(page, "model");
  await expect(dialog.locator("h1")).toHaveText("Sarvam 105B");
  await expect(dialog).toContainText("models.dev source record · Not Atlas reviewed");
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

  // Past the default 24: high-scoring new records sort above older ones.
  await page.locator('#model-pager select[aria-label="Results per page"]').selectOption("96");

  await page.locator(`#model-grid [data-compare-id="${QWEN}"]`).click();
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
    const payload = await response.json();
    const models = payload.models.map(model => model.id === QWEN
      ? { ...model, source_id: null, source_metadata: { ...model.source_metadata, links: [], weights: [] } }
      : model);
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
  await expect(dialog).toContainText("Not yet listed on models.dev");
  await expect(dialog).not.toContainText("models.dev ID:");
  await expect(dialog).toContainText("Reviewed by Atlas from developer documentation");
  await expect(dialog).not.toContainText("Source links from models.dev");
  await expect(dialog).toContainText("No source links recorded.");
  await expect(dialog).not.toContainText("reported by models.dev");
  await expect(dialog).not.toContainText("null");
});
