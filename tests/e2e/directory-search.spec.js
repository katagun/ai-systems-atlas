const { test, expect } = require("@playwright/test");
const catalogCounts = require("./helpers/catalog-counts");
const { chooseFinderGoal, finderHandoff } = require("./helpers/finder");
const {
  collectionEntry,
  entryCount,
  familyCount,
  familyEntry,
  openCollection,
  openFamily,
  pressedEntry,
  pressedFamily,
  searchAll,
} = require("./helpers/landing");
const {
  clearFilters,
  closeRecord,
  expectFilter,
  filterControl,
  recordHeading,
  recordView,
  search,
  searchBox,
  setFilter,
  sortControl,
} = require("./helpers/results");

test("searching G finds GBrain and GStack across all families", async ({ page }) => {
  await page.goto("/");

  await expect(page.locator("#front-door")).toBeVisible();
  await openCollection(page, "all");
  await expect(page.locator("#all-directory-result-count")).toContainText(
    `${catalogCounts.allDirectoryEntries} entries · Scores hidden across collections`,
  );
  await expect(page.locator("#all-directory-grid .score-ring")).toHaveCount(0);
  await searchAll(page, "G");

  // Every name that starts with G ties on match, so the ties list A–Z: GBrain
  // shares the first page with the Gemini releases, and GStack follows the GPT
  // and Grok releases onto a later page.
  const resultNames = page.locator("#all-directory-grid .project-card h2");
  await expect(resultNames.filter({ hasText: /^GBrain$/ })).toHaveCount(1);
  const gstack = resultNames.filter({ hasText: /^GStack$/ });
  const pagerText = page.locator("#all-directory-pager .pager-nav span");
  for (let pageNumber = 2; pageNumber <= 20 && !(await gstack.count()); pageNumber += 1) {
    await page.locator("#all-directory-pager [data-pager-next]").click();
    await expect(pagerText).toHaveText(new RegExp(`^Page ${pageNumber} of `));
  }
  await expect(gstack).toHaveCount(1);
});

test("common Directory search discovers model releases without exposing their score", async ({ page }) => {
  await page.goto("/");

  await searchAll(page, "GPT-4.1");
  const card = page.locator('#all-directory-grid .model-card:has([data-model="model-openai-gpt-4-1"])');
  await expect(card).toHaveCount(1);
  await expect(card.locator(".family-label")).toContainText("Model release · Multimodal language model");
  await expect(card.locator(".score-ring")).toHaveCount(0);
  await expect(card.locator(".compare-toggle")).toHaveCount(0);

  await card.locator('[data-model="model-openai-gpt-4-1"]').click();
  await expect(recordView(page, "model")).toBeVisible();
  await expect(recordHeading(page, "model")).toHaveText("GPT-4.1");
  await expect(recordView(page, "model")).toContainText("Model boundary");
});

test("common Directory search includes unreviewed models.dev source records", async ({ page }) => {
  await page.goto("/");

  await searchAll(page, "Veo 3.1 Fast Preview");
  const card = page.locator("#all-directory-grid .imported-model-card").filter({ hasText: "Veo 3.1 Fast Preview" });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Imported metadata · Not Atlas reviewed");
  await expect(card.locator(".score-ring")).toHaveCount(0);
  await expect(card.locator(".compare-toggle")).toHaveCount(0);
  await card.locator('[data-model="model-google-veo-3-1-fast-generate-preview"]').click();
  await expect(recordHeading(page, "model")).toHaveText("Veo 3.1 Fast Preview");
  await expect(recordView(page, "model")).toContainText("Output: Video");
});

test("canonical and repository links use the AI Systems Atlas slug", async ({ page }) => {
  await page.goto("/");

  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://peacefulcoexistance.com/",
  );
  await expect(page.getByRole("link", { name: "GitHub", exact: true })).toHaveAttribute(
    "href",
    "https://github.com/katagun/ai-systems-atlas",
  );
});

test("superseded systems leave the active view and link to their successor", async ({ page }) => {
  await page.goto("/?collection=systems");

  const names = page.locator("#project-grid .project-card h2");
  await search(page, "AutoGen");
  await expect(names.filter({ hasText: /^AutoGen$/ })).toHaveCount(0);

  await search(page, "");
  await setFilter(page, "systems", "status", "superseded");
  await expect(names).toHaveText(["AutoGen", "Semantic Kernel", "SWE-agent"]);

  await page.locator('#project-grid [data-project="autogen"]').click();
  const dialog = recordView(page, "system");
  await expect(dialog.locator(".status-notice")).toContainText("The review below stands");
  await expect(dialog.locator("h1")).toHaveText("AutoGen");

  await dialog.locator("[data-successor]").click();
  await expect(dialog.locator("h1")).toHaveText("Microsoft Agent Framework");
  await expect(dialog.locator(".status-notice")).toHaveCount(1);
  await expect(dialog.locator(".status-notice")).toContainText("Superseded predecessor");
});

