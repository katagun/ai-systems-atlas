// Keep an intermediate state observable until the test has exercised it.
async function hold(page, pattern) {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route(pattern, async route => {
    await gate;
    await route.continue();
  });
  return release;
}

module.exports = { hold };
