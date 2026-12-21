// Use only in-memory fixtures or isolated local test servers. Never record a live session.
const { chromium } = require('playwright');
const { mkdirSync, mkdtempSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const base = 'http://farm.test/';
const out = process.env.OUT || mkdtempSync(path.join(tmpdir(), 'farm-ui-'));
mkdirSync(out, { recursive: true });
const launch = () =>
  chromium.launch({ executablePath: process.env.CHROME || undefined, headless: true });

async function mockFarm(page, view = {}) {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://farm.test') return route.abort();
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (name === 'api/snapshot') {
      const ts = Math.floor(Date.now() / 1000);
      const members = ['work', 'idle', 'work'].map((state, i) => ({
        id: 'user' + i,
        name: 'Codex-0' + (i + 1),
        kind: 'Codex',
        project: '像素菜园',
        state,
        action: '读取文件',
        title: '演示任务',
        source: '测试',
        events: [],
        start: ts - 300,
        last: ts - 60,
        today: { work: 200 },
      }));
      return route.fulfill({
        json: {
          ts,
          showNames: view.showNames,
          user: view.user,
          town: view.town,
          members,
          warnings: [],
          resources: { cores: 1, gpu: 0, io: 1, rss: 2, processes: 5 },
          ranks: members.map((m) => ({ id: m.id, name: m.name, work: 200 })),
        },
      });
    }
    if (!/^[\w-]+\.(html|css|js|png|svg)$/.test(name)) return route.abort();
    return route.fulfill({ path: path.join(__dirname, '..', 'web', name) });
  });
}
// Poll from Node. The page deliberately disallows evaluating strings as scripts.
async function until(page, predicate, timeout = 14000) {
  const end = Date.now() + timeout;
  do {
    if (await page.evaluate(predicate)) return;
    await page.waitForTimeout(75);
  } while (Date.now() < end);
  throw Error('Timed out observing ' + predicate);
}
module.exports = { launch, base, out, mockFarm, until };