test("taxonomy documents every local-runtime group and its score weights", async ({ page }) => {
  await page.goto("/");

  await page.locator(".docs-button").click();
  await page.getByRole("button", { name: "Concepts" }).click();
  for (const group of [
    "Local runtime types", "Runtime accelerators", "Runtime model formats",
    "Runtime serving modes", "Runtime deployment surfaces", "Local-runtime score",
  ]) {
    await expect(page.locator("#taxonomy-content h2", { hasText: group })).toHaveCount(1);
  }
  await expect(page.locator("#taxonomy-content")).toContainText("Hardware Accelerator Coverage · 16%");
  await expect(page.locator("#taxonomy-content")).toContainText("Compatibility gateway");
});

test("the local runtimes scope filters, sorts, and opens its own detail dialog", async ({ page }) => {
  await page.goto("/?collection=runtimes");

  await expect(pressedEntry(page)).toHaveAccessibleName(/^Local runtimes /);
  await expect(page.locator("#runtime-result-count")).toContainText("Local-runtime score");
  const names = page.locator("#runtime-grid .project-card h2");
  await expect(names.first()).toHaveText("vLLM");

  await setFilter(page, "runtimes", "type", "desktop_runner");
  await expect(names).toHaveCount(4);
  await setFilter(page, "runtimes", "accelerator", "vulkan");
  await expect(names).toHaveText(["LM Studio", "Ollama"]);

  await clearFilters(page, "runtimes");
  await sortControl(page, "runtimes").selectOption("name");
  await expect(names.first()).toHaveText("exo");

  await search(page, "Ollama Cloud");
  // Every word must match somewhere, and exo's prose mentions both Ollama and a
  // cloud service, so the list orders by Best match, which puts Ollama first.
  await sortControl(page, "runtimes").selectOption("match");
  await expect(names.first()).toHaveText("Ollama");
  await page.locator('#runtime-grid [data-local-runtime="ollama"]').click();
  await expect(recordView(page, "runtime")).toBeVisible();
  await expect(recordView(page, "runtime").locator(".eyebrow")).toContainText("Local-runtime score");
  await expect(recordView(page, "runtime")).toContainText("Runtime boundary");
});

test("local runtimes compare inside their own profile and clear across scopes", async ({ page }) => {
  await page.goto("/?collection=runtimes");

  await page.locator('#runtime-grid .compare-toggle').nth(0).click();
  await page.locator('#runtime-grid .compare-toggle').nth(1).click();
  await expect(page).toHaveURL(/compare=runtime%3A|compare=runtime:/);
  await page.locator("#comparison-open").click();
  await expect(page.locator("#comparison-dialog")).toBeVisible();
  await expect(page.locator("#comparison-dialog .eyebrow")).toHaveText("Local-runtime score");
  await page.locator("#comparison-dialog .dialog-close").click();

  await openCollection(page, "inference");
  await expect(page.locator("#comparison-tray")).toBeHidden();
  await expect(page).not.toHaveURL(/compare=/);
});

test("comparison URLs naming inherited object properties are discarded, not dispatched", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));

  for (const kind of ["constructor", "hasOwnProperty", "__proto__", "toString"]) {
    await page.goto(`/?compare=${kind}:ollama`);
    await expect(page).not.toHaveURL(/compare=/);
    await expect(page.locator("#all-directory-result-count")).toContainText("entries");
  }

  expect(errors).toEqual([]);
});

test("a cross-profile comparison URL is discarded rather than partially restored", async ({ page }) => {
  await page.goto("/?compare=runtime:ollama,openai-api");

  await expect(page).not.toHaveURL(/compare=/);
  await expect(page.locator("#comparison-dialog")).toBeHidden();
});

test("mixed browsing surfaces local runtimes without scores or comparison", async ({ page }) => {
  await page.goto("/?collection=all");

  // Past the default 24: reviewed model records name their SGLang
  // deployment path, so the runtime card sorts past page one.
  await page.locator('#all-directory-pager select[aria-label="Results per page"]').selectOption("96");

  await searchAll(page, "SGLang");
  const runtimeCards = page.locator("#all-directory-grid .local-runtime-card h2");
  await expect(runtimeCards.filter({ hasText: /^SGLang$/ })).toHaveCount(1);
  await expect(page.locator("#all-directory-grid .score-ring")).toHaveCount(0);
  await expect(page.locator("#all-directory-grid .compare-toggle")).toHaveCount(0);
  await page.locator('#all-directory-grid [data-local-runtime="sglang"]').click();
  await expect(recordView(page, "runtime")).toBeVisible();
  await expect(recordHeading(page, "runtime")).toHaveText("SGLang");
});

test("the finder guides a local runtime path into the runtimes scope", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Find your fit", exact: true }).click();
  await chooseFinderGoal(page, "serve_workload", "hardware");

  await expect(page.locator(".finder-result h3").first()).toHaveText("vLLM");
  await expect(page.locator(".finder-result").first().locator(".card-mark svg")).toHaveCount(1);
  await expect(page.locator(".finder-result-top .finder-score").first()).toContainText("local-runtime score");

  await page.locator("[data-finder-directory]").click();
  await expect(page).toHaveURL(/collection=runtimes/);
  await expectFilter(page, "runtimes", "type", "server_engine");
});

