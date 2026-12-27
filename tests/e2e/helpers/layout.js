const { expect } = require("@playwright/test");

// Measure the full set in one frame, even as the role map grows.
async function expectTouchTargets(locator, viewportWidth) {
  const targets = await locator.evaluateAll(items => items.map(item => {
    const { width, height } = item.getBoundingClientRect();
    return { name: item.dataset.element || item.textContent.trim(), width, height };
  }));
  expect(targets.length).toBeGreaterThan(0);
  const small = targets.filter(target => target.width < 44 || target.height < 44);
  expect(small, `Undersized touch targets at ${viewportWidth}px`).toEqual([]);
}

module.exports = { expectTouchTargets };
