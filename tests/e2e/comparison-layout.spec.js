const { test, expect } = require("@playwright/test");

const factor = (table, name) => table.getByRole("row").filter({
  has: table.page().getByRole("rowheader", { name, exact: true }),
});

for (const count of [3, 4]) {
  test(`phone comparison aligns ${count} choices and shares repeated answers without losing cells`, async ({ page }) => {
    const choices = ["claude-code", "warp", "cline", "aider"].slice(0, count);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/?compare=system:" + choices.join(","));
    const dialog = page.getByRole("dialog", { name: `Compare ${count} choices` });
    const table = dialog.getByRole("table");
    const scores = factor(table, "Overall score").getByRole("cell");
    await expect(scores).toHaveCount(count);
    const url = page.url();
    const labels = await scores.evaluateAll(cells => cells.map(cell => getComputedStyle(cell, "::before").content));
    for (const [index, name] of ["Claude Code", "Warp", "Cline", "Aider"].slice(0, count).entries()) {
      await expect(table.getByRole("columnheader").nth(index + 1)).toHaveAccessibleName(name);
      expect(labels[index]).toContain(name);
    }
    const bars = await scores.locator(".comparison-bar").evaluateAll(items => items.map(item => item.getBoundingClientRect()));
    expect(bars[0].width).toBeGreaterThan(0);
    bars.slice(1).forEach((bar, index) => {
      expect(bar.x).toBe(bars[0].x);
      expect(bar.width).toBe(bars[0].width);
      expect(bar.y).toBeGreaterThan(bars[index].bottom);
    });
    const shared = factor(table, "Primary role");
    await expect(shared.getByRole("cell")).toHaveCount(count);
    expect(await shared.evaluate(row => getComputedStyle(row, "::after").content)).toContain(`All ${count}`);
    const visibleAnswers = () => shared.getByRole("cell").evaluateAll(cells =>
      cells.filter(cell => getComputedStyle(cell).clipPath === "none").length);
    expect(await visibleAnswers()).toBe(1);
    if (count === 3) {
      await expect(table.getByRole("row").filter({ hasText: "Task Reliability" })).toBeInViewport({ ratio: 1 });
    }
    await dialog.getByRole("radio", { name: "Differences only" }).check();
    await expect(shared).toBeHidden();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(shared).toBeHidden();
    await dialog.getByRole("radio", { name: "All factors" }).check();
    expect(await visibleAnswers()).toBe(count);
    const note = await dialog.locator(".comparison-heading").boundingBox();
    const filter = await dialog.getByRole("radiogroup").boundingBox();
    expect(filter.y).toBeLessThan(note.y + note.height);
    const edges = await table.locator("th small").evaluateAll(weights => weights.map(weight => weight.getBoundingClientRect().right));
    expect(edges.length).toBeGreaterThan(1);
    expect(Math.max(...edges) - Math.min(...edges)).toBeLessThan(1);
    expect(page.url()).toBe(url);
  });
}

test("comparison prose reflows when the screen narrows, with scores and selection intact", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/?collection=systems&family=agent_system&compare=system:aider,claude-code");
  const dialog = page.getByRole("dialog", { name: "Compare 2 choices" });
  const table = dialog.getByRole("table");
  const strengths = factor(table, "Strengths");
  await expect(strengths.getByRole("list")).toHaveCount(2);
  await expect(factor(table, "Licenses / terms").getByRole("list")).toHaveCount(2);
  await expect(factor(table, "Watchouts").getByRole("list")).toHaveCount(2);
  const labels = strengths.locator(".comparison-choice");
  await expect(labels.first()).toBeHidden();
  const widths = await table.getByRole("columnheader").evaluateAll(cells => cells.map(cell => cell.offsetWidth));
  expect(widths[0]).toBeLessThan(widths[1]);
  expect(Math.abs(widths[1] - widths[2])).toBeLessThanOrEqual(1);
  const url = page.url();
  await dialog.getByRole("radio", { name: "Differences only" }).check();
  await page.setViewportSize({ width: 375, height: 667 });
  await expect(labels.first()).toBeVisible();
  await expect(labels.first()).toContainText("Aider");
  await expect(labels.last()).toContainText("Claude Code");
  await expect(dialog.getByRole("radio", { name: "Differences only" })).toBeChecked();
  await expect(factor(table, "Primary role")).toBeHidden();
  const scores = factor(table, "Overall score").getByRole("cell");
  await expect(scores).toHaveCount(2);
  expect(await scores.evaluateAll(cells => cells[0].offsetTop === cells[1].offsetTop)).toBe(true);
  expect(page.url()).toBe(url);
});

for (const [query, name, count] of [
  ["system:aider,claude-code,cline,kilo-code", "Watchouts", 4],
  ["runtime:ollama,vllm,llama-cpp", "Hardware requirements", 3],
  ["model:model-anthropic-claude-sonnet-4-6,model-alibaba-qwen3-235b-a22b-instruct-2507", "Licenses", 2],
  ["inference:openrouter,openai-api", "Regional controls", 2],
]) {
  test(`phone comparisons give each choice a full labeled row for ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 680 });
    await page.goto("/?compare=" + query);
    const dialog = page.getByRole("dialog", { name: `Compare ${count} choices` });
    const table = dialog.getByRole("table");
    const row = factor(table, name);
    await expect(row.locator(".comparison-choice:visible")).toHaveCount(count);
    const widths = await row.getByRole("cell").evaluateAll(cells => cells.map(cell => cell.offsetWidth));
    expect(widths).toEqual(Array(count).fill(await table.evaluate(node => node.offsetWidth)));
    await expect(factor(table, "Strengths").getByRole("list")).toHaveCount(count);
    expect(await dialog.locator(".dialog-body").evaluate(body => body.scrollWidth - body.clientWidth)).toBe(0);
    if (count > 2) {
      await page.setViewportSize({ width: 768, height: 740 });
      const tops = await row.getByRole("cell").evaluateAll(cells => cells.map(cell => cell.offsetTop));
      expect(tops[0]).toBe(tops[1]);
      expect(tops[2]).toBeGreaterThan(tops[1]);
      await expect(row.locator(".comparison-choice:visible")).toHaveCount(count);
    }
  });
}
