const assert = require('node:assert/strict');
const market = require('./market.cjs');
const fs = require('node:fs');
const path = require('node:path');
market(async ({ open, control, shot }) => {
  await control('film', { skip: [82, 83, 94] });
  const p = await open('alice', 1440, 900);
  let polls = 0;
  p.on('response', (r) => {
    if (r.url().endsWith('/api/snapshot') && r.ok()) polls++;
  });
  const cdp = await p.context().newCDPSession(p);
  const memory = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    return (await cdp.send('Runtime.getHeapUsage')).usedSize;
  };
  const before = await memory();
  await p.click('#farmToggle');
  await p.click('[data-cinema=open]');
  await p.waitForSelector('#filmPlay');
  const session = p.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const play = $('filmPlay'),
          start = performance.now();
        let seen = new Set(),
          missed = 0,
          prev = 0;
        const t = setInterval(() => {
          const v = Number($('filmSeek').value);
          if (v < prev) missed++;
          seen.add(v);
          prev = v;
          if (playingDone()) {
            clearInterval(t);
            resolve({
              elapsed: performance.now() - start,
              seen: seen.size,
              final: v,
              backwards: missed,
            });
          }
          if (performance.now() - start > 37500) {
            clearInterval(t);
            reject(Error('playback timeout'));
          }
        }, 32);
        function playingDone() {
          return play.textContent === '重播';
        }
        play.click();
      }),
  );
  await p.waitForTimeout(1800);
  await control('waiting');
  const result = await session;
  await shot(p, 'end');
  assert.equal(result.backwards, 0);
  assert.equal(result.final, 287);
  assert(result.elapsed > 29600 && result.elapsed < 31500);
  assert(result.seen >= 255);
  assert(polls >= 8);
  assert(await p.evaluate(() => model.members[1].state === 'wait'));
  await p.click('#filmClose');
  const after = await memory();
  await p.click('#waiting');
  await p.waitForSelector('#side');
  assert.equal(await p.evaluate(() => selected().state), 'wait');
  const info = { ...result, polls, before, after, workers: p.workers().length };
  console.log('PASS 1x playback and live waits', info);
  fs.writeFileSync(path.join(process.env.OUT, 'playback.json'), JSON.stringify(info, null, 2));
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
