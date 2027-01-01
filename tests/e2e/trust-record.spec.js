const { test, expect } = require("@playwright/test");
const { recordView } = require("./helpers/results");

// A trust record is an optional, unscored block on a service. Inject fixtures
// into the detail payload to exercise the absent state and reviews with and
// without findings.

const property = (status, note) => ({
  status,
  note,
  url: "https://openrouter.ai/docs/",
  scope: "OpenRouter API documentation for the named service",
  verified_at: "2026-09-17",
});

const TRUST = {
  verified_at: "2026-09-18",
  properties: {
    response_integrity: property("undocumented", "No signing or attestation of responses is documented."),
    upstream_disclosure: property("documented_yes", "The provider routing guide names each upstream by provider."),
    credential_handling: property("documented_yes", "Bring-your-own-key storage is described in the integrations guide."),
    cache_isolation: property("undocumented", "The documentation does not say whether caches are pooled across customers."),
    vulnerability_disclosure: property("documented_yes", "A security contact is published."),
    independent_audit: property("undocumented", "No attestation naming the API is published."),
  },
  findings: [{
    claim: "Routing through OpenRouter with shared organizational credentials may create global cache sharing across all OpenRouter users.",
    published_at: "2026-05-28",
    source: {
      label: "CacheProbe: Auditing Prompt Cache Isolation in Gateway APIs, arXiv 2605.30613v1",
      url: "https://arxiv.org/abs/2605.30613v1",
      kind: "third_party",
      content_sha256: "0".repeat(64),
      fetched_at: "2026-09-16",
    },
    operator_response: null,
    resolved: null,
  }],
};

async function serveTrust(page, id, trust) {
  await page.route(`**/app/detail/inference/${id}.json*`, async route => {
    const response = await route.fetch();
    const detail = await response.json();
    await route.fulfill({ response, json: { ...detail, trust } });
  });
}

// The opposite fixture: a record served without any trust block, so the "not
// examined" states stay testable after every published service has been reviewed.
async function serveWithoutTrust(page, id) {
  await page.route(`**/app/detail/inference/${id}.json*`, async route => {
    const response = await route.fetch();
    const detail = await response.json();
    delete detail.trust;
    await route.fulfill({ response, json: detail });
  });
}

const collectPageErrors = page => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  return errors;
};

test("a service without a trust record says it has not been examined", async ({ page }) => {
  const errors = collectPageErrors(page);
  await serveWithoutTrust(page, "openai-api");
  await page.goto("/?record=inference:openai-api");
  const block = recordView(page, "inference").locator('[data-trust="absent"]');
  await expect(block).toContainText("Trust record · unscored");
  await expect(block).toContainText("Not yet examined for trust properties.");
  expect(errors).toEqual([]);
});

test("a reviewed service renders six statuses and its finding, none as a score", async ({ page }) => {
  const errors = collectPageErrors(page);
  await serveTrust(page, "openrouter", TRUST);
  await page.goto("/?record=inference:openrouter");
  const block = recordView(page, "inference").locator('[data-trust="findings"]');
  await expect(block).toContainText("Trust record · unscored");
  await expect(block.locator(".trust-table tr")).toHaveCount(6);
  await expect(block.locator(".trust-table tr").first()).toContainText("Response integrity");
  await expect(block.locator(".trust-table tr").first()).toContainText("Undocumented");
  await expect(block).toContainText("CacheProbe");
  await expect(block).toContainText("published 2026-05-28");
  await expect(block).toContainText("Operator response: none recorded.");
  await expect(block).not.toContainText("undefined");
  await expect(block).not.toContainText("/ 10");
  expect(errors).toEqual([]);
});

test("a reviewed service with no findings never reads as clean", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serveTrust(page, "openrouter", { ...TRUST, findings: [] });
  await page.goto("/?record=inference:openrouter");
  const view = recordView(page, "inference");
  const block = view.locator('[data-trust="reviewed"]');
  await expect(block).toContainText("Reviewed on 2026-09-18; no admissible third-party finding recorded.");
  await expect(block).toContainText("Absence of a finding is not evidence of safety.");
  await view.locator("#record-sections summary").click();
  await view.getByRole("button", { name: "Trust record · unscored" }).click();
  await expect(block.getByRole("heading", { name: "Trust record · unscored" })).toBeInViewport();
  // Visually hidden status labels must stay in the scrollable body. A
  // separate scroll on the outer dialog would carry its controls away.
  expect(await view.evaluate(dialog => dialog.scrollHeight - dialog.clientHeight)).toBe(0);
});

