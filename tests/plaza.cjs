const market = require('./market.cjs');
const assert = require('node:assert/strict');
const sync = (p) => p.evaluate(() => garden.refresh());
const wait = (p, s) => p.waitForSelector(s);
const enter = async (p) => {
  await p.click('#farmToggle');
  await p.click('#farmMenu [data-square=enter]');
  await wait(p, '#plaza');
};
const click = async (p, op, key) => {
  await p.click('#plaza [data-square="' + op + '"]' + (key ? '[data-arg="' + key + '"]' : ''));
  await p.waitForSelector('#details[aria-busy="true"]', { state: 'detached' });
};
const lot = (p, k) => p.click('.park-lot.' + k);
const camera = (p) =>
  p.evaluate(() => [
    focusId,
    tab,
    zoom,
    panX,
    panY,
    document.body.classList.contains('closed'),
    $('world').style.transform,
    town.active(),
  ]);
// setViewportSize completes when CSS layout changes. ResizeObserver updates the map
// just before paint. Assert on the next rendered frame, including after shrinking.
const viewport = async (p, width, height) => {
  await p.setViewportSize({ width, height });
  const sizes = await p.evaluate(async () => {
    const land = $('plazaLand'),
      map = $('plazaMap');
    const bounds = () => [
      land.clientWidth,
      land.clientHeight,
      map.getBoundingClientRect().width,
      map.getBoundingClientRect().height,
    ];
    const first = bounds();
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return [first, bounds()];
  });
  console.log('real resize', width, height, ...sizes);
  const [w, h, x, y] = sizes[1];
  const fit = Math.min(w / 1200, h / 800);
  assert(Math.abs(x - 1200 * fit) < 0.1 && Math.abs(y - 800 * fit) < 0.1);
};
const layout = async (p, shot, file) => {
  const info = await p.evaluate(() => {
    const box = $('plazaLand').getBoundingClientRect();
    const issues = [];
    for (const b of document.querySelectorAll('.park-lot')) {
      for (const a of [b, b.querySelector('span')]) {
        const r = a.getBoundingClientRect();
        if (
          r.left < box.left ||
          r.right > box.right ||
          r.top < box.top ||
          r.bottom > box.bottom ||
          document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') !== b
        )
          issues.push(b.className);
      }
    }
    return {
      issues,
      width: box.width,
      overflow: $('plazaInfo').scrollWidth - $('plazaInfo').clientWidth,
      gray: [...document.querySelectorAll('.town-pic')].filter(
        (x) => getComputedStyle(x).backgroundColor !== 'rgba(0, 0, 0, 0)',
      ).length,
      animations: document.getAnimations().filter((x) => x.playState === 'running').length,
    };
  });
  console.log(file, info);
  assert.equal(info.overflow, 0);
  assert.equal(info.gray, 0);
  assert.deepEqual(info.issues, []);
  await shot(p, file);
};
market(async ({ open, control, shot }) => {
  const status = (who = 'alice') => control('status', { who });
  const a = await open('alice'),
    b = await open('bob', 1920, 1080);
  for (const [p, who] of [
    [a, 'alice'],
    [b, 'bob'],
  ]) {
    await control('fund', { who });
    await sync(p);
    await enter(p);
    await click(p, 'start');
    await wait(p, '[data-square=tend]');
    await layout(p, shot, 'initial-' + who);
    await lot(p, 'bridge');
    await p.click('#plazaInfo [data-arg=timber]');
    await click(p, 'buy', 'wood:5');
    if (p === a) await click(p, 'buy', 'wood:5');
    await p.click('#plazaInfo [data-arg=bridge]');
  }
  await click(a, 'donate', 'wood:5');
  await sync(b);
  assert.equal((await status()).plaza.sites.bridge.percent, 83);
  await shot(b, 'build-stage');
  await Promise.all([a, b].map((p) => click(p, 'donate', 'wood:1')));
  await Promise.all([a, b].map(sync));
  const aa = await status(),
    bb = await status('bob');
  assert.equal(aa.bag.wood + bb.bag.wood, 9);
  assert(aa.plaza.sites.bridge.finished);
  assert.deepEqual(aa.plaza.sites, bb.plaza.sites);
  assert.equal(aa.plaza.tree.growth, bb.bag.wood === 4 ? 2 : 1);
  await wait(a, '.park-lot.bridge:not(.unfinished)');
  await shot(a, 'first-bridge');
  await click(a, 'play');
  await click(a, 'tour');
  assert.equal((await status()).bag.carrot, 5);
  await control('restart');
  await sync(a);
  await sync(b);
  assert((await status('bob')).plaza.sites.bridge.finished);
  await lot(a, 'pets');
  await click(a, 'pet', 'pup');
  await click(a, 'adopt', 'pup');
  assert.equal((await status()).pet, 'pup');
  await shot(a, 'pets');
  await lot(a, 'station');
  await click(a, 'neighbor');
  await wait(a, '#townBar');
  await a.click('#townSquare');
  await wait(a, '#plaza');
  await click(a, 'home');
  await wait(a, '#map:not(.in-town)');
  await wait(a, '#homestead [data-farm=pat]');
  await a.click('#more');
  await a.click('#more');
  await a.click('#close');
  await a.evaluate(
    () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  const before = await camera(a);
  await enter(a);
  await a.keyboard.press('Escape');
  assert.deepEqual(await camera(a), before);
  await a.click('#townToggle');
  await wait(a, '#townSquare');
  await a.click('#townSquare');
  await click(a, 'home');
  assert.deepEqual(await camera(a), before);
  await enter(a);
  const move = async (unix) => {
    const { now } = (await status()).plaza;
    assert(unix >= now);
    await control('jump', { seconds: unix - now });
    await Promise.all([a, b].map((p) => p.evaluate(() => refresh())));
    await Promise.all([a, b].map(sync));
  };
  const events = (await status()).plaza.events;
  for (const e of events.slice(-2)) {
    await move(e.start);
    for (const p of [a, b]) {
      await lot(p, 'calendar');
      await wait(p, '[data-arg="' + e.code + '"]:enabled');
      await click(p, 'event', e.code);
      await wait(p, '[data-arg="' + e.code + '"]:disabled');
    }
    await shot(a, e.kind);
    assert((await status('bob')).plaza.events.find((x) => x.code === e.code).claimed);
  }
  const bj = (d) => Date.parse(d + '+08:00') / 1000;
  await move(bj('2026-12-24T21:00:00'));
  await wait(a, '.park-snow');
  await layout(a, shot, 'snow');
  await click(a, 'event', (await status()).plaza.events[0].code);
  await control('landmarks', { who: 'clover' });
  await a.evaluate(() => refresh());
  await sync(a);
  await lot(a, 'tree');
  await a.waitForSelector('.unfinished', { state: 'detached' });
  assert.equal((await status()).plaza.tree.stage, 2);
  for (const [width, height] of [
    [1440, 900],
    [1920, 1080],
    [2558, 1270],
  ]) {
    await viewport(a, width, height);
    await layout(a, shot, 'complete-' + width);
  }
  await viewport(a, 1440, 900);
  await move(bj('2027-02-05T23:59:59'));
  await wait(a, '.park-firework b');
  assert.equal(await a.locator('.park-firework b').count(), 72);
  await layout(a, shot, 'spring-eve');
  await move(bj('2027-02-06T00:00:00'));
  await lot(a, 'calendar');
  await shot(a, 'first-midnight');
  await a.emulateMedia({ reducedMotion: 'reduce' });
  await a.evaluate(() => tick());
  await wait(a, 'body.still');
  await shot(a, 'spring-quiet');
  await control('waiting');
  await a.evaluate(() => refresh());
  await wait(a, '[data-square=jump]');
  await click(a, 'jump');
  await wait(a, '#side');
  assert.equal(await a.evaluate(() => selected().state), 'wait');
  await enter(a);
  await control('share', { on: false });
  await sync(a);
  assert(!(await a.isVisible('#plaza')));
  assert(!(await a.isVisible('#townSquare')));
  await control('share', { on: true });
  await sync(a);
  await enter(a);
  await control('offline');
  await sync(a);
  assert(!(await a.isVisible('#plaza')));
  assert(await a.isVisible('#view'));
  await control('online');
  await sync(a);
  const start = (await status()).plaza.tree.growth;
  await control('seasons', { days: 180 - start });
  await a.evaluate(() => refresh());
  await sync(a);
  await enter(a);
  await wait(a, '.park-bloom[data-flower="向日葵"]');
  assert.equal(await a.locator('.park-bloom').count(), 6);
  await shot(a, 'first-season');
  await control('seasons', { days: 30 });
  await control('restart');
  await a.evaluate(() => refresh());
  await sync(a);
  await wait(a, '.park-bloom[data-flower="郁金香"]');
  assert.equal(await a.locator('.park-bloom').count(), 6);
  assert.equal(await a.locator('.park-bloom[data-flower="向日葵"]').count(), 5);
  assert.equal((await status()).plaza.tree.growth, 210);
  await layout(a, shot, 'second-season');
  assert.deepEqual(await a.evaluate(() => [...addon.failed]), []);
  console.log(
    'PASS cooperative projects, atomic cross-household finish, pets, calendar and festivals, camera restore, wait jump, opt-out, outage',
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