test("the unified directory distinguishes and opens systems and inference services", async ({ page }) => {
  await page.goto("/");

  // "AI21 Studio" answers for two collections, and Everything holds both: the service
  // and the organization that develops models behind it. The lab used to be reachable
  // only by searching for the lab itself, because the All grid summed six collections
  // and omitted Labs and Specifications.
  await searchAll(page, "AI21 Studio");
  const serviceCard = page.locator("#all-directory-grid .inference-service-card");
  const labCard = page.locator("#all-directory-grid .lab-card");
  await expect(serviceCard).toHaveCount(1);
  await expect(labCard).toHaveCount(1);
  await expect(serviceCard.locator(".family-label")).toContainText("Inference service · Direct model API");
  await expect(serviceCard.locator(".score-ring")).toHaveCount(0);
  await serviceCard.getByRole("button", { name: /^View details for / }).click();
  await expect(recordView(page, "inference")).toContainText("Inference-service score");
  await closeRecord(page, "inference");

  // And the same scope opens the lab's own dialog, which the grid had no handler for.
  await labCard.getByRole("button", { name: /^View details for / }).click();
  await expect(recordView(page, "lab")).toContainText("AI21 Labs");
  await closeRecord(page, "lab");

  await searchAll(page, "Kilo Code");
  const systemCard = page.locator("#all-directory-grid .project-card");
  await expect(systemCard).toHaveCount(1);
  await expect(systemCard.locator(".family-label")).toContainText("System · Agent system");
  await systemCard.getByRole("button", { name: /^View details for / }).click();
  await expect(recordView(page, "system")).toContainText("Kilo Code");
});

test("the unified Directory remains usable at a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  await expect(collectionEntry(page, "all")).toBeVisible();
  await expect(collectionEntry(page, "inference")).toBeVisible();
  await searchAll(page, "AI21 Studio");
  await expect(page.locator("#all-directory-grid .project-card h2")).toHaveText(["AI21 Studio", "AI21 Labs"]);
  await openCollection(page, "inference");
  await expect(searchBox(page, "inference")).toBeVisible();
  await expect(page.locator("#inference-grid .score-ring").first()).toBeVisible();
});

test("vendor instruction conventions are searchable and inspectable", async ({ page }) => {
  await page.goto("/");
  await openCollection(page, "specifications");

  for (const name of ["copilot-instructions.md", "GEMINI.md", ".clinerules/"]) {
    await search(page, name);
    await expect(page.locator("#specification-grid .project-card h2")).toHaveText(name);
  }

  await search(page, "GEMINI.md");
  await page.getByRole("button", { name: /^View details for / }).click();
  await expect(recordView(page, "spec")).toContainText("Gemini CLI");
  await expect(recordView(page, "spec")).toContainText("Specifications are classified, not scored");
});

test("new protocol layers are searchable and keep their boundaries distinct", async ({ page }) => {
  await page.goto("/");
  await openCollection(page, "specifications");

  for (const name of ["WebMCP", "OASF", "ANP", "AP2", "UCP", "Commerce ACP"]) {
    await search(page, name);
    await expect(page.locator("#specification-grid .project-card h2")).toHaveText(name);
  }

  await search(page, "OASF");
  await page.getByRole("button", { name: /^View details for / }).click();
  await expect(recordView(page, "spec")).toContainText("Metadata schema");
  await expect(recordView(page, "spec")).toContainText("Agent identity and discovery");
});

test("reviewed provider traits appear only in project details", async ({ page }) => {
  await page.goto("/");
  await openCollection(page, "systems");
  await search(page, "Claude Code");
  await page.locator('#project-grid button[data-project="claude-code"]').click();

  await expect(recordView(page, "system")).toContainText("Model provider support");
  await expect(recordView(page, "system")).toContainText("Provider-native");
  await expect(recordView(page, "system")).toContainText("Anthropic");
  // Provider relationship is a record fact, never a filter: the Systems rail,
  // which lists every Systems filter, offers no such group.
  const rail = page.locator("#filter-rail");
  await expect(rail.locator("[data-filter-group]")).not.toHaveCount(0);
  await expect(rail.locator(".filter-group legend", { hasText: "Provider relationship" })).toHaveCount(0);
});

