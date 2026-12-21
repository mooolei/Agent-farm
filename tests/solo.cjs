// Real single-player server with an empty process table and a fresh temporary home.
const { launch, out, until } = require('./ui.cjs');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const home = fs.mkdtempSync(path.join(tmpdir(), 'farm-solo-'));
const state = path.join(home, 'agent-farm');
const start = async (...flags) => {
  const child = spawn(
    'python3',
    [
      '-Bu',
      '-c',
      `
import observe, server
observe.process_activity=lambda previous, now: ({},set(),[],dict(cores=0, rss=0, io=0, gpu=0, processes=0))
server.main()`,
      '--port',
      '0',
      ...flags,
    ],
    {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, HOME: home, XDG_STATE_HOME: home },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  const exit = new Promise((resolve) => child.once('close', resolve));
  const close = async () => {
    child.kill('SIGTERM');
    assert.equal(await exit, 0);
  };
  let url;
  for await (const line of createInterface({ input: child.stdout })) {
    url ||= line.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
    if (url && line.includes('members:')) return { url, close };
  }
  await close();
  throw Error('The test farm did not open');
};

(async () => {
  const browser = await launch();
  let instance, page;
  const errors = [];
  async function open(...flags) {
    if (page) await page.close();
    if (instance) await instance.close();
    instance = await start(...flags);
    page = await browser.newPage({ viewport: { width: 1366, height: 804 }, locale: 'zh-CN' });
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
      if (!r.url().startsWith(instance.url)) errors.push(r.url());
    });
    await page.goto(instance.url);
    await page.waitForSelector('#health.ok');
  }
  const click = async (s) => {
    await page.locator(s).first().click();
    await page.waitForSelector('#details[aria-busy=true]', { state: 'detached' });
  };
  try {
    await open();
    await page.waitForSelector('#farmToggle');
    assert(
      await page.evaluate(
        () =>
          model.showNames === false &&
          model.user === undefined &&
          model.members.length === 0 &&
          model.town.status === 'local',
      ),
    );
    await until(page, () => garden.state()?.plaza && model.weather?.ts);
    const pair = await page.evaluate(() => [profile.game, profile.reels]);
    assert(pair.every((k) => k.length === 48));
    assert.equal(await page.locator('.gate-post').count(), 0);
    await click('#farmToggle');
    await click('#farmMenu [data-which=field]');
    await click('[data-farm=start]');
    await click('[data-farm=harvest]');
    await click('[data-farm=plant][data-which=carrot]');
    await click('[data-farm=water]');
    assert.equal(await page.evaluate(() => garden.state().slots[0].seconds), 60);
    await page.screenshot({ path: path.join(out, 'solo.png') });
    await click('#farmToggle');
    await click('#farmMenu [data-square=enter]');
    await click('[data-square=tend]');
    await until(page, () => garden.state().plaza.tree.watered);
    await click('[data-square=home]');
    await click('#farmToggle');
    await click('#farmMenu [data-cinema]');
    await page.waitForSelector('#filmDate:enabled');
    await page.uncheck('#filmRecord');
    await page.waitForSelector('#filmRecord:enabled:not(:checked)');
    await click('#filmClose');
    await open('--show-names');
    await until(page, () => garden.state()?.plaza?.tree.watered);
    assert(
      await page.evaluate(
        () => model.showNames && garden.state().coins === 24 && !garden.state().social,
      ),
    );
    assert.equal(await page.evaluate(() => garden.state().slots[0].seconds), 60);
    for (const [i, endpoint] of ['/api/game', '/api/reels'].entries()) {
      assert.equal(
        await page.evaluate(
          async ([endpoint, key]) =>
            (await fetch(endpoint, { headers: { 'X-Farm-Key': key } })).status,
          [endpoint, pair[i]],
        ),
        403,
      );
    }
    await click('#farmToggle');
    await click('#farmMenu [data-cinema]');
    await page.waitForSelector('#filmDate:enabled');
    assert.equal(await page.isChecked('#filmRecord'), false);
    await open('--no-game', '--no-reels', '--no-weather');
    assert(await page.evaluate(() => !profile.game && !profile.reels && !model.weather));
    assert(await page.isHidden('#farmToggle'));
    await click('[data-panel=rank]');
    assert.equal(await page.locator('[data-rank]').count(), 7);
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => [...addon.failed]), []);
    console.log(
      'PASS empty personal farm, local weather, solo plot and square, restart persistence, disabled recorder, credential rotation and opt-outs',
    );
  } catch (e) {
    await page?.screenshot({ path: path.join(out, 'solo-failed.png') }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
    if (instance) await instance.close();
    assert.deepEqual(fs.readdirSync(home), ['agent-farm']);
    const remove = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        const file = path.join(dir, name);
        const info = fs.lstatSync(file);
        assert.equal(info.uid, process.getuid());
        if (info.isDirectory()) remove(file);
        else {
          assert(info.isFile() && info.nlink === 1);
          fs.unlinkSync(file);
        }
      }
      fs.rmdirSync(dir);
    };
    remove(state);
    fs.rmdirSync(home);
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
