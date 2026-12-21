// Exercise rendering and browser network concurrency with fictional members only.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = 'http://127.0.0.1:' + process.env.FARM_PORT;
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
  try {
    const p = await browser.newPage({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    const feed = await (await p.request.get(base + '/api/snapshot')).json();
    const job = feed.members.at(-1);
    feed.members.push(
      ...Array.from({ length: 411 }, (_, i) => ({
        ...job,
        id: 'compute' + i,
        pid: 30000 + i,
        name: '计算-' + (201 + i),
      })),
    );
    feed.members.push(
      ...Array.from({ length: 89 }, (_, i) => ({
        ...feed.members[0],
        id: 'child' + i,
        parent: feed.members[0].id,
        name: '子Codex-' + (i + 1),
      })),
    );
    feed.town = {
      status: 'ready',
      neighbors: Array.from({ length: 127 }, (_, i) => ({
        name: 'demo' + i,
        phase: 'online',
        work: 90,
        idle: 9,
        wait: 2,
        job: 500,
      })),
    };
    await p.addInitScript(() => {
      const timeout = window.setTimeout;
      window.setTimeout = (cb, t, ...args) =>
        cb?.name === 'refresh' ? 0 : timeout(cb, t, ...args);
    });
    await p.route('**/api/snapshot', (r) => {
      feed.ts += 3;
      feed.weather.ts = feed.ts;
      return r.fulfill({ json: feed });
    });
    await p.goto(base);
    await p.waitForSelector('#health.ok');
    const cdp = await p.context().newCDPSession(p);
    const mem = async () => {
      await cdp.send('HeapProfiler.collectGarbage');
      const usage = await cdp.send('Runtime.getHeapUsage');
      const stats = await cdp.send('Memory.getDOMCounters');
      return {
        heap: usage.usedSize,
        docs: stats.documents,
        nodes: stats.nodes,
        handlers: stats.jsEventListeners,
      };
    };
    const cases = [];
    for (const [width, height] of [
      [1440, 900],
      [1920, 1080],
      [2558, 1270],
    ]) {
      await p.setViewportSize({ width, height });
      await p.click('#home');
      for (const on of [false, true]) {
        await p.evaluate((on) => {
          opts.life = on;
          draw();
        }, on);
        for (let i = 0; i < 3; i++) await p.evaluate(() => refresh());
        const a = await mem();
        const latency = await p.evaluate(async () => {
          const times = [];
          for (let n = 0; n < 30; n++) {
            const t = performance.now();
            await refresh();
            void document.body.offsetHeight;
            times.push(+(performance.now() - t).toFixed(2));
          }
          return times.sort((a, b) => a - b);
        });
        const b = await mem();
        const stats = await p.evaluate(() => ({
          elements: document.querySelectorAll('*').length,
          actors: nodes.size,
          walkers: life.walkers.size,
          jobs: document.querySelectorAll('.job-stack:not(.leaving)').length,
          motion: document.getAnimations().length,
          failed: [...addon.failed],
          marker: $('summary').querySelector('.job strong').textContent,
        }));
        const result = {
          width,
          on,
          p50: latency[14],
          p95: latency[28],
          max: latency.at(-1),
          a,
          b,
          stats,
        };
        cases.push(result);
        console.log(JSON.stringify(result));
        assert.equal(stats.actors, 101);
        assert.equal(stats.marker, '500');
        assert.equal(stats.jobs, 1);
        assert(stats.walkers <= (on ? 3 : 0));
        assert(stats.motion <= (on ? 65 : 0));
        assert.deepEqual(stats.failed, []);
        assert(b.heap - a.heap < 2e6);
        assert(b.nodes - a.nodes < 150);
        assert(latency[28] < 500);
      }
      await p.click('#townToggle');
      await p.waitForSelector('.yard');
      assert((await p.locator('.yard').count()) <= 6);
      assert.equal(await p.textContent('#townCount'), '127');
      await p.screenshot({ path: path.join(process.env.OUT, 'crowd-' + width + '.png') });
      await p.click('#townToggle');
    }
    // Multiple independent renderer sessions, burst of same-origin reads through real HTTP.
    await p.unroute('**/api/snapshot');
    const readers = await Promise.all(
      Array.from({ length: 6 }, () => browser.newPage({ viewport: { width: 960, height: 600 } })),
    );
    await Promise.all(readers.map((page) => page.goto(base)));
    const results = await Promise.all(
      readers.map((page) =>
        page.evaluate(() =>
          Promise.all(
            Array.from({ length: 6 }, async () => {
              const r = await fetch('/api/snapshot');
              return r.status === 200 && (await r.json()).members.length === 100;
            }),
          ),
        ),
      ),
    );
    assert(results.flat().every(Boolean));
    await Promise.all(readers.map((page) => page.close()));
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(process.env.OUT, 'refresh.json'), JSON.stringify(cases, null, 2));
    console.log(
      'PASS 6 browser contexts / 36 concurrent HTTP reads, 127 neighbors, 100 characters, 500 jobs',
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