test("inference services combine filters and expose the dedicated service score", async ({ page }) => {
  await page.goto("/");
  await openCollection(page, "inference");
  await expect(page).toHaveURL(/collection=inference/);
  await expect(pressedEntry(page)).toHaveAccessibleName(/^Inference services /);
  await page.reload();
  await expect(pressedEntry(page)).toHaveAccessibleName(/^Inference services /);

  await expect(page.locator("#inference-result-count")).toContainText(
    `${catalogCounts.inferenceServices} services · Inference-service score`,
  );
  await expect(page.locator("#inference-grid .project-card h2").first()).toHaveText("Microsoft Foundry Models");
  await sortControl(page, "inference").selectOption("name");
  await expect(page.locator("#inference-grid .project-card h2").first()).toHaveText("abliteration.ai");
  await sortControl(page, "inference").selectOption("score");
  await search(page, "Bedrock");
  await setFilter(page, "inference", "type", "cloud_model_platform");
  await setFilter(page, "inference", "delivery", "reserved_capacity");
  await setFilter(page, "inference", "modelSource", "customer_supplied");
  await setFilter(page, "inference", "apiStyle", "openai_compatible");
  await expect(page.locator("#inference-grid .project-card h2")).toHaveText("Amazon Bedrock");
  await expect(page.locator("#inference-grid .score-ring")).toHaveText("8.9");

  await page.getByRole("button", { name: /^View details for / }).click();
  await expect(recordView(page, "inference")).toContainText("Service boundary");
  await expect(recordView(page, "inference")).toContainText("Governing terms");
  await expect(recordView(page, "inference")).toContainText("Inference-service score");
  await expect(recordView(page, "inference")).toContainText("Overall");
  await expect(recordView(page, "inference")).toContainText("excludes model quality");
});

test("assistant systems filter, score, and open without agent-only fields", async ({ page }) => {
  await page.goto("/");
  await openCollection(page, "systems");

  await setFilter(page, "systems", "family", "assistant_system");
  await expect(page.locator("#result-count")).toContainText("Assistant-system score");
  await expect(filterControl(page, "systems", "role").locator("option")).toContainText([
    "All roles",
    "General AI assistant",
    "Enterprise work assistant",
    "Multi-model chat client",
  ]);

  await setFilter(page, "systems", "role", "multi_model_chat_client");
  await expect(page.locator("#project-grid .project-card h2")).toHaveText(["Jan", "LibreChat", "NagaAgent", "OpenAgent", "T3 Chat", "Venice.ai"]);
  await page.locator('#project-grid button[data-project="t3-chat"]').click();
  await expect(recordView(page, "system")).toContainText("Assistant-system score");
  await expect(recordView(page, "system")).toContainText("Context & continuity");
  await expect(recordView(page, "system")).toContainText("LicenseRef-Proprietary");
});

test("scores remain hidden across families and visible within the assistant family", async ({ page }) => {
  await page.goto("/");
  await openCollection(page, "systems");

  await expectFilter(page, "systems", "family", "");
  await expect(page.locator("#project-grid .score-ring")).toHaveCount(0);
  await expect(sortControl(page, "systems").locator('option[value="score"]')).toHaveAttribute("disabled", "");

  await setFilter(page, "systems", "family", "assistant_system");
  await expect(page.locator("#result-count")).toContainText(
    `${catalogCounts.projectsInFamily("assistant_system")} projects · Assistant-system score`,
  );
  // The grid paginates, so every card the page actually rendered must carry a ring.
  const assistantCards = page.locator("#project-grid .project-card");
  await expect(assistantCards.first()).toBeVisible();
  await expect(page.locator("#project-grid .score-ring")).toHaveCount(await assistantCards.count());
  await expect(sortControl(page, "systems").locator('option[value="score"]')).not.toHaveAttribute("disabled", "");
});

test("the Memory, Agents, and Assistants chips jump straight into their filtered, scored family", async ({ page }) => {
  await page.goto("/");

  await openFamily(page, "memory_system");
  await expect(page).toHaveURL(/collection=systems/);
  await expect(pressedEntry(page)).toHaveCount(1);
  await expect(pressedEntry(page)).toHaveAccessibleName(/^Systems /);
  await expect(pressedFamily(page)).toHaveAccessibleName(/^Memory /);
  await expect(familyEntry(page, "agent_system")).toHaveAttribute("aria-pressed", "false");
  await expectFilter(page, "systems", "family", "memory_system");
  await expect(page.locator("#project-grid .score-ring").first()).toBeVisible();
  await expect(page.locator("#result-count")).toContainText("Memory-system score");

  await openFamily(page, "agent_system");
  await expect(familyEntry(page, "memory_system")).toHaveAttribute("aria-pressed", "false");
  await expect(pressedFamily(page)).toHaveAccessibleName(/^Agents /);
  await expectFilter(page, "systems", "family", "agent_system");
  await expect(page.locator("#result-count")).toContainText("Agent-system score");

  await openFamily(page, "assistant_system");
  await expect(familyEntry(page, "agent_system")).toHaveAttribute("aria-pressed", "false");
  await expect(pressedFamily(page)).toHaveAccessibleName(/^Assistants /);
  await expectFilter(page, "systems", "family", "assistant_system");
  await expect(page.locator("#result-count")).toContainText("Assistant-system score");
});

