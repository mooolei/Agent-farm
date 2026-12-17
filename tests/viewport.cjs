const { launch, base, out, mockFarm } = require('./ui.cjs');
const assert = require('node:assert/strict');
const path = require('node:path');

const wide = { width: 2560, height: 1280 };
const projects = ['像素菜园', '月牙水车', '松果学堂', '汽水工坊', '苹果林', '蜂蜜小屋', '猫爪书屋'];
function fixture(counts, sleeping) {
  const members = [];
  const ts = Math.floor(Date.now() / 1000);
  for (const [i, n] of [...counts, sleeping].entries()) {
    for (let j = 0; j < n; j++) {
      const id = String(members.length + 1).padStart(2, '0');
      members.push({
        id,
        name: (i === 0 ? '子Claude-' : 'Codex-') + id,
        parent: i === 0 ? '11' : null,
        kind: i === 0 ? 'Claude' : 'Codex',
        project: projects[i] || '日常工作',
        title: '演示任务',
        action: '执行命令',
        state: i === counts.length ? 'idle' : 'work',
        start: ts,
        last: ts,
        events: [],
        source: '离线测试',
        today: { work: 123 },
      });
    }
  }
  return {
    ts,
    members,
    resources: { cores: 2, rss: 4, gpu: 0, processes: 80, io: 0.5 },
    warnings: [],
    ranks: members.map(({ id, name }) => ({ id, name, work: id === '11' ? 300 : 0 })),
  };
}
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({
      viewport: wide,
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    });
    await mockFarm(page);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let data = fixture([10, 1, 3, 2], 8);
    await page.route('**/api/snapshot', (route) =>
      route.fulfill({ json: { ...data, ts: Date.now() / 1000 } }),
    );
    await page.goto(base);
    await page.waitForSelector('.person');
    const shot = (name) => page.screenshot({ path: path.join(out, name + '.png') });
    async function measure(name) {
      const layout = await page.evaluate(async () => {
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const view = $('view').getBoundingClientRect();
        const map = $('world').getBoundingClientRect();
        const rects = [...document.querySelectorAll('.person:not(.leaving), .sign')].map((e) =>
          e.getBoundingClientRect(),
        );
        const outside = rects.filter(
          (r) =>
            r.left < view.left - 1 ||
            r.right > view.right + 1 ||
            r.top < view.top - 1 ||
            r.bottom > view.bottom + 1,
        );
        const tools = ['zoom', 'modes'].map((id) => $(id).getBoundingClientRect());
        const blocked = rects.filter((r) =>
          tools.some(
            (t) => r.right > t.left && r.left < t.right && r.bottom > t.top && r.top < t.bottom,
          ),
        );
        return {
          width: map.width / view.width,
          height: map.height / view.height,
          outside: outside.length,
          blocked: blocked.length,
          zoom: $('percent').textContent,
        };
      });
      console.log(name, layout);
      return layout;
    }
    async function checkFit(name) {
      const s = await measure(name);
      assert(s.width >= 0.97 && s.width <= 1.001, name + ' width');
      assert(s.height >= 0.97 && s.height <= 1.001, name + ' height');
      assert.equal(s.outside, 0);
      assert.equal(s.blocked, 0);
    }
    await page.click('#all');
    await shot('wide');
    await checkFit('wide with roster');
    await page.click('#home');
    await page.click('#close');
    await checkFit('wide without roster');
    await page.click('#roster');
    await checkFit('wide again');
    await page.click('#less');
    await shot('zoom-out');
    assert.equal((await measure('zoom-out')).zoom, '83%');
    await page.click('#close');
    assert.equal((await measure('manual zoom after resize')).zoom, '83%');
    await page.click('#percent');
    await checkFit('reset');
    await page.click('#roster');
    await page.setViewportSize({ width: 1440, height: 900 });
    await checkFit('laptop');
    await shot('laptop');
    data = fixture([10, 3, 5, 4, 3, 4, 3], 12);
    const last = '[data-id="' + data.members.at(-1).id + '"]';
    await page.waitForSelector(last);
    await page.click('#home');
    await checkFit('dense overview');
    await shot('dense-laptop');
    await page.setViewportSize(wide);
    await checkFit('dense resized');
    await shot('dense');
    data = fixture([10, 1, 3, 2], 8);
    await page.waitForSelector(last, { state: 'detached' });
    await checkFit('fewer plots');
    await page.setViewportSize({ width: 3440, height: 1440 });
    await checkFit('ultrawide');
    await shot('ultrawide');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click('#percent');
    await shot('portrait');
    await page.setViewportSize(wide);
    await page.click('#home');
    await checkFit('back to desktop');
    await page.setViewportSize({ width: 1366, height: 440 });
    const short = await measure('shallow overview');
    assert.equal(short.outside, 0);
    assert.notEqual(short.zoom, '100%');
    await page.setViewportSize(wide);
    await checkFit('restored overview');
    await page.reload();
    await page.waitForSelector('.person');
    await checkNames(page, shot);
    assert.deepEqual(errors, []);
    console.log('PASS viewport, zoom, roster, project and density changes');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