test("a closed finding shows its resolution beside the claim", async ({ page }) => {
  const closed = {
    ...TRUST,
    findings: [{
      ...TRUST.findings[0],
      operator_response: { url: "https://openrouter.ai/docs/", verified_at: "2026-09-17", summary: "The operator states caches are keyed per API key." },
      resolved: { url: "https://openrouter.ai/docs/", verified_at: "2026-09-17", summary: "Per-key cache scoping is now documented." },
    }],
  };
  await serveTrust(page, "openrouter", closed);
  await page.goto("/?record=inference:openrouter");
  const block = recordView(page, "inference").locator('[data-trust="findings"]');
  await expect(block).toContainText("Operator response: The operator states caches are keyed per API key.");
  await expect(block).toContainText("Closed: Per-key cache scoping is now documented.");
});

test("a service whose detail has not loaded yet never reads as unexamined", async ({ page }) => {
  await page.route("**/app/detail/inference/openai-api.json*", route => route.abort());
  await page.goto("/?record=inference:openai-api");
  const pending = recordView(page, "inference").locator('[data-trust="pending"]');
  await expect(pending).toBeVisible();
  await expect(pending).toContainText("Trust record · unscored");
  await expect(recordView(page, "inference").locator('[data-trust="absent"]')).toHaveCount(0);
});

test("a comparison shows six unscored trust rows and marks unreviewed records as not examined", async ({ page }) => {
  const errors = collectPageErrors(page);
  await serveTrust(page, "openrouter", TRUST);
  await serveWithoutTrust(page, "openai-api");
  await page.goto("/?collection=inference&compare=inference:openrouter,openai-api");
  const table = page.locator("#comparison-dialog-content .comparison-table");
  const row = table.locator("tr").filter({ hasText: "Cache isolation · trust record, unscored" });
  await expect(row).toHaveCount(1);
  await expect(row.locator("td").nth(0)).toHaveText("Undocumented");
  await expect(row.locator("td").nth(0)).toHaveAttribute("title", /caches are pooled/);
  await expect(row.locator("td").nth(1)).toHaveText("not examined");
  await expect(table.locator("tr").filter({ hasText: "trust record, unscored" })).toHaveCount(6);
  await expect(table).not.toContainText("undefined");
  const note = row.getByRole("button", { name: "Undocumented" });
  await note.click();
  await expect(note).toHaveAttribute("aria-expanded", "true");
  await expect(row.locator("td").first()).toContainText(TRUST.properties.cache_isolation.note);
  await note.press("Enter");
  await expect(note).toHaveAttribute("aria-expanded", "false");
  await expect(row.locator("td").first()).toHaveText("Undocumented");
  expect(errors).toEqual([]);
});

test("a comparison record whose detail failed to load never reads as not examined", async ({ page }) => {
  const errors = collectPageErrors(page);
  await serveTrust(page, "openrouter", TRUST);
  await page.route("**/app/detail/inference/openai-api.json*", route => route.abort());
  await page.goto("/?collection=inference&compare=inference:openrouter,openai-api");
  const table = page.locator("#comparison-dialog-content .comparison-table");
  const row = table.locator("tr").filter({ hasText: "Cache isolation · trust record, unscored" });
  await expect(row).toHaveCount(1);
  await expect(row.locator("td").nth(0)).toHaveText("Undocumented");
  await expect(row.locator("td").nth(1)).toHaveText("—");
  await expect(row.locator("td").nth(1)).not.toHaveText("not examined");
  expect(errors).toEqual([]);
});

test("shared trust statuses still expose every choice's evidence control on phones", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  for (const id of ["openrouter", "openai-api", "amazon-bedrock"]) await serveTrust(page, id, TRUST);
  await page.goto("/?compare=inference:openrouter,openai-api,amazon-bedrock");
  const dialog = page.getByRole("dialog", { name: "Compare 3 choices" });
  const row = dialog.getByRole("row").filter({ hasText: "Cache isolation · trust record" });
  const notes = row.getByRole("button", { name: "Undocumented" });
  await expect(notes).toHaveCount(3);
  await notes.last().click();
  await expect(row.getByRole("cell").last()).toContainText(TRUST.properties.cache_isolation.note);
  await dialog.getByRole("radio", { name: "Differences only" }).check();
  await expect(row).toBeHidden();
});

test("different trust notes with matching status labels survive the differences filter", async ({ page }) => {
  await serveTrust(page, "openrouter", TRUST);
  const note = "Distinct documentation about the service's cache.";
  await serveTrust(page, "openai-api", {
    ...TRUST,
    properties: { ...TRUST.properties, cache_isolation: property("undocumented", note) },
  });
  await page.goto("/?collection=inference&compare=inference:openrouter,openai-api");
  const view = page.locator("#comparison-dialog");
  await view.getByRole("radio", { name: "Differences only" }).check();
  const rows = view.getByRole("row").filter({ hasText: "trust record, unscored" });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Cache isolation");
  await rows.getByRole("button", { name: "Undocumented" }).last().click();
  await expect(rows).toContainText(note);
});