test("system comparisons require one family and restore from a shareable URL", async ({ page }) => {
  await page.goto("/");
  await openCollection(page, "systems");
  await expect(page.locator("#project-grid .compare-toggle")).toHaveCount(0);

  await setFilter(page, "systems", "family", "agent_system");
  await search(page, "Kilo Code");
  await page.locator('#project-grid [data-compare-id="kilo-code"]').click();
  await search(page, "Hermes Agent");
  await page.locator('#project-grid [data-compare-id="hermes-agent"]').click();
  await search(page, "");
  await expect(page.locator("#comparison-tray-title")).toHaveText("2 items selected");
  await expect(page.locator("#comparison-tray-items")).toContainText("Kilo Code");
  await expect(page).toHaveURL(/compare=system%3Akilo-code%2Chermes-agent/);

  await page.locator("#comparison-open").click();
  await expect(page.locator("#comparison-dialog")).toBeVisible();
  await expect(page.locator("#comparison-dialog")).toContainText("Agent-system score");
  await expect(page.locator("#comparison-dialog thead")).toContainText("Kilo Code");
  await expect(page.locator("#comparison-dialog thead")).toContainText("Hermes Agent");
  await expect(page.locator("#comparison-dialog")).toContainText("Task Reliability · 20%");
  await page.locator("#comparison-dialog .dialog-close").click();

  await page.reload();
  await expectFilter(page, "systems", "family", "agent_system");
  await expect(page.locator("#comparison-dialog")).toBeVisible();
  await expect(page.locator("#comparison-tray-title")).toHaveText("2 items selected");
  await page.locator("#comparison-dialog .dialog-close").click();
  await openCollection(page, "all");
  await expect(page.locator("#comparison-tray")).toBeHidden();
  await expect(page).not.toHaveURL(/compare=/);
});

test("inference-service comparison uses its dedicated decision context", async ({ page }) => {
  await page.goto("/?collection=inference");
  await page.locator('#inference-grid [data-compare-id="openai-api"]').click();
  await page.locator('#inference-grid [data-compare-id="amazon-bedrock"]').click();
  await page.locator("#comparison-open").click();

  await expect(page.locator("#comparison-dialog")).toContainText("Inference-service score");
  await expect(page.locator("#comparison-dialog")).toContainText("OpenAI API");
  await expect(page.locator("#comparison-dialog")).toContainText("Amazon Bedrock");
  await expect(page.locator("#comparison-dialog")).toContainText("Regional controls");
  await expect(page.locator("#comparison-dialog")).toContainText("excludes model quality");
});

test("comparison URLs reject cross-profile selections", async ({ page }) => {
  await page.goto("/?collection=systems&compare=system:kilo-code,t3-chat");

  await expect(page).not.toHaveURL(/compare=/);
  await expect(page.locator("#comparison-tray")).toBeHidden();
  await expect(page.locator("#comparison-dialog")).toBeHidden();
  await expectFilter(page, "systems", "family", "");
});

test("notable provider assistants are searchable and license-labeled", async ({ page }) => {
  await page.goto("/");
  await openCollection(page, "systems");
  await setFilter(page, "systems", "family", "assistant_system");

  for (const [name, ...licenses] of [
    ["ChatGPT for Financial Services", "LicenseRef-OpenAI-Services-Agreement", "LicenseRef-OpenAI-Financial-Services-Terms"],
    ["Claude", "LicenseRef-Anthropic-Consumer-Terms"],
    ["DeepSeek", "LicenseRef-Proprietary"],
    ["Gemini Apps", "LicenseRef-Proprietary"],
    ["Grok", "LicenseRef-Proprietary"],
    ["Microsoft 365 Copilot", "LicenseRef-Proprietary"],
    ["Microsoft Copilot", "LicenseRef-Proprietary"],
    ["Perplexity", "LicenseRef-Proprietary"],
    ["Z.ai", "LicenseRef-Proprietary"],
  ]) {
    await search(page, name);
    const exactCard = page
      .locator("#project-grid .project-card")
      .filter({ has: page.getByRole("heading", { name, exact: true }) });
    await expect(exactCard).toHaveCount(1);
    await expect(exactCard.locator(".source-badge")).toHaveText("Proprietary");
    await expect(exactCard.locator(".license-badge")).toHaveText(licenses);
  }
});

test("Perplexity assistant, Computer, and API remain distinct directory records", async ({ page }) => {
  await page.goto("/");
  await searchAll(page, "Perplexity");

  // Perplexity is also an organization in this catalog, so Everything lists a lab card
  // beside the systems. The three systems still have to stay distinct from each other,
  // so the distinctness check reads the cards that are not labs.
  await expect(page.locator("#all-directory-grid .lab-card").filter({ has: page.getByRole("heading", { name: "Perplexity", exact: true }) })).toHaveCount(1);
  const systemCards = page.locator("#all-directory-grid .project-card:not(.lab-card)");
  for (const name of ["Perplexity", "Perplexity Computer", "Perplexity API"]) {
    await expect(systemCards.filter({ has: page.getByRole("heading", { name, exact: true }) })).toHaveCount(1);
  }

  const assistantCard = systemCards.filter({ has: page.getByRole("heading", { name: "Perplexity", exact: true }) });
  await expect(assistantCard.locator(".family-label")).toContainText("System · Assistant system");
  await assistantCard.getByRole("button", { name: /^View details for / }).click();
  await expect(recordView(page, "system")).toContainText("Assistant-system score");
  await expect(recordView(page, "system")).toContainText("Multi-provider");
});

