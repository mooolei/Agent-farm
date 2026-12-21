const run = require('./market.cjs');
const assert = require('node:assert/strict');
run(async ({ open, shot }) => {
  const p = await open('shared', 1680, 940);
  await p.waitForSelector('#farmToggle');
  const points = await p.evaluate(() => {
    const examples = [
      ['Codex', 1, 0],
      ['Claude', 2, 4],
      ['Codex', 3, 8],
      ['Codex', 2, 7],
      ['Claude', 1, 1],
    ];
    const box = document.createElement('div');
    box.className = 'wear-preview';
    document.body.appendChild(box);
    const result = [];
    for (const [kind, n, i] of examples) {
      box.innerHTML =
        sprite({ name: 'agent-' + n, kind, state: 'busy' }) + '<i class="dressed winter"></i>';
      const s = box.firstElementChild;
      const info = getComputedStyle(s);
      result.push([
        Number(s.dataset.frame),
        i,
        info.backgroundImage.endsWith('/winter.png")'),
        parseFloat(info.backgroundPositionY),
        Math.floor(i / 4),
      ]);
      box.lastElementChild.remove();
      result.push([
        Number(s.dataset.frame),
        i,
        info.backgroundImage.endsWith('/workers.png")'),
        parseFloat(info.backgroundPositionY),
        Math.floor(i / 4),
        true,
      ]);
    }
    box.remove();
    return result;
  });
  for (const [actual, expected, matched, y, row, base] of points) {
    assert.equal(actual, expected);
    assert.ok(matched);
    const wanted = ((row + (base || row >= 2 ? 0 : 10 / 313.5)) * 100) / 3;
    assert.ok(Math.abs(y - wanted) < 0.0001, JSON.stringify({ actual, y, wanted }));
  }
  await p.evaluate(async () => {
    const box = document.createElement('div');
    box.style.cssText =
      'position:fixed;inset:0;overflow:auto;z-index:100000;background:#e7f4cd;color:#255741;display:grid;grid-template-columns:repeat(10,1fr);grid-auto-rows:116px;place-items:center';
    for (const sheet of ['breeze', 'garden', 'post', 'plaza', 'winter']) {
      const img = new Image();
      img.src = '/' + sheet + '.png';
      await img.decode();
      for (let i = 0; i < 16; i++) {
        const cl = {
          garden: 'farm-icon',
          breeze: 'breeze',
          post: 'post-icon',
          plaza: 'town-pic tile-' + i,
          winter: 'farm-icon knit',
        }[sheet];
        const node = document.createElement('i');
        node.className = cl;
        const wh = 108;
        node.style.cssText =
          'display:block;--post:108px;--px:108px;--wh:108px;width:108px;height:108px;' +
          tile(i, 4, sheet) +
          ';background-image:url(/' +
          sheet +
          '.png)';
        node.dataset.n = sheet + i;
        box.appendChild(node);
      }
    }
    document.body.appendChild(box);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await shot(p, 'all');
  await p.evaluate(() => {
    const cell = document.querySelector('[data-n]');
    const box = cell.parentElement;
    for (const n of [...box.children]) {
      if (!['winter', 'garden', 'plaza'].some((st) => n.dataset.n.startsWith(st))) n.remove();
    }
    box.style.gridTemplateColumns = 'repeat(8,1fr)';
    box.style.gridAutoRows = '155px';
    box.style.background = '#f4edda';
    for (const n of box.children) {
      n.style.width = n.style.height = '154px';
    }
  });
  await shot(p, 'inspect');
  assert.deepEqual(await p.evaluate(() => [...addon.failed]), []);
  console.log('PASS Chromium render of 80 assets at conventional and enlarged sprite sizes');
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
