// Confirm the live event calendar, optional module boundaries and a neutral installation.
const assert = require('node:assert/strict');
const market = require('./market.cjs');
market(async ({ open, control, shot }) => {
  const page = await open('shared');
  const until = async (predicate, value) => {
    for (let tries = 0; tries < 120; tries++) {
      if (await page.evaluate(predicate, value)) return;
      await page.waitForTimeout(50);
    }
    throw Error('Timed out observing ' + predicate);
  };
  const sync = async () => {
    await page.evaluate(async () => {
      await refresh();
      await garden.refresh();
    });
    await until(() => garden.ready());
  };
  await page.waitForSelector('#farmToggle');
  assert.equal(await page.evaluate(() => profile.version), '3.0.0');
  await page.click('#sky');
  await page.waitForSelector('.sky-market');
  await shot(page, 'weather-calendar');
  await page.click('.sky-market');
  await page.waitForSelector('#plaza');
  await page.waitForSelector('[data-square=start]');
  await page.click('[data-square=start]');
  await page.waitForSelector('.park-card [data-square=event]');
  await page.keyboard.press('Escape');
  const plan = (await control('status')).plaza;
  const event = plan.events.find((e) => e.kind === 'trader' && e.start > plan.now);
  assert(event);
  await control('jump', { seconds: event.start - plan.now - 5 });
  await sync();
  await until((t) => garden.state().plaza.now === t, event.start - 5);
  assert.equal(await page.evaluate(() => life.rare(garden.state().plaza.now)), '');
  await control('jump', { seconds: 5 });
  await sync();
  await page.waitForSelector('#air .merchant', { state: 'attached' });
  await page.waitForSelector('#radio:has-text("神秘商人")');
  await page.click('#sky');
  await page.waitForSelector('.sky-market:has-text("神秘商人进行中")');
  await shot(page, 'merchant-news');
  await page.click('.sky-market');
  await page.waitForSelector('[data-arg="' + event.code + '"]');
  await page.keyboard.press('Escape');
  await control('features', { neighbors: false });
  await sync();
  await until(() => !garden.state().social);
  assert.equal(await page.locator('.gate-post').count(), 0);
  await page.click('#farmToggle');
  assert(await page.isVisible('#farmMenu [data-square=enter]'));
  assert.equal(await page.locator('#farmMenu [data-which=mail]').count(), 0);
  await page.click('#farmMenu [data-square=enter]');
  await control('features', { square: false });
  await sync();
  await page.waitForSelector('#plaza', { state: 'hidden' });
  await page.waitForSelector('.gate-post');
  await page.click('#farmToggle');
  assert.equal(await page.locator('#farmMenu [data-square=enter]').count(), 0);
  await page.click('#farmMenu [data-which=mail]');
  await page.waitForSelector('#gardenPanel');
  await shot(page, 'plaza-off');
  await control('features', { neighbors: false, square: false });
  await sync();
  await page.waitForSelector('#gardenPanel:has-text("信箱暂不可用")');
  await page.click('#farmToggle');
  await page.click('#farmMenu [data-which=field]');
  await page.waitForSelector('#gardenPanel [data-farm=harvest]');
  await control('features');
  await sync();
  await page.waitForSelector('.gate-post');
  await page.click('#farmToggle');
  await page.waitForSelector('#farmMenu [data-square=enter]');
  await page.keyboard.press('Escape');
  assert.deepEqual(await page.evaluate(() => [...addon.failed]), []);
  await page.route(/\/(plaza|post|cinema|film)\.js$/, (r) => r.abort());
  await page.reload();
  await page.waitForSelector('#farmToggle');
  await page.click('#farmToggle');
  await page.click('#farmMenu [data-which=field]');
  await page.waitForSelector('#gardenPanel [data-farm=harvest]');
  assert.equal(await page.locator('.gate-post').count(), 0);
  await page.click('[data-panel=rank]');
  assert.equal(await page.locator('[data-rank]').count(), 7);
  await page.click('#dismiss');
  await page.waitForSelector('#health.ok');
  await shot(page, 'independent');
  console.log(
    'PASS synchronized event broadcast and weather link, independent service switches, disabled UI modules, original rank',
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
