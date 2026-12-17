const { launch, base, out, mockFarm } = require('./ui.cjs');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const rankOut = path.join(out, 'rank');
fs.mkdirSync(rankOut, { recursive: true });
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, locale: 'zh-CN' });
    page.setDefaultTimeout(5500);
    await mockFarm(page);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const click = (s) => page.locator(s).first().click();
    const capture = (name) =>
      page.locator('#modal').screenshot({ path: path.join(rankOut, name + '.png') });
    const open = () => click('[data-panel="rank"]');
    const close = () => click('#dismiss');
    await page.goto(base);
    await page.waitForSelector('#health.ok, #health.warn');
    await open();
    await capture('first');
    const tabs = page.locator('#content [data-rank]');
    const state = async () => ({
      tabs: await tabs.count(),
      rows: await page.locator('.leaders li').count(),
      text: (await page.innerText('#content')).slice(0, 60),
    });
    console.log('first', await state());
    assert.equal(await tabs.count(), 7);
    await close();
    await open();
    await capture('second');
    console.log('reopened', await state());
    assert.equal(await tabs.count(), 7, 'Reopening the board should keep all tabs visible');
    for (const category of ['work', 'late', 'idle', 'done', 'tokens', 'whip', 'food']) {
      await click('[data-rank="' + category + '"]');
      const before = await state();
      await close();
      await click('[data-panel="settings"]');
      await close();
      await open();
      const after = await state();
      console.log(category, before.rows, after.rows);
      assert.equal(after.tabs, 7);
      assert.equal(await page.locator('[data-rank].active').getAttribute('data-rank'), category);
      assert(await page.locator('.leaders li, #content .empty').count());
    }
    await close();
    await click('#health');
    await close();
    await click('#health');
    assert((await page.innerText('#content')).includes('本机连接正常'));
    await close();
    await open();
    await click('[data-rank="work"]');
    await page.setViewportSize({ width: 390, height: 844 });
    await close();
    await open();
    await capture('phone');
    assert.equal(await tabs.count(), 7);
    assert.equal(
      await page.locator('.leaders li').count(),
      await page.evaluate(() => Math.min(10, model.ranks.filter((r) => r.work > 0).length)),
    );
    const refresh = await page.waitForResponse('**/api/snapshot', { timeout: 9000 });
    assert.ok(refresh.ok());
    assert.equal(await tabs.count(), 7);
    assert.equal(await page.evaluate(() => panel), 'rank');
    await page.keyboard.press('Escape');
    await open();
    assert.equal(await tabs.count(), 7);
    await close();
    // Open on a phone with a stable empty snapshot, then update it while the dialog stays open.
    let ranks = [];
    await page.route('**/api/snapshot', (route) =>
      route.fulfill({
        json: {
          members: [],
          resources: {},
          warnings: [],
          ts: Date.now() / 1000,
          ranks,
        },
      }),
    );
    await page.reload();
    await page.waitForSelector('#health.ok');
    await open();
    await close();
    await open();
    assert.equal(await page.innerText('#content .empty'), '今天还没有可统计的记录');
    await page.evaluate(() => {
      document.getElementById('dismiss').click();
      document.querySelector('[data-panel="rank"]').click();
    });
    ranks = [
      { id: 'a', name: 'A', work: 60 },
      { id: 'b', name: 'B', work: 120 },
    ];
    await page.waitForSelector('.leaders li', { timeout: 9000 });
    assert.deepEqual(await page.locator('.leaders strong').allTextContents(), ['B', 'A']);
    assert.equal(await page.locator('#content .empty').count(), 0);
    console.log('PASS mobile reopen, Escape, empty snapshot, rapid reopen and live update');
    await close();
    assert.deepEqual(errors, []);
    console.log('PASS');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
