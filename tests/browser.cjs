const { launch, base, out, mockFarm } = require('./ui.cjs');
const assert = require('node:assert/strict');

const viewports = [
  [1440, 900],
  [1920, 1080],
  [1180, 820],
  [1024, 700],
  [820, 740],
  [781, 710],
  [768, 1024],
  [390, 844],
  [320, 720],
];
async function checkLayout(page, phase) {
  const result = await page.evaluate(() => {
    const rects = [...document.querySelectorAll('.person:not(.leaving) .tag')];
    const overlap = [];
    const nav = document.getElementById('summary').getBoundingClientRect();
    const croppedStatuses = [...document.querySelectorAll('#summary button')]
      .filter((b) => {
        const r = b.getBoundingClientRect();
        return (
          r.right > innerWidth + 1 || r.left < 0 || r.bottom > nav.bottom + 1 || r.top < nav.top - 1
        );
      })
      .map((b) => b.innerText);
    for (let i = 0; i < rects.length; i++) {
      const a = rects[i].getBoundingClientRect();
      for (let j = i + 1; j < rects.length; j++) {
        const b = rects[j].getBoundingClientRect();
        if (a.bottom > b.top && b.bottom > a.top && a.left < b.right - 1 && a.right > b.left + 1)
          overlap.push([i, j]);
      }
    }
    const clipped = rects
      .filter((t) => t.lastChild.scrollWidth > t.lastChild.clientWidth + 1)
      .map((t) => t.innerText);
    return {
      width: document.body.scrollWidth,
      viewport: innerWidth,
      count: rects.length,
      overlap,
      clipped,
      croppedStatuses,
    };
  });
  console.log(phase, JSON.stringify(result));
  assert.equal(result.width, result.viewport);
  assert.equal(result.overlap.length, 0);
  assert.equal(result.clipped.length, 0);
  assert.equal(result.croppedStatuses.length, 0);
}
function fixture(n) {
  const projects = ['蜂蜜小屋', '苹果林', '月牙水车', '像素菜园', '松果学堂', '猫爪书屋', 'extra'];
  const members = Array.from({ length: n }, (_, i) => {
    const state =
      i < 6 ? ['wait', 'error', 'unknown', 'job', 'job', 'idle'][i] : i > n - 5 ? 'idle' : 'work';
    const ts = Math.floor(Date.now() / 1000) - 100;
    return {
      id: 'ff' + String(i + 1).padStart(10, '0'),
      name: state === 'job' ? '计算-0' + i : 'Claude-' + String(i + 1).padStart(2, '0'),
      kind: state === 'job' ? '计算' : 'Claude',
      project: projects[i % 7],
      title: '演示任务',
      action: '执行命令',
      state,
      start: ts,
      last: ts,
      events: [[ts, '执行命令']],
      source: '离线测试',
      today: { work: 123 },
    };
  });
  return {
    ts: Math.floor(Date.now() / 1000),
    members,
    resources: { cores: 15, rss: 3.5, gpu: 1, processes: 44, io: 2.6 },
    warnings: [],
    ranks: [],
  };
}
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
    await mockFarm(page);
    const errors = [],
      requests = [];
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => {
      console.log(e.message, e.stack);
      errors.push(e.message);
    });
    page.on('request', (r) => requests.push(r.method() + ' ' + r.url()));
    const click = (selector) => page.locator(selector).first().click();
    const shot = (name) => page.screenshot({ path: out + '/' + name + '.png' });
    await page.goto(base);
    await page.waitForSelector('.person.selected');
    await page.waitForTimeout(1100);
    const info = await page.evaluate(() => [model.members.length, model.ts, model.warnings]);
    console.log('test snapshot', info);
    assert.equal(info[2].length, 0);
    const initial = await page.evaluateHandle(() => ({
      nodes: Array.from(document.querySelectorAll('.person')),
      t: model.ts,
    }));
    await page.waitForTimeout(4100);
    assert(await page.evaluate((r) => model.ts > r.t, initial));
    assert(
      await page.evaluate(
        (r) => r.nodes.every((b) => b.isConnected || !byId(b.dataset.id)),
        initial,
      ),
    );
    await checkLayout(page, 'live');
    await click('#all');
    await page.fill('#find', 'Codex');
    await page.waitForTimeout(3500);
    assert.equal(await page.inputValue('#find'), 'Codex');
    await click('#list button');
    await click('#more');
    assert.equal(await page.textContent('#percent'), '120%');
    await click('#home');
    await click('[data-mode=whip]');
    await click('.person.selected');
    assert.equal(await page.getAttribute('.person.selected', 'data-fx'), 'whip');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      for (let i = 0; i < 19; i++) document.querySelector('[data-fun=whip]').click();
    });
    assert((await page.textContent('.person.selected .say')).includes('劳动仲裁'));
    await shot('whip');
    await click('[data-panel=snack]');
    await click('[data-snack="2"]');
    await click('[data-fun=food]');
    assert((await page.textContent('.person.selected .say')).includes('奶茶'));
    await click('[data-panel=rank]');
    await click('[data-rank=whip]');
    assert.equal(await page.textContent('.leaders b'), '20');
    await click('#dismiss');
    await click('[data-panel=rally]');
    await click('[data-group=whip]');
    assert.equal(
      await page.locator('[data-fx=whip]').count(),
      await page.locator('.person:not([data-status=job])').count(),
    );
    await click('[data-panel=settings]');
    await page.selectOption('#theme', 'night');
    assert(await page.evaluate(() => document.body.classList.contains('night')));
    await click('#sound');
    await click('#motion');
    await click('#dismiss');
    await click('[data-fun=food]');
    await click('[data-panel=assign]');
    await page.fill('#alias', '桃子');
    await page.fill('#proj', '测试分区');
    await click('#save');
    assert.equal(await page.textContent('h3'), '桃子');
    await click('[data-panel=assign]');
    await page.fill('#alias', '');
    await page.fill('#proj', '');
    await click('#save');
    await click('[data-state=idle]');
    assert.equal(await page.locator('.person:not(.muted):not([data-status=idle])').count(), 0);
    await click('#filter button');
    await click('#health');
    await click('#dismiss');
    await click('#close');
    await click('#roster');
    await click('#all');
    await page.evaluate(() => localStorage.clear());
    const paths = requests.filter((r) => r !== 'GET ' + base + 'api/snapshot');
    console.log('requests besides snapshot', paths);
    assert(paths.every((r) => r.startsWith('GET ' + base) && !r.includes('api/')));
    const cache = fixture(36);
    let disconnect = false;
    await page.route('**/api/snapshot', (route) => {
      cache.ts = Math.floor(Date.now() / 1000);
      return disconnect ? route.abort() : route.fulfill({ json: cache });
    });
    await page.reload();
    await page.waitForSelector('.person');
    for (let [width, height] of viewports) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(1100);
      await checkLayout(page, 'fixture');
    }
    await page.setViewportSize({ width: 390, height: 844 });
    if (await page.locator('#close').isVisible()) await click('#close');
    await click('#roster');
    await page.fill('#find', 'Claude-36');
    await click('#list button');
    assert.equal(await page.textContent('h3'), 'Claude-36');
    await click('[data-fun=food]');
    await page.waitForTimeout(180);
    const phoneResult = await page.evaluate(() => {
      const b = document.querySelector('.person.selected').getBoundingClientRect();
      return (
        b.top >= $('view').getBoundingClientRect().top &&
        b.bottom < $('side').getBoundingClientRect().top
      );
    });
    assert(phoneResult, 'Bottom-row character should remain visible above mobile drawer');
    await shot('mobile-interaction');
    await click('#close');
    await page.evaluate(() => {
      zoom = 1;
      panX = 0;
      panY = 0;
      transform();
    });
    await shot('mobile-test');
    await page.setViewportSize({ width: 1440, height: 900 });
    await click('[data-state=error]');
    assert.equal(await page.locator('.person:not(.muted)').count(), 1);
    await click('#filter button');
    disconnect = true;
    await page.waitForSelector('#health.bad');
    assert.equal(await page.locator('.person').count(), 36);
    disconnect = false;
    cache.members = [];
    await page.waitForSelector('#health.ok');
    await page.locator('.person').first().waitFor({ state: 'detached' });
    cache.members = fixture(4).members;
    await page.waitForSelector('.person');
    await click('.person[data-status=job]');
    assert.equal(await page.textContent('h3'), '计算-03');
    assert.deepEqual(errors, []);
    console.log('PASS, interactions / persistence / density / responsive / stale & recovery');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
