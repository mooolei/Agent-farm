const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');
const base = 'http://127.0.0.1:' + process.env.FARM_PORT;
const out = process.env.OUT;
const views = [
  [1440, 900],
  [1920, 1080],
  [2558, 1270],
];

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
  try {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
    p.setDefaultTimeout(8000);
    const faults = [];
    p.on('pageerror', (e) => faults.push(String(e)));
    p.on('request', (r) => {
      if (!r.url().startsWith(base + '/')) faults.push(r.url());
    });
    p.on('console', (m) => {
      if (m.type() === 'warning') console.log('warn', m.text());
    });
    const click = (s) => p.locator(s).first().click();
    const shot = (name) => p.screenshot({ path: path.join(out, 'life-' + name + '.png') });
    const sample = await (await p.request.get(base + '/api/snapshot')).json();
    const clock = Math.floor(Date.parse('2026-12-18T14:20:00+08:00') / 1000);
    sample.ts = clock;
    sample.weather.ts = clock;
    for (const m of sample.members) {
      m.start = clock - 120;
      m.last = clock - 5;
    }
    let failed = false;
    await p.addInitScript(() => {
      const timeout = window.setTimeout;
      window.setTimeout = (cb, t, ...args) =>
        cb?.name === 'refresh' ? 0 : timeout(cb, t, ...args);
    });
    await p.route('**/api/snapshot', (route) =>
      failed ? route.abort() : route.fulfill({ json: sample }),
    );
    const advance = async (step = 3) => {
      sample.ts += step;
      sample.weather.ts = sample.ts;
      await p.evaluate(() => refresh());
      return p.evaluate(() => life.events().map((e) => e.type));
    };
    await p.goto(base);
    await p.waitForSelector('#health.ok');
    assert.deepEqual(await p.evaluate(() => life.events()), []);
    assert.equal(await p.locator('.job-stack').count(), 1);
    assert.equal(await p.locator('.truck').count(), 1);
    assert.equal(await p.locator('.butter').count(), 3);
    assert.equal(await p.locator('.person').count(), 12);
    assert.equal(await p.locator('.stroll').count(), 3);
    assert.match(await p.innerText('#radio'), /9 只猫/);
    await click('#sky');
    assert.match(await p.innerText('#content'), /GPU.*\s+未知/);
    await shot('sun');
    await click('#dismiss');
    const pos = await p.evaluate(() => [...nodes.values()].map((e) => [e.offsetLeft, e.offsetTop]));
    const worker = sample.members[1];
    Object.assign(worker, { state: 'wait', action: '等待确认' });
    Object.assign(sample.weather, { cpu: 'wind', ram: 'rain', gpu: 'bright', disk: 'low' });
    assert.deepEqual(await advance(), ['wait']);
    assert.deepEqual(
      await p.evaluate(() => [...nodes.values()].map((e) => [e.offsetLeft, e.offsetTop])),
      pos,
    );
    for (const cls of ['.mine', '.keeper', '.gust', '.cloud', '.drizzle', '.wait-card', '#waiting'])
      assert(await p.isVisible(cls), cls);
    await click('.wait-card');
    assert.equal(await p.textContent('#details h3'), worker.name);
    await click('#close');
    await click('#waiting');
    assert.equal(await p.textContent('#details h3'), worker.name);
    await p.waitForTimeout(2500);
    assert(
      await p.evaluate(() =>
        [...document.querySelectorAll('.mine,.keeper,.truck')].every(
          (el) => el.getBoundingClientRect().bottom < $('modes').getBoundingClientRect().top,
        ),
      ),
    );
    await shot('rain');
    await click('#sky');
    await shot('conditions');
    await click('#dismiss');
    assert.deepEqual(await advance(0), []);
    Object.assign(worker, { state: 'idle', action: '本轮已停' });
    assert.deepEqual(await advance(), ['idle']);
    Object.assign(worker, { state: 'work', action: '编写代码' });
    await advance();
    Object.assign(worker, { state: 'idle', action: '本轮完成', last: sample.ts + 1 });
    assert.deepEqual(await advance(), ['done']);
    assert.deepEqual(await advance(), []);
    sample.members.splice(1, 1);
    assert.deepEqual(await advance(), ['leave']);
    sample.members.splice(1, 0, worker);
    assert.deepEqual(await advance(), ['join']);
    Object.assign(worker, { state: 'unknown' });
    assert.deepEqual(await advance(), ['unknown']);
    Object.assign(worker, { state: 'work' });
    await advance();
    failed = true;
    await advance();
    assert(await p.isVisible('#health.bad'));
    assert.equal(await p.locator('.mine').count(), 0);
    failed = false;
    Object.assign(worker, { state: 'idle', action: '本轮完成', last: sample.ts + 1 });
    assert.deepEqual(await advance(), []);
    assert.deepEqual(await advance(30), []);
    Object.assign(worker, { state: 'work', action: '思考中' });
    await advance();
    await p.evaluate(() => choose(model.members[0].id));
    const nature = await p.textContent('.nature strong');
    await click('[data-panel=assign]');
    await p.fill('#alias', '星星');
    await click('#save');
    assert.equal(await p.textContent('.nature strong'), nature);
    await p.evaluate(() => {
      for (let i = 0; i < 12; i++) play(selected(), 'food');
    });
    assert.equal(await p.evaluate(() => life.level(focusId)), 12);
    assert.match(await p.innerText('.nature'), /已解锁/);
    sample.ts = Math.floor(Date.parse('2026-12-18T23:59:58+08:00') / 1000);
    await advance(0);
    await advance();
    assert.equal(await p.evaluate(() => daily(focusId).food), 0);
    assert.equal(await p.evaluate(() => life.level(focusId)), 12);
    await p.reload();
    await p.waitForSelector('.nature');
    assert.match(await p.textContent('.nature'), /12/);
    assert.equal(await p.textContent('.nature strong'), nature);
    await click('[data-mode=whip]');
    await p.mouse.move(440, 250);
    await p.evaluate(() => {
      for (let i = 0; i < 5; i++) play(selected(), 'whip');
    });
    await p.waitForSelector('#chaser');
    await p.keyboard.press('Escape');
    await p.waitForSelector('#chaser', { state: 'detached' });
    const cat = p.locator('.stroll').first();
    const id = await cat.getAttribute('data-id');
    await cat.hover();
    const r = await cat.boundingBox();
    await p.waitForTimeout(350);
    assert.deepEqual(await cat.boundingBox(), r);
    await cat.click();
    assert.equal(await p.evaluate(() => focusId), id);
    await p.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert(
      await p.evaluate(
        () =>
          [...life.walkers.values()].every((a) => a.playState === 'paused') &&
          document.body.classList.contains('sleeping'),
      ),
    );
    await p.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await p.waitForSelector('body.still');
    assert.equal(await p.locator('.stroll').count(), 0);
    await p.evaluate(() => {
      opts.theme = 'day';
      tick();
    });
    sample.weather = { ram: 'calm', disk: 'calm', gpu: 'unknown', cpu: 'calm' };
    Object.assign(worker, { state: 'wait', action: '等待确认' });
    await advance();
    assert(await p.isVisible('.wait-card'));
    const check = async (label) => {
      await p.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
      const rect = await p.evaluate(() => {
        const b = $('world').getBoundingClientRect(),
          v = $('view').getBoundingClientRect();
        const blocked = [...document.querySelectorAll('.person:not(.leaving),.sign')]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            return !el.contains(hit);
          })
          .map((el) => el.dataset.id || el.dataset.zone);
        const tags = [...document.querySelectorAll('.person:not(.leaving) .tag')].map((el) =>
          el.getBoundingClientRect(),
        );
        const overlaps = tags.some((a, i) =>
          tags
            .slice(i + 1)
            .some(
              (b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top,
            ),
        );
        return {
          zoom: $('percent').innerText,
          dx: Math.round(b.x + b.width / 2 - v.x - v.width / 2),
          dy: Math.round(b.y + b.height / 2 - v.y - v.height / 2),
          blocked,
          overlaps,
          animations: document.getAnimations().length,
        };
      });
      console.log(label, JSON.stringify(rect));
      assert.deepEqual(rect.blocked, []);
      assert.equal(Math.abs(rect.dx) + Math.abs(rect.dy), 0);
      assert(!rect.overlaps);
      assert.equal(rect.animations, 0);
    };
    for (const [width, height] of views) {
      await p.setViewportSize({ width, height });
      for (const flag of ['open', 'closed']) {
        if (flag === 'closed') await click('#close');
        await click('#home');
        await check(width + flag + '-fit');
        await shot(width + flag);
        await p.evaluate(() => scaleTo(0.65));
        await check(width + flag + '-65');
        await shot(width + flag + '65');
        await click('#percent');
        assert.equal(await p.textContent('#percent'), '100%');
        await check(width + flag + '-100');
        if (flag === 'closed') await click('#roster');
      }
    }
    await click('[data-panel=settings]');
    await click('#life');
    await click('#dismiss');
    assert(await p.isHidden('#sky'));
    assert(await p.isHidden('#radio'));
    await click('[data-panel=rank]');
    assert.equal(await p.locator('[data-rank]').count(), 7);
    await click('#dismiss');
    await click('#waiting');
    assert.equal(await p.textContent('#details h3'), worker.name);
    await click('[data-panel=settings]');
    await click('#life');
    await click('#dismiss');
    sample.town = {
      status: 'ready',
      neighbors: [{ name: 'neighbor', phase: 'online', job: 120, idle: 0, work: 0, wait: 0 }],
    };
    await advance();
    assert.match(await p.innerText('#radio'), /120 台/);
    await advance();
    await click('#sky');
    assert.equal(await p.locator('#content li:has-text("120 台")').count(), 1);
    await click('#dismiss');
    await p.goto(base + '/?town=demo');
    await p.waitForSelector('.yard');
    await advance();
    assert.match(await p.innerText('#radio'), /示例/);
    assert.doesNotMatch(await p.innerText('#radio'), /120 台/);
    await click('#townExit');
    // Leaving the map inside the offline story never changes the source of data.
    await advance();
    assert.equal(await p.locator('.person').count(), 9);
    assert.equal(
      await p.evaluate(() =>
        performance
          .getEntriesByType('resource')
          .some((r) => new URL(r.name).pathname.startsWith('/api/')),
      ),
      false,
    );
    sample.members = [];
    await p.goto(base);
    await p.waitForSelector('#health.ok');
    await advance();
    await p.waitForTimeout(560);
    await shot('empty');
    assert.equal(await p.locator('.person').count(), 0);
    assert.deepEqual(await p.evaluate(() => Array.from(addon.failed)), []);
    assert.deepEqual(faults, []);
    console.log(
      'PASS clock, transitions, weather, waiting, animation, pursuit, demo, persistence, camera and empty farm',
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
