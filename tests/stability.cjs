// Repeated, real UI use. Record renderer memory after garbage collection, not before.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const market = require('./market.cjs');
market(async ({ open, control, shot }) => {
  await control('film', { skip: [84, 85, 100] });
  await control('neighbors', { count: 124 });
  const p = await open('shared', 1440, 900);
  let sensor = 0,
    save = 0,
    film = 0;
  const bad = [];
  p.on('response', (r) => {
    if (!r.url().includes('/api/')) return;
    if (r.status() !== 200) bad.push([r.url(), r.status()]);
    if (r.url().endsWith('snapshot')) sensor++;
    if (r.url().endsWith('game')) save++;
    if (r.url().endsWith('reels')) film++;
  });
  const session = await p.context().newCDPSession(p);
  const samples = [];
  const begin = Date.now();
  await p.waitForSelector('#farmToggle');
  await p.click('#beds .bed-sign');
  await p.click('[data-farm=start]');
  await p.waitForSelector('#gardenPanel [data-farm=harvest]');
  await p.click('#all');
  const initial = await p.evaluate(() => [focusId, tab, zoom, panX, panY]);
  async function memory(n) {
    await session.send('HeapProfiler.collectGarbage');
    const { usedSize } = await session.send('Runtime.getHeapUsage');
    const { documents, nodes, jsEventListeners } = await session.send('Memory.getDOMCounters');
    const state = await p.evaluate(() => ({
      elements: document.querySelectorAll('*').length,
      failures: [...addon.failed],
      camera: [focusId, tab, zoom, panX, panY],
      visible: document.querySelectorAll('.person:not(.leaving)').length,
      fx: $('plazaFx').childElementCount,
      active: document.getAnimations().filter((a) => a.playState === 'running').length,
    }));
    assert.deepEqual(state.failures, []);
    assert.deepEqual(state.camera, initial);
    assert.equal(state.fx, 0);
    assert.equal(p.workers().length, 0);
    const entry = {
      round: n,
      elapsed: Date.now() - begin,
      sensor,
      save,
      film,
      usedSize,
      documents,
      nodes,
      jsEventListeners,
      ...state,
    };
    samples.push(entry);
    console.log(JSON.stringify(entry));
    fs.writeFileSync(
      path.join(process.env.OUT, 'stability.json'),
      JSON.stringify(samples, null, 2),
    );
  }
  for (let n = 1; n <= 24; n++) {
    await p.click('[data-panel=rank]');
    await p.waitForSelector('#modal[open]');
    assert.equal(await p.locator('[data-rank]').count(), 7);
    await p.click('#dismiss');
    await p.click('#townToggle');
    // Neighbors are replaced when paging. Do not retain old trees inside Playwright.
    await p.locator('.yard').first().waitFor();
    assert.equal(await p.textContent('#townCount'), '127');
    await p.click('#townNext');
    await p.click('#townSquare');
    await p.click('.park-lot.station');
    await p.click('.park-lot.calendar');
    await p.click('#plazaBar [data-square=home]');
    await p.waitForSelector('#map:not(.in-town)');
    await p.click('#farmToggle');
    await p.click('#farmMenu [data-cinema=open]');
    await p.waitForSelector('#filmDate:enabled');
    assert.equal(await p.textContent('#filmRange'), '有记录 285 / 288 格');
    if (n % 6 === 0) {
      await p.click('#filmExport');
      await p.waitForSelector('#filmEncoding progress:not([value="0"])', { timeout: 16000 });
      await p.click('#filmCancel');
    } else {
      await p.click('#filmPlay');
      await p.waitForTimeout(240);
      await p.click('#filmPlay');
    }
    await p.click('#filmClose');
    await p.waitForSelector('#cinema', { state: 'hidden' });
    await p.waitForTimeout(200);
    if (n % 3 === 0) await memory(n);
    if (n === 12 || n === 24) await shot(p, 'back-' + n);
  }
  const a = samples[1],
    b = samples.at(-1);
  assert(b.usedSize - a.usedSize < 4 * 1024 * 1024);
  assert(b.nodes - a.nodes < 600);
  assert(b.jsEventListeners - a.jsEventListeners < 120);
  assert.equal(film, 24);
  assert.deepEqual(bad, []);
  console.log(
    'PASS 24 full rank, town and cinema round trips, 4 cancelled encodes, original camera and no lingering workers or HTTP errors',
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
