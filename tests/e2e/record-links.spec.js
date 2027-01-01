const { test, expect } = require("@playwright/test");
const { pressedEntry, viewTab } = require("./helpers/landing");
const { hold } = require("./helpers/requests");
const { closeRecord, expectFilter, recordHeading, recordView, search } = require("./helpers/results");

test("opening a record writes a shareable URL, survives reload, and closes on back", async ({ page }) => {
  await page.goto("/?collection=systems");
  await search(page, "Kilo Code");
  await page.locator('#project-grid [data-project="kilo-code"]').click();

  await expect(recordHeading(page, "system")).toHaveText("Kilo Code");
  await expect(page).toHaveURL(/record=system%3Akilo-code|record=system:kilo-code/);
  await expect(recordView(page, "system").locator("[data-copy-record-link]")).toBeVisible();

  await page.reload();
  await expect(recordView(page, "system")).toBeVisible();
  await expect(recordHeading(page, "system")).toHaveText("Kilo Code");
  await expectFilter(page, "systems", "family", "");

  await page.goBack();
  await expect(recordView(page, "system")).toBeHidden();
  await expect(page).not.toHaveURL(/record=/);
  await expect(page).toHaveURL(/collection=systems/);
});

test("the system record pairs exact scores with both sides of its review", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?collection=systems&record=system:aider");
  const view = recordView(page, "system");
  const scores = view.locator(".score-table");
  await expect(scores.locator("span").first()).toBeVisible();
  await expect(scores.getByText("Overall")).toBeInViewport();
  const strengths = view.getByRole("heading", { name: "Strengths" });
  const weaknesses = view.getByRole("heading", { name: "Weaknesses" });
  await expect(weaknesses).toBeInViewport();
  expect((await weaknesses.boundingBox()).x).toBe((await strengths.boundingBox()).x);
  const bars = await scores.locator("td span").evaluateAll(items => items.map(bar => ({
    percent: parseFloat(bar.style.getPropertyValue("--score")),
    score: Number(bar.parentElement.textContent),
  })));
  expect(bars.length).toBe(await scores.locator("tr").count() - 1);
  for (const bar of bars) expect(bar.percent).toBeCloseTo(bar.score * 10);
  await page.setViewportSize({ width: 320, height: 667 });
  expect(await view.locator(".dialog-body").evaluate(body => body.scrollWidth - body.clientWidth)).toBe(0);
  expect((await weaknesses.boundingBox()).y).toBeGreaterThan((await strengths.boundingBox()).y);
});

