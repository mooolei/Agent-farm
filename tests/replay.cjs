// Browser playback, privacy canaries and local GIF lifecycle. Capture exact canvas bytes for an
// independent decoder to compare. No actual user data, and no browser traffic off loopback.
const market = require('./market.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const out = (name) => path.join(process.env.OUT, name);
const wait = (p, s) => p.waitForSelector(s);
const hidden = (p, s) => p.waitForSelector(s, { state: 'hidden' });
const enter = async (p) => {
  await p.click('#farmToggle');
  await p.click('#farmMenu [data-cinema]');
  await wait(p, '#filmTools');
  await wait(p, '#filmDate:enabled');
};
const api = async (p, key = null, suffix = '') =>
  p.evaluate(
    async ([k, s]) => {
      const r = await fetch('/api/reels' + s, { headers: { 'X-Farm-Key': k || profile.reels } });
      return [r.status, r.ok ? await r.json() : null];
    },
    [key, suffix],
  );
const time = async (p) => Number(await p.inputValue('#filmSeek'));
const select = async (p, day) => {
  await p.selectOption('#filmDate', day);
  await wait(p, '#filmDate:enabled');
  await wait(p, '#filmTools');
};
const seek = async (p, i) => p.fill('#filmSeek', String(i));
const verifyLayout = async (p) => {
  const info = await p.evaluate(() => {
    const d = $('cinema'),
      screen = $('filmScreen').getBoundingClientRect(),
      dialog = d.getBoundingClientRect();
    return {
      x: d.scrollWidth - d.clientWidth,
      y: d.scrollHeight - d.clientHeight,
      inside:
        dialog.top > 0 &&
        dialog.bottom < innerHeight &&
        dialog.left > 0 &&
        dialog.right < innerWidth,
      aspect: screen.width / screen.height,
    };
  });
  assert(
    info.x <= 1 && info.y <= 1 && info.inside && Math.abs(info.aspect - 16 / 9) < 0.005,
    JSON.stringify(info),
  );
};
market(async ({ open, control, shot }) => {
  const { ts } = await control('film', { skip: [84, 85, 100] });
  const a = await open('alice'),
    b = await open('bob', 1920, 1080),
    r = await open('root'),
    shared = await open('shared');
  const date = new Date((ts + 28800) * 1000).toISOString().slice(0, 10);
  const [code, data] = await api(a);
  assert.equal(code, 200);
  assert.equal(data.day, date);
  assert.equal(Object.keys(data.frames).length, 285);
  for (const word of [
    'SENSITIVE',
    'alice',
    'bob',
    'root',
    'Codex',
    'command',
    'pid',
    'title',
    '汽水工坊',
  ])
    assert(!JSON.stringify(data).includes(word));
  assert.equal(data.frames['84'], undefined);
  assert.deepEqual(data.frames['40'].counts, [0, 0, 0, 0]);
  assert.equal(data.frames['144'].counts[3], 89);
  assert.equal(data.frames['144'].actors.find((x) => x[0] === 2)[4], 4);
  assert.deepEqual((await api(shared))[1].frames, data.frames);
  const key = await a.evaluate(() => profile.reels);
  for (const p of [b, r]) {
    assert.equal((await api(p, key))[0], 403);
    await enter(p);
    assert(await p.isDisabled('#filmExport'));
    assert.equal(await p.textContent('#filmRange'), '有记录 0 / 288 格');
    await p.click('#filmClose');
    await p.context().close();
  }
  await a.evaluate(() => {
    document.title = 'HIDDEN_TAB_PRIVATE';
    const item = model.members[0];
    prefs[item.id] = { alias: 'HIDDEN_NAME', project: 'HIDDEN_PROJECT' };
    applyPrefs();
    draw();
    window.ink = new Set();
    const f = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (s, ...args) {
      ink.add(String(s));
      return f.call(this, s, ...args);
    };
    window.alive = new Set();
    window.released = 0;
    const create = URL.createObjectURL.bind(URL),
      destroy = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const url = create(blob);
      alive.add(url);
      window.testGif = blob;
      return url;
    };
    URL.revokeObjectURL = (url) => {
      alive.delete(url);
      window.testGif = null;
      window.released++;
      destroy(url);
    };
  });
  await a.click('#farmToggle');
  await shot(a, 'menu');
  await a.click('#farmMenu [data-cinema]');
  await wait(a, '#filmTools');
  await verifyLayout(a);
  await select(a, data.days[6]);
  assert(await a.isDisabled('#filmExport'));
  await shot(a, 'empty');
  await select(a, date);
  await seek(a, 84);
  assert.match(await a.innerText('#filmTime'), /未观测/);
  await shot(a, 'no-observation');
  await a.click('#filmNext');
  assert.equal(await time(a), 86);
  await a.click('#filmBack');
  assert.equal(await time(a), 83);
  for (const i of [0, 40, 84, 144, 196, 287]) {
    await seek(a, i);
    const url = await a.evaluate(() => $('filmScreen').toDataURL());
    fs.writeFileSync(out('ref-' + i + '.png'), Buffer.from(url.split(',')[1], 'base64'));
    if (i === 144 || i === 196) await shot(a, 'replay-' + i);
  }
  for (const [width, height] of [
    [1920, 1080],
    [2558, 1270],
  ]) {
    await a.setViewportSize({ width, height });
    await verifyLayout(a);
    await shot(a, 'size-' + width);
  }
  await a.setViewportSize({ width: 1440, height: 900 });
  await seek(a, 0);
  await a.selectOption('#filmSpeed', '4');
  await a.click('#filmPlay');
  await a.waitForTimeout(480);
  await a.click('#filmPlay');
  const stopped = await time(a);
  assert(stopped >= 9 && stopped < 80);
  await a.waitForTimeout(250);
  assert.equal(await time(a), stopped);
  await a.click('#filmExport');
  await wait(a, '#filmCancel');
  await a.waitForSelector('#filmEncoding progress:not([value="0"])', { timeout: 12000 });
  await shot(a, 'encoding');
  await a.click('#filmCancel');
  await hidden(a, '#filmEncoding');
  assert(await a.isHidden('#filmSave'));
  await a.waitForTimeout(230);
  assert.equal(a.workers().length, 0);
  const start = Date.now();
  const original = await a.evaluate(() => model.ts);
  await control('waiting');
  await a.click('#filmExport');
  await a.waitForSelector('#filmSave', { timeout: 75000 });
  const ms = Date.now() - start;
  console.log('Encoded elapsed ms', ms, await a.innerText('#filmResult'));
  await shot(a, 'preview');
  await a.waitForTimeout(200);
  assert.equal(a.workers().length, 0);
  const texts = await a.evaluate(() => [...ink]);
  assert(
    !texts.some((s) =>
      /HIDDEN|SENSITIVE|PRIVATE|猫爪书屋|汽水工坊|alice|bob|Codex|Claude|root|齿轮|收集计划/.test(
        s,
      ),
    ),
  );
  assert(
    texts.includes('A01') && texts.includes('未观测') && texts.includes('匿名回放 · A 为临时编号'),
  );
  fs.writeFileSync(out('canvas-text.json'), JSON.stringify(texts, null, 2));
  const [dl] = await Promise.all([a.waitForEvent('download'), a.click('#filmSave')]);
  assert.equal(dl.suggestedFilename(), 'farm-' + date + '.gif');
  await dl.saveAs(out(dl.suggestedFilename()));
  const decoded = await a.evaluate(async () => {
    const dec = new ImageDecoder({ data: await window.testGif.arrayBuffer(), type: 'image/gif' });
    await dec.tracks.ready;
    const total = dec.tracks.selectedTrack.frameCount,
      frames = [];
    for (const i of [0, 40, 84, 144, 196, 287]) {
      const { image } = await dec.decode({ frameIndex: i });
      const canvas = document.createElement('canvas');
      canvas.width = image.displayWidth;
      canvas.height = image.displayHeight;
      canvas.getContext('2d').drawImage(image, 0, 0);
      frames.push([i, canvas.toDataURL(), image.timestamp, image.duration]);
      image.close();
    }
    dec.close();
    return { total, frames };
  });
  assert.equal(decoded.total, 288);
  for (const [i, url, ts, d] of decoded.frames) {
    console.log('decoded', i, ts, d);
    fs.writeFileSync(out('decoded-' + i + '.png'), Buffer.from(url.split(',')[1], 'base64'));
  }
  assert.equal(await a.evaluate(() => alive.size), 1);
  await a.click('#filmReturn');
  assert.deepEqual(
    await a.evaluate(() => [alive.size, released, $('filmSave').hasAttribute('href')]),
    [0, 1, false],
  );
  assert.equal(await a.evaluate(() => model.members[1].state), 'wait');
  assert((await a.evaluate(() => model.ts)) > original);
  console.log('controls', Date.now() - start);
  await a.uncheck('#filmRecord');
  await wait(a, '#filmDate:enabled');
  assert.equal((await api(shared))[1].on, false);
  await control('jump', { seconds: 301 });
  await a.click('#filmRefresh');
  await wait(a, '#filmDate:enabled');
  assert(await a.isDisabled('#filmExport'));
  await a.check('#filmRecord');
  await wait(a, '#filmDate:enabled');
  await control('jump', { seconds: 300 });
  await a.click('#filmRefresh');
  await wait(a, '#filmDate:enabled');
  assert.equal(await a.innerText('#filmRange'), '有记录 1 / 288 格');
  assert(await a.isDisabled('#filmNext'));
  assert.equal(await time(a), 1);
  await select(a, date);
  await a.click('#filmExport');
  await wait(a, '#filmCancel');
  await a.keyboard.press('Escape');
  await hidden(a, '#filmEncoding');
  assert(await a.isVisible('#cinema'));
  await a.keyboard.press('Escape');
  await hidden(a, '#cinema');
  assert.equal(await a.evaluate(() => alive.size), 0);
  console.log('offline', Date.now() - start);
  await control('offline');
  await a.evaluate(() => garden.refresh());
  await a.click('[data-panel=settings]');
  await a.click('#modal [data-cinema]');
  await wait(a, '#filmTools');
  assert.equal(await a.innerText('#filmRange'), '有记录 1 / 288 格');
  await a.click('#filmClose');
  await control('online');
  await a.evaluate(() => garden.refresh());
  console.log('demo', Date.now() - start);
  const demo = await open('alice', 1440, 900, null, '/?town=demo');
  await wait(demo, '#townBar');
  await demo.click('[data-panel=settings]');
  assert.equal(await demo.locator('[data-cinema]').count(), 0);
  const identity = await a.evaluate(() => profile.owner);
  assert.equal(identity, 'alice');
  await enter(a);
  await select(a, date);
  await a.click('#filmExport');
  await wait(a, '#filmCancel');
  console.log('replace', Date.now() - start);
  await control('shift', { to: 'bob' });
  await a.waitForEvent('load', { timeout: 13000 });
  console.log('rotated', Date.now() - start);
  await wait(a, '#health.ok');
  assert.equal(await a.evaluate(() => profile.owner), 'bob');
  assert.equal(await a.isVisible('#cinema'), false);
  assert.equal((await api(a, key))[0], 403);
  assert.equal(Object.keys((await api(a))[1].frames).length, 0);
  assert.equal(a.workers().length, 0);
  console.log(
    'PASS timeline, dates, gaps, privacy, account separation, cancellation, live updates, GIF preview/download, worker and URL release',
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