test("reviewed named agent additions are searchable", async ({ page }) => {
  await page.goto("/");
  await openCollection(page, "systems");

  for (const name of ["Kilo Code", "Hermes Agent", "Replit Agent", "Cua", "PRAXIST Beta", "Open Grok", "Warp", "Higgsfield Supercomputer"]) {
    await search(page, name);
    // Search is full-text, so another record that names this one — a memory tool
    // listing the agents it supports, say — may match too. The named record must be
    // found; it need not be the only result.
    await expect(page.locator("#project-grid").getByRole("heading", { name, exact: true })).toHaveCount(1);
  }
});

test("finder offers assistant outcomes and preserves the selected role", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Find your fit", exact: true }).click();
  await chooseFinderGoal(page, "model_choice", "portable");

  await expect(page.locator(".finder-results h3").filter({ hasText: /^T3 Chat$/ })).toHaveCount(1);
  await expect(page.locator(".finder-result").filter({ hasText: "T3 Chat" }).locator(".card-monogram")).toHaveText("T");
  await page.getByRole("button", { name: "Browse matches →" }).click();
  await expect(pressedEntry(page)).toHaveCount(1);
  await expect(pressedEntry(page)).toHaveAccessibleName(/^Systems /);
  await expect(pressedFamily(page)).toHaveAccessibleName(/^Assistants /);
  await expect(page).toHaveURL(/collection=systems/);
  await expectFilter(page, "systems", "family", "assistant_system");
  await expectFilter(page, "systems", "role", "multi_model_chat_client");
});

test("finder recommends inference services without crossing score profiles", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Find your fit", exact: true }).click();
  await chooseFinderGoal(page, "route_models", "resilience");

  await expect(page.locator(".finder-results .finder-result")).toHaveCount(3);
  await expect(page.locator(".finder-results .family-label").first()).toHaveText("Routing aggregator");
  await page.locator(".finder-results [data-finder-inference]").first().click();
  await expect(recordView(page, "inference")).toContainText("Inference-service score");
  await closeRecord(page, "inference");

  await page.getByRole("button", { name: "Browse matches →" }).click();
  await expect(pressedEntry(page)).toHaveAccessibleName(/^Inference services /);
  await expect(page).toHaveURL(/collection=inference/);
  await expectFilter(page, "inference", "type", "routing_aggregator");
});

test("the deployment filter reaches vendor-operated systems and reports itself as active", async ({ page }) => {
  await page.goto("/?collection=systems");

  const names = page.locator("#project-grid .project-card h2");
  await search(page, "Devin");
  await expect(names.filter({ hasText: /^Devin$/ })).toHaveCount(1);
  await search(page, "smolagents");
  await expect(names.filter({ hasText: /^smolagents$/ })).toHaveCount(1);

  // The rail cannot choose a value that lists nothing for the query, as
  // managed_cloud lists nothing for smolagents, so it is chosen while browsing.
  await search(page, "");
  await setFilter(page, "systems", "deployment", "managed_cloud");

  await search(page, "Devin");
  await expect(names.filter({ hasText: /^Devin$/ })).toHaveCount(1);
  await search(page, "smolagents");
  await expect(names.filter({ hasText: /^smolagents$/ })).toHaveCount(0);
  await expect(page.locator("#filter-chips .filter-chip:visible")).toHaveCount(1);
});

test("the interface filter separates canvas builders from code libraries", async ({ page }) => {
  await page.goto("/?collection=systems");

  const names = page.locator("#project-grid .project-card h2");
  // The facet is what this test is about, so the page has to be large enough to
  // hold every library-interface system; one page of 96 lists them all.
  await page.locator('#project-pager select[aria-label="Results per page"]').selectOption("96");
  await setFilter(page, "systems", "agentInterface", "library");

  await expect(names.filter({ hasText: /^LangChain$/ })).toHaveCount(1);
  await expect(names.filter({ hasText: /^Devin$/ })).toHaveCount(0);
  await expect(page.locator("#filter-chips .filter-chip:visible")).toHaveCount(1);
});

test("the capability filter reaches the agents that carry a capability", async ({ page }) => {
  await page.goto("/?collection=systems");

  const names = page.locator("#project-grid .project-card h2");
  await setFilter(page, "systems", "capability", "browser_control");

  await expect(names.filter({ hasText: /^Browser Use$/ })).toHaveCount(1);
  await expect(names.filter({ hasText: /^Aider$/ })).toHaveCount(0);
  await expect(page.locator("#filter-chips .filter-chip:visible")).toHaveCount(1);
  await expect(page).toHaveURL(/capability=browser_control/);

  await page.reload();
  await expectFilter(page, "systems", "capability", "browser_control");
  await expect(names.filter({ hasText: /^Browser Use$/ })).toHaveCount(1);
  await expect(names.filter({ hasText: /^Aider$/ })).toHaveCount(0);
});

