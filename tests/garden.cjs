// Real browser, synthetic game clock. The shared endpoint also traverses the actual FD broker.
const assert = require('node:assert/strict');
const market = require('./market.cjs');
const sel = (op, k) => `[data-farm="${op}"]` + (k === undefined ? '' : `[data-which="${k}"]`);
const step = async (p, op, k, scope = '#details') => {
  const target = scope + ' ' + sel(op, k);
  await p.click(target);
  await p.waitForSelector('#details[aria-busy="true"]', { state: 'detached' });
};
const enter = async (p, k = 'field') => {
  await p.click('#farmToggle');
  await step(p, 'open', k, '#farmMenu');
};
const sync = (p) => p.evaluate(() => garden.refresh());
const wait = async (p, s) => p.waitForSelector(s, { state: 'visible' });
const post = (p, payload) =>
  p.evaluate(async (q) => {
    const response = await fetch('/api/game', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Farm-Key': profile.game },
      body: JSON.stringify(q),
    });
    return { status: response.status, data: await response.json() };
  }, payload);

market(async ({ open, control, shot }) => {
  const status = (who = 'alice') => control('status', { who });
  const a = await open('alice');
  await a.click('#farmToggle');
  await shot(a, 'menu');
  await a.click('#rallyToggle');
  await wait(a, '#rallyMenu');
  assert.equal(await a.isVisible('#farmMenu'), false);
  await a.click('#farmToggle');
  assert.equal(await a.isVisible('#rallyMenu'), false);
  await step(a, 'open', 'field', '#farmMenu');
  await shot(a, 'starter');
  await step(a, 'start');
  const first = await status();
  assert.equal(first.slots[0].stage, 'ripe');
  await shot(a, 'first');
  const twin = await open('alice', 1440, 900, a.context()),
    shared = await open('shared', 1920, 1080);
  for (const p of [twin, shared]) {
    await enter(p);
    await step(p, 'plot', 0);
  }
  await Promise.all([a, twin, shared].map((p) => step(p, 'harvest', 0)));
  assert.equal((await status()).coins, 24);
  assert.equal((await status()).harvests.carrot, 1);
  await sync(a);
  await step(a, 'open', 'shop');
  await step(a, 'item', 'lamp');
  await step(a, 'buy', 'lamp');
  await step(a, 'place', 'bridge');
  await wait(a, '.spot-bridge.lamp');
  await shot(a, 'lantern');
  await step(a, 'place', 'orchard');
  await wait(a, '.spot-orchard.lamp');
  await step(a, 'remove', 'lamp');
  assert.deepEqual((await status()).decor, {});
  await step(a, 'place', 'bridge');
  await Promise.all([twin.close(), shared.close()]);
  await a.reload();
  await wait(a, '.spot-bridge.lamp');
  await a.click('#beds .bed:nth-of-type(2)');
  assert.equal((await status()).coins, 4);
  await step(a, 'plant', 'carrot');
  assert.equal((await status()).slots[0].stage, 'seed');
  await control('grow', { count: 1 });
  await sync(a);
  assert.equal((await status()).slots[0].stage, 'sprout');
  await step(a, 'water');
  assert.equal((await status()).slots[0].stage, 'green');
  await step(a, 'plot', 1);
  await step(a, 'plant', 'tomato');
  await step(a, 'plot', 2);
  await step(a, 'plant', 'sun');
  await step(a, 'daily');
  await control('complete');
  await sync(a);
  assert.equal((await status()).coins, 10);
  const planned = await status();
  await shot(a, 'plants');
  await a.context().close();
  await control('host');
  await control('grow', { count: 102 });
  await control('restart');
  const b = await open('shared', 1920, 1080);
  await wait(b, '.spot-bridge.lamp');
  const ripe = await status();
  assert.deepEqual(
    ripe.slots.map((s) => s.stage),
    ['ripe', 'ripe', 'ripe'],
  );
  assert.equal(ripe.tag, planned.tag);
  assert.equal(ripe.coins, 10);
  await enter(b);
  await shot(b, 'hosted');
  for (let slot = 0; slot < 3; slot++) {
    await step(b, 'plot', slot);
    await step(b, 'harvest', slot);
  }
  assert.equal((await status()).coins, 138);
  await control('fund');
  await sync(b);
  assert.equal((await status()).earned, 240);
  assert.equal((await status()).coins, 240 - 20);
  console.log(
    'PASS welcome, triple concurrent harvest, move/unplace, growth, daily, hosted/restart, 3 crops',
  );
  await step(b, 'open', 'shop');
  for (const [category, k] of [
    ['home', 'loft'],
    ['pet', 'pup'],
  ]) {
    await step(b, 'category', category);
    await step(b, 'item', k);
    await step(b, 'buy', k);
    await step(b, 'equip', k);
  }
  await wait(b, '.companion');
  await wait(b, '.farm-house');
  await shot(b, 'cottage');
  await b.click('#all');
  await b.click('.person[aria-label^="Codex-01"] .body');
  for (let i = 0; i < 12; i++) await b.click('[data-fun=food]');
  await b.waitForTimeout(850);
  assert.equal(Math.max(...Object.values((await status()).bonds)), 12);
  await enter(b, 'shop');
  await step(b, 'category', 'wear');
  await step(b, 'item', 'crown');
  await step(b, 'buy', 'crown');
  await step(b, 'dress', 'crown');
  await wait(b, '.person .dressed.crown');
  await shot(b, 'outfit');
  await control('complete');
  await b.reload();
  await wait(b, '.person[data-status=idle] .dressed.crown');
  await enter(b, 'bag');
  await step(b, 'category', 'wear');
  await shot(b, 'wear-idle');
  await control('jump', { seconds: 8 * 3600 });
  await sync(b);
  await wait(b, '#homestead.after-sunset .supper');
  await b.click('#homestead .farm-gate');
  await shot(b, 'night');
  const beforeSnack = await status();
  await step(b, 'snack');
  assert.equal((await status()).bag.sun, (beforeSnack.bag.sun || 0) + 1);
  assert.equal((await post(b, { op: 'snack', rid: 'd'.repeat(32) })).status, 409);
  await b.click('#homestead .companion');
  assert.match(await b.textContent('#toast'), /麦麦/);
  await control('jump', { seconds: 86400 });
  await sync(b);
  const next = await status();
  assert.equal(next.earned, 0);
  assert.deepEqual(next.bonds, (await status()).bonds);
  await control('fund');
  await sync(b);
  await step(b, 'category', 'decor');
  for (const [k, anchor] of [
    ['arch', 'orchard'],
    ['bench', 'mill'],
    ['flower', 'grove'],
  ]) {
    await step(b, 'item', k);
    await step(b, 'buy', k);
    await step(b, 'place', anchor);
  }
  assert.equal(Object.keys((await status()).decor).length, 4);
  await step(b, 'category', 'wear');
  await step(b, 'item', 'winter');
  await step(b, 'buy', 'winter');
  await step(b, 'dress', 'winter');
  const coat = '.person .body:has(.dressed.winter) .sprite';
  await wait(b, coat);
  assert.match(
    await b.locator(coat).evaluate((n) => getComputedStyle(n).backgroundImage),
    /winter.png/,
  );
  await shot(b, 'winter');
  await b.selectOption('#wearer', { index: 2 });
  await step(b, 'dress', 'winter');
  await wait(b, '.person[data-status=idle] .body:has(.dressed.winter) .sprite');
  await shot(b, 'winter-sleep');
  console.log('PASS purchase, equipment, outfits, bonding, bedtime, daylight reset, anchors');
  for (const [width, height] of [
    [1440, 900],
    [1920, 1080],
    [2558, 1270],
  ]) {
    await b.setViewportSize({ width, height });
    await b.click('#home');
    await b.waitForTimeout(900);
    for (const key of ['open', 'closed']) {
      if (key === 'closed') {
        await b.click('#close');
        await b.waitForTimeout(750);
      }
      const hits = await b.evaluate(() => {
        const overlaps = (a, b) =>
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
        const rect = (n) => n.getBoundingClientRect();
        const hidden = [];
        const objects = Array.from(
          document.querySelectorAll('.person:not(.leaving),.sign,#modes,#zoom'),
        );
        for (const d of document.querySelectorAll('#homestead .yard-piece,#homestead button')) {
          for (const o of objects)
            if (overlaps(rect(d), rect(o)))
              hidden.push([d.className, o.className, Math.round(rect(d).bottom - rect(o).top)]);
        }
        const bad = Array.from(
          document.querySelectorAll(
            '.person:not(.leaving),#farmToggle,#rallyToggle,#beds button,#homestead .farm-gate',
          ),
        ).filter((el) => {
          const r = rect(el);
          return !el.contains(
            document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2),
          );
        });
        return [
          hidden,
          bad.map((o) => o.className),
          overlaps(rect($('modes')), rect($('zoom'))),
          Array.from(addon.failed),
        ];
      });
      console.log('layout', width, key, hits);
      assert.deepEqual(hits, [[], [], false, []]);
      await shot(b, 'design-' + width + '-' + key);
    }
    await enter(b, 'bag');
    await b.click('#percent');
    await b.click('#less');
    await b.click('#less');
    await b.click('#less');
    await b.waitForTimeout(350);
    await shot(b, 'mini-' + width);
    assert.equal(
      await b.evaluate(
        () =>
          Array.from(document.querySelectorAll('#homestead button,.person:not(.leaving)')).filter(
            (n) => {
              const r = n.getBoundingClientRect();
              return !n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
            },
          ).length,
      ),
      0,
    );
    await b.click('#home');
  }
  await step(b, 'confirm');
  await step(b, 'reset');
  assert.deepEqual((await status()).outfits, {});
  assert.equal((await status()).pet, '');
  await step(b, 'open', 'shop');
  await step(b, 'category', 'seed');
  const before = await status();
  await step(b, 'buy', 'carrot');
  assert.equal((await status()).bag.carrot, before.bag.carrot + 1);
  const command = { op: 'buy', item: 'sun', rid: 'c'.repeat(32) };
  const receipt = await post(b, command);
  assert.equal(receipt.status, 200);
  assert.equal((await post(b, command)).data.farm.coins, receipt.data.farm.coins);
  assert.equal((await post(b, { ...command, item: 'carrot' })).status, 409);
  const root = await open('root');
  await enter(root);
  await step(root, 'start');
  assert.equal((await status('root')).coins, 0);
  assert.notEqual((await status('root')).tag, first.tag);
  await control('offline');
  await sync(b);
  await b.waitForSelector('#farmToggle', { state: 'hidden' });
  await b.click('#all');
  await b.click('.edit-name');
  await b.fill('#alias', '春笋');
  await b.click('#save');
  await b.click('[data-fun=food]');
  await b.click('[data-panel=rank]');
  await wait(b, '#modal[open]');
  await shot(b, 'degraded');
  await b.click('#dismiss');
  await control('online');
  await sync(b);
  await wait(b, '#farmToggle');
  await b.click('[data-panel=settings]');
  await b.uncheck('#life');
  await b.click('#dismiss');
  assert.equal(await b.isVisible('#farmToggle'), false);
  assert.equal(await b.locator('#homestead button').count(), 0);
  const demo = await open('clover', 1440, 900, null, '/?town=demo');
  await wait(demo, '#townBar');
  assert.equal(await demo.isVisible('#farmToggle'), false);
  assert.equal((await status('clover')).started, false);
  assert.equal((await status('bob')).started, false);
  console.log(
    'PASS all layouts, reset/default, exact retries, duplicate IDs, simulated root, fallback, demo',
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
