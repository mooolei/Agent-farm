// Exercise the exact offline entry point from the downloadable archive.
const { launch, base, mockFarm } = require('./ui.cjs');
const { pathToFileURL } = require('node:url');
const { join } = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 804 }, locale: 'zh-CN' });
    const unexpected = [];
    page.on('pageerror', (error) => unexpected.push(error.message));
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (
        url.protocol !== 'file:' &&
        (url.origin !== new URL(base).origin || url.pathname === '/api/snapshot')
      ) {
        unexpected.push(url.pathname);
      }
    });
    const click = (selector) => page.locator(selector).first().click();
    const state = () => page.getAttribute('.person.selected', 'data-status');
    const rename = async (name) => {
      await click('h3 button');
      await page.fill('#alias', name);
      await click('#save');
    };
    page.setDefaultTimeout(9500);
    await page.goto(pathToFileURL(join(__dirname, '..', 'web', 'index.html')).href);
    await page.waitForSelector('#health.demo');
    assert.equal(await state(), 'wait');
    assert.equal(await page.locator('.person[data-status=idle]').count(), 2);
    await click('[data-sample=approve]');
    assert.equal(await state(), 'work');
    assert.match(await page.innerText('#details'), /缩略图/);
    await page.waitForSelector('[data-sample=reset]', { timeout: 14000 });
    assert.equal(await state(), 'idle');
    assert.equal(await page.locator('.person[data-status=idle]').count(), 3);
    await click('[data-sample=reset]');
    assert.equal(await state(), 'wait');
    const view = { showNames: true };
    await mockFarm(page, view);
    await page.goto(base + '?demo');
    await page.waitForSelector('#health.demo');
    await rename('演示队长');
    await page.reload();
    await page.waitForSelector('#health.demo');
    assert.equal(await page.innerText('h3'), '演示队长');
    assert.deepEqual(unexpected, []);
    console.log(
      'PASS file and HTTP demo, no API or external requests, wait → work → idle → replay',
    );

    // Change the server mode while the browser has saved labels for this origin.
    page.removeAllListeners('request');
    await page.goto(base);
    await page.waitForSelector('#health.ok');
    await rename('可见原名的队长');
    await click('h3 button');
    await page.fill('#proj', '客户目录');
    await click('#save');
    await page.reload();
    await page.waitForSelector('#health.ok');
    assert.match(await page.innerText('#details'), /客户目录/);
    view.showNames = false;
    await Promise.all([
      page.waitForEvent('load'),
      page
        .evaluate(() => refresh())
        .catch((e) => {
          if (!e.message.includes('Execution context was destroyed')) throw e;
        }),
    ]);
    await page.waitForSelector('#health.ok');
    assert.equal(await page.innerText('h3'), 'Codex-01');
    assert.match(await page.innerText('#details'), /标题已隐藏/);
    assert.doesNotMatch(await page.content(), /可见原名的队长|客户目录|演示队长/);
    await rename('匿名农夫');
    await page.goto(base + '?demo');
    await page.waitForSelector('#health.demo');
    assert.equal(await page.innerText('h3'), '演示队长');
    assert.deepEqual(unexpected, []);
    console.log('PASS demo, named and anonymous views keep separate browser data');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