test("the retrieval filter reaches the systems that carry a retrieval mode", async ({ page }) => {
  await page.goto("/?collection=systems");

  const names = page.locator("#project-grid .project-card h2");
  await setFilter(page, "systems", "retrieval", "graph_traversal");

  await expect(names.filter({ hasText: /^Cognee$/ })).toHaveCount(1);
  await expect(names.filter({ hasText: /^Aider$/ })).toHaveCount(0);
  await expect(page.locator("#filter-chips .filter-chip:visible")).toHaveCount(1);
  await expect(page).toHaveURL(/retrieval=graph_traversal/);

  // A second mode narrows further rather than widening: Cognee records graph
  // traversal but not temporal retrieval.
  await setFilter(page, "systems", "retrieval", "temporal");
  await expect(names.filter({ hasText: /^Graphiti$/ })).toHaveCount(1);
  await expect(names.filter({ hasText: /^Cognee$/ })).toHaveCount(0);

  await page.reload();
  await expectFilter(page, "systems", "retrieval", "temporal");
  await expect(names.filter({ hasText: /^Graphiti$/ })).toHaveCount(1);

  await clearFilters(page, "systems");
  await expectFilter(page, "systems", "retrieval", "");
  await expect(page.locator("#filter-chips .filter-chip:visible")).toHaveCount(0);
});

test("a search term reaches a system by the retrieval mode it carries", async ({ page }) => {
  await page.goto("/?collection=systems");
  await search(page, "temporal retrieval");

  // Temporal retrieval is the narrowest mode in the published catalog, so its
  // matches are one page; the words are the trait id the index holds.
  const names = page.locator("#project-grid .project-card h2");
  await expect(names.filter({ hasText: /^Graphiti$/ })).toHaveCount(1);
  await expect(names.filter({ hasText: /^Aider$/ })).toHaveCount(0);
});

test("directory cards carry product marks with monogram fallbacks", async ({ page }) => {
  await page.goto("/");

  await searchAll(page, "OpenAI API");
  const marked = page.locator("#all-directory-grid .project-card").filter({ hasText: "OpenAI API" }).first();
  await expect(marked.locator(".card-mark svg")).toHaveCount(1);

  await searchAll(page, "Aider");
  const fallback = page.locator("#all-directory-grid .project-card").filter({ hasText: "Aider" }).first();
  await expect(fallback.locator(".card-monogram")).toHaveText("A");
});

test("systems pagination navigates pages, resets on filter change, and applies a new page size", async ({ page }) => {
  await page.goto("/?collection=systems");

  const pagerText = page.locator("#project-pager .pager-nav span");
  const names = page.locator("#project-grid .project-card h2");
  // Page counts follow the published data, so promoting records does not break them.
  const activePages = pageSize => Math.max(1, Math.ceil(catalogCounts.projectsWithStatus("active") / pageSize));
  await expect(pagerText).toHaveText(`Page 1 of ${activePages(24)}`);
  const firstPageFirstName = (await names.first().textContent())?.trim();

  await page.locator("#project-pager [data-pager-next]").click();
  await expect(pagerText).toHaveText(`Page 2 of ${activePages(24)}`);
  await expect(names.first()).not.toHaveText(firstPageFirstName);

  await page.locator("#project-pager [data-pager-prev]").click();
  await expect(pagerText).toHaveText(`Page 1 of ${activePages(24)}`);
  await expect(names.first()).toHaveText(firstPageFirstName);

  await page.locator("#project-pager [data-pager-next]").click();
  await search(page, "Devin");
  await expect(pagerText).toHaveText("Page 1 of 1");

  await search(page, "");
  await page.locator("#project-pager select").selectOption("48");
  await expect(pagerText).toHaveText(`Page 1 of ${activePages(48)}`);
  await page.reload();
  await expect(page.locator("#project-pager select")).toHaveValue("48");
});

test("the agent packs scope filters, opens its own dialog, and never scores or compares", async ({ page }) => {
  await page.goto("/?collection=packs");

  await expect(pressedEntry(page)).toHaveAccessibleName(/^Agent packs /);
  expect(await entryCount(page, "packs")).toBe(catalogCounts.packs + catalogCounts.hostPackSystems);
  await expect(page.locator("#pack-result-count")).toContainText(`${catalogCounts.packs} packs · ${catalogCounts.hostPackSystems} installed systems · Scores hidden`);
  await expect(page.locator("#pack-grid .score-ring")).toHaveCount(0);
  await expect(page.locator("#pack-grid .compare-toggle")).toHaveCount(0);
  await expect(sortControl(page, "packs")).toHaveCount(0);

  await setFilter(page, "packs", "type", "marketplace");
  const names = page.locator("#pack-grid .project-card h2");
  await expect(page.locator('#pack-grid [data-pack="agent-toolkit"]')).toHaveCount(1);
  await expect(page.locator('#pack-grid [data-pack="claude-code-tresor"]')).toHaveCount(0);
  // Pack facets describe packs, not systems: the host-installed systems stay listed.
  await expect(names.filter({ hasText: /^Superpowers$/ })).toHaveCount(1);

  await clearFilters(page, "packs");
  await search(page, "tresor");
  await expect(names).toHaveText(["claude-code-tresor"]);
  await page.locator('#pack-grid [data-pack="claude-code-tresor"]').click();
  await expect(recordView(page, "pack")).toBeVisible();
  await expect(recordView(page, "pack").locator(".eyebrow")).toContainText("Unscored");
  await expect(recordView(page, "pack")).toContainText("What it installs");
  await expect(page).toHaveURL(/record=pack(%3A|:)claude-code-tresor/);

  await page.reload();
  await expect(recordView(page, "pack")).toBeVisible();
  await page.goBack();
  await expect(recordView(page, "pack")).toBeHidden();
});