for (const [kind, id, profileKey] of [
  ["inference", "openai-api", "inference_service_score_profile"],
  ["runtime", "ollama", "local_runtime_score_profile"],
]) {
  test(`${kind} keeps its scope, score, weights and evidence readable across widths`, async ({ page }) => {
    const profile = require("../../web/taxonomy.json")[profileKey];
    const { score } = require(`../../web/app/detail/${kind}/${id}.json`);
    const release = await hold(page, `**/app/detail/${kind}/${id}.json*`);
    await page.goto(`/?record=${kind}:${id}`);
    const view = recordView(page, kind);
    const summary = view.locator(".operational-summary");
    const table = view.getByRole("table", { name: profile.name, exact: true });
    await expect(summary.locator("b")).toHaveText(profile.name);
    await expect(summary.locator("strong")).toHaveText(`${score.overall} / 10`);
    await expect(table.locator("td:last-child").first()).toHaveText("—");
    release();
    await expect(table.locator("td:last-child")).toHaveText([
      ...profile.dimensions.map(d => String(score[d.id])), String(score.overall),
    ]);
    await expect(table.locator("small")).toHaveText(profile.dimensions.map(d => `${Math.round(d.weight * 100)}%`));
    const evidence = view.locator(".detail-terms");
    await expect(evidence.getByRole("link").first()).toBeVisible();
    for (const width of [1280, 375, 320]) {
      await page.setViewportSize({ width, height: 740 });
      await page.evaluate(() => document.fonts.ready);
      const name = await summary.locator("b").boundingBox();
      const number = await summary.locator("strong").boundingBox();
      expect(number.x).toBeGreaterThan(name.x + name.width);
      const edges = await table.locator("small").evaluateAll(items => items.map(item => item.getBoundingClientRect().right));
      expect(Math.max(...edges) - Math.min(...edges)).toBeLessThan(1);
      const lines = await evidence.locator("a, .evidence-date").evaluateAll(items => items.map(item => {
        const range = document.createRange();
        range.selectNodeContents(item);
        return range.getClientRects().length;
      }));
      expect(lines.every(count => count === 1)).toBe(true);
      expect(await view.locator(".dialog-body").evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    }
  });
}

test("robot and lab disclosures keep the exact notice, pending status and focus through detail loading", async ({ page }) => {
  const review = "Reviewed by automation under ADR 055 with human spot-checks; verify against the cited evidence.";
  for (const [kind, id, notice, label] of [
    ["robot", "agibot-a2", `Evidence refreshed by automation under ADR 055. Human spot-check pending. ${review}`, "Human spot-check pending"],
    ["lab", "lab-xai", `Framework citation refreshed by automation under ADR 055. Human spot-check pending. ${review}`, "Human spot-check pending"],
    ["lab", "lab-openai", "Reviewed and double-checked by automation under ADR 058. Verify against the cited evidence.", "Automated review · ADR 058"],
  ]) {
    const collection = `${kind}s`;
    const { name } = require(`../../web/app/${collection}.json`)[collection].find(row => row.id === id);
    const detail = require(`../../web/app/detail/${kind}/${id}.json`);
    const description = `A description for ${name}.`;
    // Pin the notice being exercised even if a later review replaces it.
    await page.route(`**/app/${collection}.json*`, async route => {
      const response = await route.fetch();
      const payload = await response.json();
      payload[collection].find(row => row.id === id).description = `${description} ${notice}`;
      await route.fulfill({ response, json: payload });
    });
    const release = await hold(page, `**/app/detail/${kind}/${id}.json*`);
    await page.goto(`/?collection=${collection}&q=${encodeURIComponent(name)}`);
    const card = page.locator(`#${kind}-grid article:has([data-${kind}="${id}"])`);
    const toggle = card.locator(".card-review summary");
    await expect(card.locator(":scope > p")).toHaveText(description);
    await expect(toggle).toHaveAccessibleName(`${label} for ${name}`);
    const url = page.url();
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 720 });
      await toggle.click();
      await expect(card.locator(".card-review p")).toHaveText(notice);
      await expect(card.locator(".card-review p")).toBeVisible();
      await expect(page.locator("dialog[open]")).toHaveCount(0);
      expect(page.url()).toBe(url);
      expect(await card.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      await toggle.press("Space");
    }
    await card.locator(".card-open").click();
    const view = recordView(page, kind);
    const summary = view.locator(".card-review summary");
    await summary.press("Enter");
    release();
    await expect(view).toContainText(kind === "robot" ? detail.terms_note : detail.organization_note);
    await expect(summary).toBeFocused();
    await expect(view.locator(".card-review p")).toBeVisible();
    await expect(view.locator(".card-review p")).toHaveText(notice);
  }
});

test("the system summary includes disclosures recorded only on the boundary or directory description", async ({ page }) => {
  const { projects } = require("../../directory/projects.json");
  for (const [id, field] of [["watsonx-orchestrate", "current_repo_note"], ["botpress-cloud", "description"]]) {
    const project = projects.find(item => item.id === id);
    const notice = project[field].slice(project[field].indexOf("Reviewed by automation"));
    await page.goto(`/?record=system:${id}`);
    const dialog = recordView(page, "system");
    const boundary = dialog.locator(".system-boundary p");
    await expect(boundary).toHaveText(project.current_repo_note.replace(notice, "").trim());
    await dialog.locator(".system-summary .card-review summary").click();
    await expect(dialog.locator(".card-review p")).toHaveText(notice);
    await expect(dialog.locator(".system-summary > p").last()).toHaveText(project.why_it_matters);
  }
});

test("the system summary preserves its full review and focus when license evidence arrives", async ({ page }) => {
  const system = require("../../web/app/systems.json").systems.find(row => row.id === "claude-code");
  const detail = require("../../web/app/detail/system/claude-code.json");
  const release = await hold(page, "**/license-evidence.json*");
  await page.goto("/?record=system:claude-code");
  const dialog = recordView(page, "system");
  const summary = dialog.locator(".system-summary");
  await expect(summary.locator("dt")).toHaveText(["Agent-system score", "Source model", "Local-first"]);
  await expect(summary.locator("dd")).toHaveText([`${system.score.overall} / 10`, "Proprietary", "Yes"]);
  const terms = dialog.locator(".detail-terms");
  await expect(terms.locator("li")).toHaveText(system.licenses);
  const toggle = summary.locator(".card-review summary");
  await toggle.press("Enter");
  release();
  await expect(terms.locator(".license-evidence summary")).toBeVisible();
  await expect(toggle).toBeFocused();
  await expect(summary.locator(".card-review p")).toBeVisible();
  expect((await summary.locator("p:not(.eyebrow)").allTextContents()).join(" ")).toBe(detail.why_it_matters);
  await expect(terms.locator("li")).toHaveCount(system.licenses.length);
  for (const width of [1280, 375, 320]) {
    await page.setViewportSize({ width, height: 720 });
    await page.evaluate(() => document.fonts.ready);
    const rows = await summary.locator("dd").evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
    expect(new Set(rows).size).toBe(1);
    expect(await dialog.locator(".dialog-body").evaluate(body => body.scrollWidth - body.clientWidth)).toBe(0);
  }
});

