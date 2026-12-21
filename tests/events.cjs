const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
  try {
    const origin = 'http://127.0.0.1:' + process.env.FARM_PORT;
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    p.on('pageerror', (error) => errors.push(error.message));
    await p.goto(origin);
    await p.waitForSelector('#health.ok');
    const data = await p.evaluate(() => {
      const start = 1797549200;
      const types = new Set();
      const shots = {};
      for (let t = start; t < start + 86400; t += 600) {
        const key = life.rare(t);
        if (key) shots[key] = t;
        if (key !== life.rare(t)) throw Error('unstable');
      }
      for (let i = 0; i < 25; i++) {
        const m = { id: String(i), state: 'work' };
        types.add(life.lines(m, 'whip')[0]);
        for (const key of ['whip', 'food', 'tea', 'coffee', 'wait', 'done']) {
          const a = life.lines(m, key);
          if (new Set(a).size !== a.length) throw Error('duplicate');
        }
      }
      const x = { id: 'x', state: 'work', round: 'a' };
      const y = { ...x, state: 'idle', action: '本轮完成', last: 102 };
      const delta = (a, b) =>
        life.changes({ ts: 100, members: [a] }, { ts: 103, members: [b] }, true)[0]?.type;
      return {
        shots,
        count: types.size,
        actual: [
          delta(x, y),
          delta(x, { ...y, round: 'b' }),
          delta({ ...x, state: 'error' }, y),
          delta({ ...x, state: 'unknown' }, y),
        ],
      };
    });
    assert.equal(data.count, 5);
    assert.deepEqual(data.actual, ['done', 'idle', 'idle', 'idle']);
    for (const name of ['merchant', 'meteor']) {
      assert(data.shots[name]);
      await p.evaluate((t) => {
        model.ts = t;
        lastSuccess = performance.now();
        model.weather.ts = t;
        tick();
        life.observe({}, model, false);
      }, data.shots[name]);
      await p.waitForSelector('.' + name, { state: 'attached', timeout: 1500 });
      await p.screenshot({ path: path.join(process.env.OUT, 'event-' + name + '.png') });
    }
    const state = await p.evaluate(() => {
      model.weather.ts = model.ts - 90;
      tick();
      const noData = $('sky').textContent;
      const old = life.observe;
      life.observe = () => {
        throw Error('isolated fault');
      };
      return refresh().then(() => {
        life.observe = old;
        return { noData, online, health: $('health').className };
      });
    });
    assert.deepEqual(state, { noData: '待观测', online: true, health: 'ok' });
    await p.click('[data-panel=rank]');
    assert.equal(await p.locator('[data-rank]').count(), 7);
    await p.click('#dismiss');
    await p.route('**/life.js', (r) => r.abort());
    await p.reload();
    await p.waitForSelector('#health.ok');
    await p.click('[data-fun=food]');
    assert(await p.locator('.person.selected .say').isVisible());
    assert.deepEqual(errors, []);
    console.log(
      'PASS five personalities, reliable events, rare occurrences, stale weather, optional script failure',
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
