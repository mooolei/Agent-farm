const { launch, base, mockFarm } = require('./ui.cjs');
const { pathToFileURL } = require('node:url');
const { join } = require('node:path');
const assert = require('node:assert/strict');

async function inspect(p, label) {
  const result = await p.evaluate(async () => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const rect = (n) => n.getBoundingClientRect(),
      v = rect($('view')),
      home = rect($('world'));
    const bounds = rect($('map'));
    const el = [...document.querySelectorAll('.yard')];
    const errors = [];
    const intersects = (a, b) =>
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1 &&
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1;
    const controls = ['townBar', 'zoom', 'modes'].map((id) => rect($(id)));
    for (const [i, n] of el.entries()) {
      const a = rect(n);
      if (
        a.top < bounds.top - 1 ||
        a.left < v.left - 1 ||
        a.right > v.right + 1 ||
        a.bottom > bounds.bottom + 1
      )
        errors.push(['cropped', i]);
      if (intersects(a, home)) errors.push(['own plot', i]);
      if (n.querySelectorAll('.guest').length > 6) errors.push(['guests', i]);
      for (const [j, b] of controls.entries()) if (intersects(a, b)) errors.push(['control', i, j]);
      for (const o of el.slice(i + 1)) if (intersects(a, rect(o))) errors.push(['neighbors', i]);
    }
    if (intersects(controls[1], controls[2])) errors.push('toolbar');
    return {
      dx: (home.left + home.right - v.left - v.right) / 2,
      dy: (home.top + home.bottom - v.top - v.bottom) / 2,
      zoom: $('percent').textContent,
      count: el.length,
      errors,
      width: document.documentElement.scrollWidth - innerWidth,
    };
  });
  console.log(label, result);
  assert.ok(Math.abs(result.dx) < 1 && Math.abs(result.dy) < 1, 'center on owner');
  assert.deepEqual(result.errors, []);
  assert.equal(result.width, 0);
  return result;
}

(async () => {
  const browser = await launch();
  try {
    const p = await browser.newPage({
      viewport: { width: 1620, height: 990 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    });
    p.setDefaultTimeout(7000);
    const errors = [];
    let apiCalls = 0;
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('request', (r) => {
      if (r.url().startsWith('file:')) return;
      if (!r.url().startsWith(base) || r.method() !== 'GET') errors.push(r.url());
      if (r.url() === base + 'api/snapshot') apiCalls++;
    });
    const click = (s) => p.locator(s).first().click();
    await p.goto(pathToFileURL(join(__dirname, '..', 'web', 'index.html')).href);
    await p.waitForSelector('#health.demo');
    const zoom = await p.innerText('#percent');
    await click('#close');
    await click('#townToggle');
    assert.equal((await inspect(p, 'offline')).count, 6);
    assert.match(await p.innerText('#townName'), /示例邻居.+8/);
    await click('.yard.hosted');
    assert.match(await p.innerText('#townInfo'), /89/);
    await p.keyboard.press('Escape');
    assert.ok(await p.isHidden('#townPopup'));
    await click('#townNext');
    assert.equal(await p.locator('.yard').count(), 2);
    await click('#townPrev');
    for (const [width, height] of [
      [1440, 900],
      [1024, 768],
      [820, 740],
      [390, 844],
      [320, 640],
    ]) {
      await p.setViewportSize({ width, height });
      await inspect(p, width + '×' + height);
    }
    await click('#townExit');
    assert.equal(await p.innerText('#percent'), zoom);
    await p.setViewportSize({ width: 1490, height: 930 });
    const view = {};
    await mockFarm(p, view);
    await p.goto(base + '?town=demo');
    await p.waitForSelector('.yard');
    await click('#townToggle');
    await p.reload();
    await p.waitForSelector('#health.demo');
    assert.equal(apiCalls, 0);

    await p.goto(base);
    await p.waitForSelector('#health.ok');
    await click('#townToggle');
    assert.match(await p.innerText('#townInfo'), /还没接入/);
    await click('#previewTown');
    await p.waitForSelector('#health.demo');
    await p.waitForSelector('.yard');
    assert.equal(await p.locator('.yard-sign').count(), 4);
    assert.equal(await p.innerText('h3'), 'Codex-01');

    const neighbor = (name) => ({ name, work: 5, wait: 1, idle: 2, job: 89, phase: 'online' });
    view.user = 'user-a';
    view.town = { status: 'ready', phase: 'online', neighbors: [neighbor('user-b')] };
    await p.goto(base);
    await p.waitForSelector('#health.ok');
    assert.match(await p.title(), /user-a/);
    await click('h3 button');
    await p.fill('#alias', '只有甲能看到');
    await click('#save');
    await click('#townToggle');
    await inspect(p, 'user-a');
    assert.equal(await p.getAttribute('.yard', 'data-neighbor'), 'user-b');
    await click('.yard');
    assert.deepEqual(await p.locator('#townInfo b').allInnerTexts(), ['5', '1', '2', '89']);
    assert.equal(await p.locator('#townInfo button').count(), 0);
    assert.doesNotMatch(await p.innerText('#townInfo'), /像素菜园|Codex|演示任务/);

    view.town.neighbors = Array.from({ length: 127 }, (_, i) => neighbor('visitor-' + i));
    await p.evaluate(() => refresh());
    assert.ok(await p.isHidden('#townPopup'));
    assert.equal(await p.innerText('#townCount'), '127');
    await inspect(p, '127 neighbors');
    view.town = { status: 'unavailable', neighbors: [] };
    await p.evaluate(() => refresh());
    assert.equal(await p.locator('.yard').count(), 0);
    assert.match(await p.innerText('#townName'), /暂时连不上/);
    await click('#townExit');
    assert.equal(await p.innerText('h3'), '只有甲能看到');
    view.user = 'user-b';
    view.town = { status: 'ready', phase: 'online', neighbors: [neighbor('user-a')] };
    await Promise.all([
      p.waitForEvent('load'),
      p
        .evaluate(() => refresh())
        .catch((e) => {
          if (!e.message.includes('Execution context was destroyed')) throw e;
        }),
    ]);
    await p.waitForSelector('#health.ok');
    assert.match(await p.title(), /user-b/);
    assert.doesNotMatch(await p.content(), /只有甲能看到/);
    await click('#townToggle');
    assert.equal(await p.getAttribute('.yard', 'data-neighbor'), 'user-a');
    await inspect(p, 'user-b');
    assert.deepEqual(errors, []);
    console.log(
      'PASS offline town, separate accounts, member privacy, navigation, outage and recovery',
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