test("the record name and actions stay visible while reading evidence on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const release = await hold(page, "**/app/detail/system/claude-code.json*");
  await page.goto("/?record=system:claude-code");
  const view = recordView(page, "system");
  await expect(view).toHaveAccessibleName("Claude Code");
  const evidence = view.locator(".license-evidence");
  await evidence.locator("summary").click();
  const source = evidence.getByRole("link").first();
  await source.focus();
  release();
  await expect(view).toContainText("Product boundary");
  await expect(source).toBeFocused();
  await view.locator(".dialog-body").evaluate(body => { body.scrollTop = body.scrollHeight; });
  await expect(recordHeading(page, "system")).toBeInViewport();
  await expect(view.getByRole("button", { name: "Copy link" })).toBeInViewport();
  await expect(view.getByRole("button", { name: "Close", exact: true })).toBeInViewport();
});

test("the section menu tracks late headings and moves focus without adding history", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const release = await hold(page, "**/app/detail/system/claude-code.json*");
  await page.goto("/?record=system:claude-code");
  const view = recordView(page, "system");
  const trigger = view.locator("#record-sections summary");
  const nav = view.getByRole("navigation", { name: "Jump to a record section" });
  await trigger.press("Enter");
  const url = page.url();
  const historyLength = await page.evaluate(() => history.length);
  const target = nav.getByRole("button", { name: "Weaknesses" });
  await target.focus();
  release();
  await expect(nav.getByRole("button", { name: "Product boundary" })).toBeVisible();
  await expect(target).toBeFocused();
  await target.press("Enter");
  const heading = view.getByRole("heading", { name: "Weaknesses" });
  await expect(nav).toBeHidden();
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(trigger).toBeInViewport();
  await trigger.press("Enter");
  await expect(nav).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(nav).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(page.url()).toBe(url);
  expect(await page.evaluate(() => history.length)).toBe(historyLength);
  await page.keyboard.press("Escape");
  await expect(view).toBeHidden();
});

