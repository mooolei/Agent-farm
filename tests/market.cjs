const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.OUT ||= require('./ui.cjs').out;
module.exports = async function market(test, fullTown = false) {
  const child = spawn(
    'python3',
    ['-Bu', 'tests/market_server.py', ...(fullTown ? ['--full-browser-town'] : [])],
    {
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  );
  const exit = new Promise((resolve) => child.once('close', resolve));
  const io = createInterface({ input: child.stdout });
  const next = io[Symbol.asyncIterator]();
  const receive = async () => {
    for (;;) {
      const { done, value } = await next.next();
      if (done) throw Error('market stopped');
      if (!value.startsWith('@market ')) {
        console.log(value);
        continue;
      }
      const data = JSON.parse(value.slice(8));
      if (data.error) throw Error(data.error);
      return data;
    }
  };
  const control = async (op, params = {}) => {
    child.stdin.write(JSON.stringify({ op, ...params }) + '\n');
    return receive();
  };
  let browser;
  try {
    const ports = await receive();
    console.log('Fixture ready', ports);
    const base = (name) => 'http://127.0.0.1:' + ports[name];
    browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
    const errors = [];
    const open = async (name, width = 1440, height = 900, context = null, route = '/') => {
      const ctx =
        context || (await browser.newContext({ viewport: { width, height }, locale: 'zh-CN' }));
      const page = await ctx.newPage();
      page.setDefaultTimeout(8500);
      page.on('pageerror', (e) => {
        errors.push(e.message);
        console.log(e.stack);
      });
      page.on('request', (r) => {
        if (
          !r.url().startsWith('blob:') &&
          !Object.keys(ports).some((k) => r.url().startsWith(base(k) + '/'))
        )
          errors.push(r.url());
      });
      page.on('console', (m) => {
        if (m.type() === 'warning') console.log('warning', m.text());
      });
      await page.goto(base(name) + route);
      await page.waitForSelector(route.includes('town=demo') ? '#health.demo' : '#health.ok');
      return page;
    };
    const shot = async (p, file) =>
      p.screenshot({ path: path.join(process.env.OUT, file + '.png') });
    try {
      await test({ open, control, base, shot, browser });
    } catch (err) {
      for (const [i, c] of browser.contexts().entries()) {
        const p = c.pages()[0];
        if (p) await shot(p, 'diagnose-' + i).catch(() => {});
      }
      throw err;
    }
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    child.stdin.end();
    assert.equal(await exit, 0);
  }
};
