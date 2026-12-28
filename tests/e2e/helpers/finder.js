// Desktop presents all jobs at once. Phones start with their directions closed.
const { expect } = require("@playwright/test");

async function revealFinderGoal(page, goal) {
  const tile = page.locator(`[data-finder-goal="${goal}"]`);
  await tile.waitFor({ state: "attached" });
  const toggle = page.locator(".finder-group").filter({ has: tile }).locator(".finder-disclosure");
  if (await toggle.isVisible() && await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
  return tile;
}

// Chooses a job and waits for its three reviewed matches. `priority` defaults
// to balanced, the profile's own overall score, which is what a bare goal URL
// restores.
const chooseFinderGoal = async (page, goal = "coding", priority = "balanced") => {
  const tile = await revealFinderGoal(page, goal);
  await tile.click();
  await expect(page.locator(".finder-result")).toHaveCount(3);
  if (priority !== "balanced") await rankFinderBy(page, priority);
  return page.locator(".finder-result");
};

async function rankFinderBy(page, priority) {
  const picker = page.locator("#finder-rank");
  if (await picker.isVisible()) await picker.selectOption(priority);
  else await page.locator(`[data-finder-priority="${priority}"]`).click();
}

// Chooses a job and hands off to the results the goal maps to, which is how a
// spec that asserts on the Directory's Finder chip gets there.
const finderHandoff = async (page, goal, priority = "balanced") => {
  await chooseFinderGoal(page, goal, priority);
  await page.locator("[data-finder-directory]").click();
  await expect(page.locator("#finder-roles-chip")).toBeVisible();
};

module.exports = { chooseFinderGoal, finderHandoff, rankFinderBy, revealFinderGoal };