for (const width of [320, 1280]) {
  test(`a two-way comparison pins both names and filters matching factors at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await page.goto("/?collection=systems&family=agent_system&compare=system:aider,claude-code");
    const view = page.getByRole("dialog", { name: "Compare 2 choices" });
    const table = view.getByRole("table");
    const shared = table.getByRole("rowheader", { name: "Primary role" });
    await expect(shared).toBeVisible();
    const url = page.url();
    const all = view.getByRole("radio", { name: "All factors" });
    const diff = view.getByRole("radio", { name: "Differences only" });
    await all.press("ArrowRight");
    await expect(diff).toBeChecked();
    await expect(shared).toBeHidden();
    const score = table.getByRole("row").filter({ hasText: "Task Reliability" });
    await expect(score).toBeVisible();
    for (const cell of await score.getByRole("cell").all()) {
      const value = parseFloat(await cell.innerText());
      expect(await cell.locator('span[aria-hidden="true"]').evaluate(bar => parseFloat(bar.style.getPropertyValue("--score")))).toBeCloseTo(value * 10);
    }
    await all.check();
    await expect(shared).toBeVisible();
    const overflow = await view.locator(".dialog-body").evaluate(body => {
      body.scrollTop = body.scrollHeight;
      return body.scrollWidth - body.clientWidth;
    });
    expect(overflow).toBe(0);
    for (const name of ["Aider", "Claude Code"]) {
      await expect(table.getByRole("columnheader", { name })).toBeInViewport();
    }
    expect(page.url()).toBe(url);
  });
}

test("a narrow phone comparison names each score and aligns all four values in one column", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/?collection=systems&family=agent_system&compare=system:aider,claude-code,cline,kilo-code");
  const view = page.getByRole("dialog", { name: "Compare 4 choices" });
  const row = view.getByRole("row").filter({ hasText: "Overall score" });
  await expect(row).toBeVisible();
  const values = await row.getByRole("cell").evaluateAll(cells => cells.map(cell => ({
    label: getComputedStyle(cell, "::before").content,
    score: cell.querySelector(".comparison-number").getBoundingClientRect(),
  })));
  expect(values).toHaveLength(4);
  for (const [index, name] of ["Aider", "Claude Code", "Cline", "Kilo Code"].entries()) {
    expect(values[index].label).toContain(name);
    expect(values[index].score.right).toBeCloseTo(values[0].score.right, 0);
    if (index) expect(values[index].score.top).toBeGreaterThan(values[index - 1].score.bottom);
  }
  expect(await view.locator(".dialog-body").evaluate(body => body.scrollWidth - body.clientWidth)).toBe(0);
});

test("closing a record dialog removes the record parameter", async ({ page }) => {
  await page.goto("/?record=inference:openai-api");

  await expect(recordView(page, "inference")).toBeVisible();
  await expect(recordHeading(page, "inference")).toHaveText("OpenAI API");
  await closeRecord(page, "inference");
  await expect(recordView(page, "inference")).toBeHidden();
  await expect(page).not.toHaveURL(/record=/);
});

test("a specification record URL opens the Specifications view and its dialog", async ({ page }) => {
  await page.goto("/?record=spec:mcp");

  await expect(recordView(page, "spec")).toBeVisible();
  await expect(recordHeading(page, "spec")).toHaveText("Model Context Protocol");
  await closeRecord(page, "spec");
  await expect(viewTab(page, "directory")).toHaveClass(/is-active/);
  await expect(page.locator("#specifications-directory-panel")).not.toHaveAttribute("hidden");
});

test("a local runtime record URL opens inside the runtimes scope", async ({ page }) => {
  await page.goto("/?collection=runtimes&record=runtime:ollama");

  await expect(recordHeading(page, "runtime")).toHaveText("Ollama");
  await closeRecord(page, "runtime");
  await expect(pressedEntry(page)).toHaveAccessibleName(/^Local runtimes /);
  await expect(page).toHaveURL(/collection=runtimes/);
});

test("a model record URL opens the Models view and keeps its distinct boundary", async ({ page }) => {
  await page.goto("/?record=model:model-alibaba-qwen2-5-coder-0-5b");

  await expect(recordHeading(page, "model")).toHaveText("Qwen2.5-Coder-0.5B");
  await expect(recordView(page, "model")).toContainText("Model boundary");
  await closeRecord(page, "model");
  await expect(viewTab(page, "directory")).toHaveClass(/is-active/);
  await expect(page.locator("#models-directory-panel")).not.toHaveAttribute("hidden");
});

test("following a successor link updates the record URL", async ({ page }) => {
  await page.goto("/?record=system:autogen");

  await expect(recordHeading(page, "system")).toHaveText("AutoGen");
  await recordView(page, "system").locator("[data-successor]").click();
  await expect(recordHeading(page, "system")).toHaveText("Microsoft Agent Framework");
  await expect(page).toHaveURL(/record=system%3Amicrosoft-agent-framework|record=system:microsoft-agent-framework/);
});

test("a system dialog shows its product boundary note and related records", async ({ page }) => {
  await page.goto("/?record=system:autogen");

  const view = recordView(page, "system");
  await expect(view).toContainText("Product boundary");
  await expect(view).toContainText("Related in");
  const first = view.locator("[data-open-project]").first();
  const name = await first.innerText();
  await first.click();
  await expect(recordHeading(page, "system")).toHaveText(name);
  await expect(page).toHaveURL(/record=system%3A|record=system:/);
});

test("a successor record names its predecessor", async ({ page }) => {
  await page.goto("/?record=system:microsoft-agent-framework");

  const view = recordView(page, "system");
  await expect(view).toContainText("Superseded predecessor");
  await view.locator("[data-open-project]", { hasText: "AutoGen" }).click();
  await expect(recordHeading(page, "system")).toHaveText("AutoGen");
});

test("a system dialog links more records from the same lab", async ({ page }) => {
  await page.goto("/?record=system:autogen");

  await expect(recordView(page, "system")).toContainText("More from Microsoft");
});

test("unknown, malformed, and inherited-property record URLs are discarded without errors", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));

  for (const raw of ["system:no-such-record", "constructor:ollama", "__proto__:x", "ollama", "runtime:", "spec:kilo-code"]) {
    await page.goto(`/?record=${raw}`);
    // A known kind names its collection even when the id is unknown, so the
    // page settles in that collection's results, or in All's.
    await expect(pressedEntry(page)).toHaveCount(1);
    await expect(page).not.toHaveURL(/record=/);
    for (const kind of ["system", "spec", "inference", "runtime", "model"]) {
      await expect(recordView(page, kind)).toBeHidden();
    }
  }

  expect(errors).toEqual([]);
});
