// Stress the rendered snapshot only. No workers are launched by this test.
const { launch, base, out, mockFarm } = require('./ui.cjs');
const assert = require('node:assert/strict');
const path = require('node:path');
const project = '月牙水车';
function fixture(count, extra = 0) {
  const ts = Math.floor(Date.now() / 1000);
  const base = {
    start: ts - 500,
    last: ts - 15,
    events: [],
    source: '浏览器模拟',
    title: '整理报告',
    project,
    state: 'work',
    action: '执行命令',
    kind: 'Codex',
  };
  const agents = Array.from({ length: 11 }, (_, i) => ({
    ...base,
    id: 'a' + i,
    name: 'Codex-' + (11 + i),
    state: i < 2 ? 'work' : 'idle',
    project: i < 2 ? project : ['像素菜园', '汽水工坊', '苹果林', '松果学堂'][i % 4],
  }));
  const jobs = Array.from({ length: count + extra }, (_, i) => ({
    ...base,
    id: 'j' + i,
    name: '计算-' + (119 + i),
    kind: '计算',
    state: 'job',
    action: '计算进程存活',
    pid: 810000 + i,
    workers: i === 0 ? 3 : 1,
    gpu: i === 2,
    title: i >= count || i % 3 === 0 ? 'render.py' : i % 3 === 1 ? 'resize.py' : 'encode.py',
    project: i < count ? project : '汽水工坊',
  }));
  return {
    ts,
    showNames: true,
    members: [...jobs, ...agents],
    warnings: [],
    ranks: [],
    resources: { cores: 44, io: 913, rss: 59, gpu: 1, processes: 366 },
  };
}
(async () => {
  const browser = await launch();
  try {
    const p = await browser.newPage({
      viewport: { width: 2560, height: 1272 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    });
    await mockFarm(p);
    p.setDefaultTimeout(20000);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    let current = fixture(89);
    await p.route('**/api/snapshot', (route) =>
      route.fulfill({ json: { ...current, ts: Math.floor(Date.now() / 1000) } }),
    );
    const load = async (count, extra = 0) => {
      current = fixture(count, extra);
      await p.waitForSelector('#summary .job strong:text-is("' + (count + extra) + '")');
      assert.equal(await p.evaluate(() => model.members.length), count + extra + 11);
    };
    const click = (selector) => p.locator(selector).first().click();
    const shot = (name) => p.screenshot({ path: path.join(out, 'jobs-' + name + '.png') });
    const text = (selector) => p.locator(selector).first().textContent();
    const stack = '.job-stack:not(.leaving)[data-jobs="月牙水车"]';
    const checkMap = async (minHeight, work = 2, visible = 12) => {
      const stats = await p.evaluate(() => {
        const visible = [...document.querySelectorAll('.person:not(.leaving)')];
        const tags = visible.map((b) => b.querySelector('.tag').getBoundingClientRect());
        const view = $('view').getBoundingClientRect();
        return {
          zoom: $('percent').textContent,
          visible: visible.length,
          minTag: Math.min(...tags.map((r) => r.height)),
          actors: document.querySelectorAll('.person:not(.leaving)[data-status=work]').length,
          clipped: tags.some(
            (a) =>
              a.top < view.top ||
              a.bottom > view.bottom ||
              a.left < view.left ||
              a.right > view.right,
          ),
          overlap: tags.some((a, i) =>
            tags
              .slice(i + 1)
              .some(
                (b) => a.right > b.left && a.left < b.right && a.top < b.bottom && a.bottom > b.top,
              ),
          ),
          tree: [$('world').offsetWidth, $('world').offsetHeight],
        };
      });
      console.log(p.viewportSize(), stats);
      assert.equal(stats.zoom, '100%');
      assert.equal(stats.visible, visible);
      assert.equal(stats.actors, work);
      assert(stats.minTag >= minHeight);
      assert(!stats.clipped && !stats.overlap);
      return stats.tree;
    };
    await p.addInitScript(() =>
      localStorage.setItem(
        'farm.live.opts',
        JSON.stringify({ theme: 'day', motion: false, chat: false }),
      ),
    );
    await p.goto(base);
    await p.waitForSelector(stack);
    await click('#home');
    await click('#all');
    const dimensions = await checkMap(22);
    assert.equal(await text('#summary .job strong'), '89');
    assert.equal(await text('.sign[data-zone="月牙水车"] b'), '2');
    assert.equal(await text('.sign[data-zone="月牙水车"] .job-count span'), '89');
    assert.equal(await p.locator('#list button').count(), 12);
    await shot('89');
    await click(stack + ' .tag');
    assert.match(await text('#jobStats'), /89 项任务 · 3 组 · 91 个进程/);
    assert.equal(await p.locator('#jobList .script').count(), 3);
    assert.equal(await p.locator('.job-row').count(), 0);
    await click('.script:has-text("render.py")');
    assert.equal(await p.locator('.job-row').count(), 30);
    await shot('expanded');
    await p.fill('#jobFind', '810003');
    assert.equal(await p.locator('.job-row').count(), 1);
    await click('.job-row');
    assert.equal(await text('h3'), '计算-122');
    assert.match(await text('dl'), /PID 810003/);
    await click('[data-fun=food]');
    assert.match(await text(stack + ' .say'), /鸡腿/);
    await click('h3 button');
    await p.fill('#alias', '榛果');
    await click('#save');
    await click('#all');
    assert.equal(await p.inputValue('#jobFind'), '810003');
    assert.match(await text('.job-row'), /榛果/);
    await click('#all');
    await p.fill('#find', '榛果');
    assert.equal(await p.locator('[data-choose=j3]').count(), 1);
    await p.fill('#find', '810070');
    assert.equal(await p.locator('[data-choose=j70]').count(), 1);
    await p.fill('#find', 'render.py');
    assert.equal(await p.locator('#list button').count(), 1);
    await click('.job-summary');
    assert.equal(await p.inputValue('#jobFind'), 'render.py');
    assert.equal(await p.locator('.script').count(), 1);
    await click('#all');
    await p.fill('#find', '');
    await click('.job-summary');
    await click('.script:has-text("resize.py")');
    await p.focus('.job-row[data-choose=j4]');
    const stable = await p.evaluateHandle(() => [
      $('zones').firstElementChild,
      $('ground').firstElementChild,
      document.querySelector('.job-stack'),
      document.querySelector('[data-id=a0]'),
      document.querySelector('.script[aria-expanded=true]'),
      document.activeElement,
    ]);
    await load(500);
    assert.deepEqual(await checkMap(22), dimensions);
    assert(await p.evaluate((els) => els.every((el) => el.isConnected), stable));
    assert.equal(await p.evaluate(() => document.activeElement.dataset.choose), 'j4');
    assert.equal(await text('#summary .job strong'), '500');
    assert.match(await text(stack + ' .tag'), /500/);
    assert.equal(await p.locator('.job-row').count(), 167);
    await load(89, 25);
    assert.equal(await p.locator('.job-stack:not(.leaving)').count(), 2);
    assert.match(await text('#jobStats'), /89 项任务/);
    await p.fill('#jobFind', 'no-match');
    await click('.job-stack[data-jobs="汽水工坊"]');
    assert.equal(await p.inputValue('#jobFind'), '');
    assert.match(await text('#jobStats'), /25 项任务/);
    await click('#summary .job');
    assert.match(await text('#jobStats'), /114 项任务 · 4 组/);
    assert.equal(await p.locator('.script:has-text("render.py")').count(), 2);
    await click('#close');
    await click('#summary .job');
    assert(await p.isVisible('#jobFind'));
    await click(stack);
    assert.match(await text('#jobStats'), /89 项任务/);
    await click('#summary .job');
    assert.match(await text('#jobStats'), /114 项任务/);
    await click('#filter button');
    await load(89);
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.waitForTimeout(650);
    await checkMap(17);
    await click(stack);
    await shot('laptop');
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForTimeout(200);
    await click('#summary .job');
    await p.fill('#jobFind', '计算-123');
    await click('.job-row');
    assert.equal(await text('h3'), '计算-123');
    await click('#all');
    assert.equal(await p.inputValue('#jobFind'), '计算-123');
    assert(await p.evaluate(() => $('details').scrollWidth <= $('details').clientWidth + 1));
    await shot('phone');
    await p.fill('#jobFind', '');
    await load(4);
    assert.equal(await p.locator('.person[data-status=job]:not(.leaving)').count(), 4);
    assert.equal(await p.locator('.job-stack:not(.leaving)').count(), 0);
    await load(0);
    assert.equal(await text('#summary .job strong'), '0');
    assert.equal(await p.locator('.job-row').count(), 0);
    await click('#all');
    assert.equal(await p.locator('#list button').count(), 11);
    // Real agents must never get folded into a job marker.
    await p.setViewportSize({ width: 2560, height: 1272 });
    current = fixture(89);
    for (const [i, member] of current.members.slice(0, 89).entries()) {
      Object.assign(member, {
        kind: 'Claude',
        parent: 'a0',
        owner: 'Codex-11',
        state: 'work',
        name: '子Claude-' + (i + 1),
        action: '检索代码',
      });
      delete member.pid;
      delete member.workers;
    }
    await p.waitForSelector('#summary .work strong:text-is("91")');
    await click('#home');
    await checkMap(20, 91, 100);
    assert.equal(await p.locator('.job-stack:not(.leaving)').count(), 0);
    assert.match(await text('#toast'), /89 位小帮手加入/);
    assert.equal(await p.locator('.person .say:not([hidden])').count(), 0);
    const positions = await p.evaluate(() =>
      ['a0', 'j0', 'j1', 'j9'].map((id) => nodes.get(id).offsetLeft),
    );
    assert.deepEqual(
      positions,
      [...positions].sort((a, b) => a - b),
    );
    await shot('agents');
    await click('[data-panel=rally]');
    await click('[data-group=food]');
    assert.equal(await p.locator('.person[data-fx=food]').count(), 100);
    assert.equal(await p.locator('.person .say:not([hidden])').count(), 1);
    assert(await p.evaluate(() => model.members.every((m) => daily(m.id).food >= 1)));
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.fill('#find', '子Claude-89');
    await click('#list button');
    assert.equal(await text('h3'), '子Claude-89');
    assert((await p.locator('.person.selected .tag').boundingBox()).height >= 16);
    current = fixture(12);
    current.showNames = false;
    for (const m of current.members) {
      if (m.state === 'job') m.scriptLabel = '脚本 0' + ((m.pid % 3) + 1);
      delete m.pid;
      m.title = m.action;
    }
    await p.reload();
    await click(stack);
    assert.equal(await p.locator('.script').count(), 3);
    assert.doesNotMatch(await p.getAttribute('#jobFind', 'placeholder'), /PID/);
    await p.fill('#jobFind', '脚本 02');
    assert.equal(await p.locator('.job-row').count(), 4);
    await click('.job-row');
    assert.match(await text('dl'), /脚本 02/);
    assert.doesNotMatch(await text('dl'), /PID|\.py/);
    assert.deepEqual(errors, []);
    console.log(
      'PASS dense job groups, individual PID navigation, search, renaming, interaction, churn and mobile',
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
