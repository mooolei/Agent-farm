const { launch, base, out, mockFarm } = require('./ui.cjs');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      locale: 'zh-CN',
      hasTouch: true,
    });
    await mockFarm(page);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(9000);
    await page.route('**/api/snapshot', (route) => {
      const ts = Math.floor(Date.now() / 1000);
      const members = ['月牙水车', '汽水工坊'].map((project, i) => ({
        id: String(i + 1),
        name: 'Codex-0' + (i + 1),
        kind: 'Codex',
        project,
        title: '演示任务',
        action: '执行命令',
        state: 'work',
        start: ts,
        last: ts,
        events: [],
        source: '离线测试',
      }));
      return route.fulfill({
        json: {
          ts,
          members,
          warnings: [],
          ranks: [],
          resources: { cores: 1, rss: 2, io: 1, processes: 12, gpu: 0 },
        },
      });
    });
    await page.goto(base);
    const click = (s) => page.locator(s).click();
    const shot = (name) => page.screenshot({ path: path.join(out, name + '.png') });
    const body = '.person.selected';
    const whip = 'button[data-mode=whip]';
    const food = 'button[data-mode=food]';
    await page.waitForSelector(body);
    await click(whip);
    const expectTool = async (key) => {
      assert.equal(await page.getAttribute('#cursorTool', 'data-icon-name'), key);
      assert(await page.locator('#cursorTool').isVisible());
      const r = await page.locator('#cursorTool .icon').boundingBox();
      assert.equal(Math.round(r.width), 64);
      assert.equal(Math.round(r.height), 64);
      assert(r.x >= 0 && r.y >= 0 && r.x + 64 <= 1440 && r.y + 64 <= 900, JSON.stringify(r));
      assert.equal(
        await page.locator('#cursorTool').evaluate((e) => getComputedStyle(e).pointerEvents),
        'none',
      );
    };
    await expectTool('whip');
    for (const [x, y] of [
      [10, 10],
      [450, 296],
      [1250, 450],
      [1438, 898],
    ]) {
      await page.mouse.move(x, y);
      await expectTool('whip');
    }
    await page.mouse.move(430, 280);
    await shot('whip-cursor');
    await click(body);
    await expectTool('whip');
    const checkLines = async (key, count, unique) => {
      const result = await page.evaluate((count) => {
        const b = document.querySelector('.person.selected');
        const say = b.querySelector('.say');
        chains.clear();
        const lines = [];
        for (let i = 0; i < count; i++) {
          b.click();
          lines.push(say.textContent.split(' · ').at(-1));
        }
        return {
          lines,
          burst: b.querySelectorAll('.burst').length,
          icon:
            b.querySelector('.burst .icon').innerHTML ===
            document.querySelector('#cursorTool .icon').innerHTML,
        };
      }, count);
      assert.equal(result.burst, 1);
      assert(result.icon);
      assert.equal(new Set(result.lines.slice(0, unique)).size, unique);
      assert(result.lines.every((v, i, a) => v && (i === 0 || v !== a[i - 1])));
      if (key === 'whip') {
        assert.match(result.lines[19], /劳动仲裁/);
        assert.match(result.lines[49], /年卡/);
      }
      console.log(key, count, 'clicks, distinct lines', new Set(result.lines).size);
    };
    await checkLines('whip', 105, 32);
    await click(food);
    for (const [i, key] of ['food', 'coffee', 'tea'].entries()) {
      if (i) {
        await click('[data-panel=snack]');
        await page.mouse.move(640, 452);
        await expectTool(i === 1 ? 'food' : 'coffee');
        await click('[data-snack="' + i + '"]');
        await page.waitForSelector('body > #cursorTool');
      }
      await page.mouse.move(438, 300);
      await expectTool(key);
      await checkLines(key, 45, 20);
      await shot(key + '-cursor');
    }
    await click(food);
    assert(await page.locator('#cursorTool').isHidden());
    await click(whip);
    await page.keyboard.press('Escape');
    assert(await page.locator('#cursorTool').isHidden());
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.tap(food);
    await page.tap(body);
    assert(await page.locator('#cursorTool').isHidden());
    assert(await page.locator('.person.selected .say').isVisible());
    const bubble = await page.locator('.person.selected .say').boundingBox();
    assert(bubble.x >= 0 && bubble.x + bubble.width <= 390);
    await shot('phone-food');
    assert.deepEqual(errors, []);
    console.log('PASS tool tracking, all four icons, dialogue rotation, combos, touch, Escape');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
