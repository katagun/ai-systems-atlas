const { test, expect } = require("@playwright/test");

const factor = (table, name) => table.getByRole("row").filter({
  has: table.page().getByRole("rowheader", { name, exact: true }),
});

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