async function checkNames(page, shot) {
  const zone = '[data-zone="月牙水车"]';
  const tag = '[data-id="11"] .tag';
  const click = (s) => page.locator(s).click();
  const name = (s) => page.textContent(s);
  const modalShot = (id) =>
    page.locator('#modal').screenshot({ path: path.join(out, id + '.png') });
  await click(zone);
  assert.equal(await page.locator('#proj').count(), 0);
  await page.fill('#alias', '星光水车');
  await modalShot('zone-editor');
  await page.press('#alias', 'Enter');
  assert.equal(await name(zone + ' span'), '星光水车');
  assert.equal(await name(zone + ' b'), '1');
  await click('button[data-mode="whip"]');
  await click(tag);
  assert.equal(await page.getAttribute('#alias', 'placeholder'), 'Codex-11');
  await page.fill('#alias', '小桃');
  await click('#save');
  assert.equal(await name(tag), '小桃');
  assert.equal(
    await page.evaluate(() => model.members.find((m) => m.id === '11').project),
    '月牙水车',
  );
  assert.equal(
    await page.evaluate(() => Object.keys(fun.items).length),
    0,
    'editing must not trigger a whip',
  );
  await click('button[data-mode="whip"]');
  await click('[data-id="11"] .body');
  assert.equal(await name('h3'), '小桃');
  assert.match(await name('dl'), /星光水车/);
  await click('[data-fun="food"]');
  await click('h3 button');
  await page.fill('#alias', '水车师傅');
  await modalShot('member-editor');
  await click('#save');
  await page.reload();
  await page.waitForSelector(tag);
  assert.equal(await name(zone + ' span'), '星光水车');
  assert.equal(await name(tag), '水车师傅');
  await click('[data-id="11"] .body');
  await shot('renamed');
  await click('[data-panel="rank"]');
  assert.equal(await name('.leaders strong'), '水车师傅');
  await click('[data-rank="food"]');
  assert.equal(await name('.leaders strong'), '水车师傅');
  await click('#dismiss');
  await click('#all');
  for (const query of ['水车师傅', '星光水车', '月牙水车', 'Codex-11']) {
    await page.fill('#find', query);
    assert.equal(await name('#list strong'), '水车师傅');
    assert.equal(await name('#list small'), '星光水车');
  }
  await click('#list button');
  await click('h3 button');
  await page.fill('#alias', '取消保存');
  await page.keyboard.press('Escape');
  assert.equal(await name(tag), '水车师傅');
  await click(tag);
  await click('#restoreName');
  await click('#save');
  assert.equal(await name(tag), 'Codex-11');
  await click(zone);
  await click('#restoreName');
  await click('#save');
  assert.equal(await name(zone + ' span'), '月牙水车');
  await click('.sign.rest');
  await page.fill('#alias', '<b>小憩&茶点</b>');
  await click('#save');
  assert.equal(await name('.sign.rest span'), '<b>小憩&茶点</b>');
  assert.equal(await name('.sign.rest b'), '8');
  await page.setViewportSize({ width: 320, height: 720 });
  await page.reload();
  await click('[data-zone="像素菜园"]');
  assert(await page.evaluate(() => $('modal').scrollWidth <= $('modal').clientWidth));
  await page.fill('#alias', '桃花书院');
  await click('#save');
  await click('[data-id="01"] .tag');
  await page.fill('#alias', '书童');
  await click('#save');
  assert.equal(await name('[data-id="01"] .tag'), '书童');
  await shot('phone-renamed');
  console.log(
    'PASS zone, member, roster, ranking, interaction, reload, reset, escaping and mobile renaming',
  );
}