test("mixed browsing surfaces agent packs without scores or comparison", async ({ page }) => {
  await page.goto("/");
  await searchAll(page, "tresor");
  const card = page.locator('#all-directory-grid .agent-pack-card:has([data-pack="claude-code-tresor"])');
  await expect(card).toHaveCount(1);
  await expect(card.locator(".family-label")).toContainText("Agent pack · Process kit");
  await expect(card.locator(".score-ring")).toHaveCount(0);
  await expect(card.locator(".compare-toggle")).toHaveCount(0);
});

test("a packaging-format link in a pack dialog opens the specification", async ({ page }) => {
  await page.goto("/?record=pack:claude-code-tresor");
  await recordView(page, "pack").locator('[data-open-spec="agent-skills"]').click();
  await expect(recordView(page, "spec")).toBeVisible();
  await expect(recordHeading(page, "spec")).toHaveText("Agent Skills");
  // The pack dialog's queued close event must not strip the successor's record URL.
  await expect(page).toHaveURL(/record=spec(%3A|:)agent-skills/);
  await expect(page).not.toHaveURL(/record=pack/);
});

test("taxonomy documents every pack group", async ({ page }) => {
  await page.goto("/");
  await page.locator(".docs-button").click();
  await page.getByRole("button", { name: "Concepts" }).click();
  for (const group of ["Pack types", "Pack hosts", "Pack install mechanisms"]) {
    await expect(page.locator("#taxonomy-content h2", { hasText: group })).toHaveCount(1);
  }
  await expect(page.locator("#taxonomy-content")).toContainText("Marketplace");
});

test("the packs scope lists scored systems installed as packs inline without scores and opens their system dialog", async ({ page }) => {
  await page.goto("/?collection=packs");
  const cards = page.locator("#pack-grid .project-card h2");
  await expect(cards.filter({ hasText: /^Superpowers$/ })).toHaveCount(1);
  await expect(cards.filter({ hasText: /^agent-toolkit$/ })).toHaveCount(1);
  await expect(page.locator("#pack-grid .score-ring")).toHaveCount(0);
  await expect(page.locator("#pack-grid .compare-toggle")).toHaveCount(0);

  await search(page, "Superpowers");
  await expect(cards).toHaveText(["Superpowers"]);

  await page.locator('#pack-grid [data-project="superpowers"]').click();
  await expect(recordView(page, "system")).toBeVisible();
  await expect(page).toHaveURL(/record=system(%3A|:)superpowers/);
  // Deployment reads in the taxonomy's words, not a humanized identifier.
  await expect(recordView(page, "system")).toContainText("Deployment: Local CLI, Installed into a host agent");
  await expect(recordView(page, "system")).not.toContainText("Host Pack");
});

test("the systems deployment filter reaches systems installed into a host agent", async ({ page }) => {
  await page.goto("/?collection=systems");
  await setFilter(page, "systems", "deployment", "host_pack");
  const names = page.locator("#project-grid .project-card h2");
  await expect(names.filter({ hasText: /^Superpowers$/ })).toHaveCount(1);
});

test("every family chip counts exactly the systems it lists", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  // Memory goes first, so Systems has a family to clear.
  const steps = [["family", "memory_system"], ["collection", "systems"], ["family", "agent_system"], ["family", "assistant_system"]];
  for (const [kind, id] of steps) {
    const entry = kind === "family" ? familyEntry(page, id) : collectionEntry(page, id);
    const count = kind === "family" ? await familyCount(page, id) : await entryCount(page, id);
    await entry.click();
    await expect(page.locator("#result-count")).toContainText(new RegExp(`^${count} projects?\\b`));
    await expect(pressedEntry(page)).toHaveCount(1);
    await expect(entry).toHaveAttribute("aria-pressed", "true");
  }
});

test("the Systems chip lists every active system after a Finder handoff", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // Straight from the handoff, and by way of All, which keeps the family.
  for (const via of [[], ["All"]]) {
    await page.goto("/?view=finder");
    await finderHandoff(page, "coding");
    for (const name of via) await openCollection(page, name.toLowerCase());
    const systems = collectionEntry(page, "systems");
    const count = await entryCount(page, "systems");
    await systems.click();
    await expect(page.locator("#result-count")).toHaveText(`${count} projects · Scores hidden across families`);
    await expect(pressedEntry(page)).toHaveCount(1);
    await expect(systems).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#finder-roles-chip")).toBeHidden();
  }
});
