// Launch the exact download-and-play command. Only synthetic residents, even on a shared host.
const { launch, out, until } = require('./ui.cjs');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { mkdtempSync, readdirSync, rmdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'festival-'));
  const child = spawn('python3', ['-Bu', 'demo.py'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, TMPDIR: folder, HOME: folder, XDG_STATE_HOME: folder },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exit = new Promise((resolve) => child.once('close', resolve));
  let browser, page;
  const issues = [];
  try {
    const addresses = new Map();
    for await (const line of createInterface({ input: child.stdout })) {
      const m = line.match(/^(\S+)\s+(http:\/\/127\.0\.0\.1:\d+\/)$/);
      if (m) addresses.set(m[1], m[2]);
      if (line.startsWith('按 Ctrl+C')) break;
    }
    assert.equal(addresses.size, 4);
    browser = await launch();
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: 'zh-CN',
    });
    context.setDefaultTimeout(12000);
    context.on('page', (p) => p.on('pageerror', (e) => issues.push(e.message)));
    context.on('request', (r) => {
      if (
        !r.url().startsWith('blob:') &&
        ![...addresses.values()].some((base) => r.url().startsWith(base))
      )
        issues.push(r.url());
    });
    page = await context.newPage();
    const click = (s) => page.locator(s).first().click();
    const shot = async (name) => {
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(out, name + '.png') });
    };
    await page.goto(addresses.get('橘子'));
    await page.waitForSelector('.gate-post');
    assert.equal(await page.innerText('#health'), '试玩中');
    assert.equal(await page.evaluate(() => model.user), '橘子');
    await shot('home');
    await click('#health');
    assert.equal(await page.locator('#content a').count(), 3);
    const [friend] = await Promise.all([
      context.waitForEvent('page'),
      click('#content a:has-text("小满")'),
    ]);
    await friend.waitForSelector('.gate-post');
    assert.equal(friend.url(), addresses.get('小满'));
    assert.notEqual(
      await page.evaluate(() => profile.game),
      await friend.evaluate(() => profile.game),
    );
    await click('#dismiss');
    await click('.gate-post');
    await click('[data-post=choose]');
    await shot('gift');
    await click('[data-post=reply][data-ref=coffee]');
    await until(friend, () => garden.state().social.pantry.coffee === 1);
    await click('#farmToggle');
    await click('#farmMenu [data-square=enter]');
    await page.waitForSelector('.park-lot.tree');
    await click('[data-square=tend]');
    await until(page, () => garden.state().plaza.tree.watered);
    await shot('square');
    await click('.park-lot.bridge');
    await click('[data-square=donate][data-arg="wood:3"]');
    await page.waitForSelector('.park-lot.bridge:not(.unfinished)');
    await until(friend, () => garden.state().plaza.sites.bridge.finished);
    await shot('bridge');
    await click('[data-square=home]');
    await click('#farmToggle');
    await click('#farmMenu [data-cinema]');
    await page.selectOption('#filmDate', '2026-12-23');
    await page.waitForSelector('#filmRange:has-text("285 / 288")');
    await page.fill('#filmSeek', '144');
    await shot('yesterday');
    await click('#filmExport');
    await page.waitForSelector('#filmSave', { timeout: 75000 });
    const [download] = await Promise.all([page.waitForEvent('download'), click('#filmSave')]);
    assert.equal(download.suggestedFilename(), 'farm-2026-12-23.gif');
    await download.saveAs(path.join(out, download.suggestedFilename()));
    assert.deepEqual(issues, []);
    assert.deepEqual(await page.evaluate(() => [...addon.failed]), []);
    console.log(
      'PASS winter festival, four fictional households, second window, return gift, tree, shared bridge, yesterday and GIF',
    );
  } catch (err) {
    await page?.screenshot({ path: path.join(out, 'diagnose.png') }).catch(() => {});
    console.error(issues);
    throw err;
  } finally {
    if (browser) await browser.close();
    child.kill('SIGINT');
    assert.equal(await exit, 0);
    assert.deepEqual(readdirSync(folder), []);
    rmdirSync(folder);
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
