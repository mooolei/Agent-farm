// UI and protocol tests for the real game server with four simulated account mappings.
const market = require('./market.cjs');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const rid = () => randomBytes(16).toString('hex');
const wait = (p, s, hide = false) => p.waitForSelector(s, { state: hide ? 'hidden' : 'visible' });
const sync = (p) => p.evaluate(() => garden.refresh());
const selector = (op, ref) =>
  `[data-post="${op}"]` + (ref === undefined ? '' : `[data-ref="${ref}"]`);
const settled = (p) => p.waitForSelector('#details[aria-busy=true]', { state: 'detached' });
async function click(p, op, k) {
  const s = selector(op, k);
  await p.locator(s).first().click();
  await settled(p);
}
async function farm(p, op, k) {
  await p.click(
    '#details [data-farm="' + op + '"]' + (k === undefined ? '' : '[data-which="' + k + '"]'),
  );
  await settled(p);
}
async function setting(p, key, enabled = true) {
  await click(p, 'section', 'settings');
  await click(p, 'setting', key);
  await wait(p, selector('setting', key) + `[aria-checked="${enabled}"]`);
}
async function start(p) {
  await p.click('#beds .bed-sign');
  await farm(p, 'start');
  await p.click('.gate-post');
  await wait(p, selector('setting', 'enabled') + '[aria-checked=false]');
  await setting(p, 'enabled');
}
async function porch(p, name) {
  await sync(p);
  if (!(await p.isVisible('#townBar'))) await p.click('#townToggle');
  if (await p.isVisible('#townPopup')) await p.click('#townClose');
  await p.click(`.yard[data-neighbor="${name}"]`);
  await wait(p, '.porch[data-door]');
  const fit = await p.evaluate(() => {
    const r = $('townPopup').getBoundingClientRect(),
      v = $('view').getBoundingClientRect();
    return r.left >= v.left && r.top >= v.top && r.bottom <= v.bottom && r.right <= v.right;
  });
  assert.equal(fit, true);
}
async function send(p, data) {
  return p.evaluate(async (payload) => {
    const r = await fetch('/api/game', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Farm-Key': profile.game },
      body: JSON.stringify(payload),
    });
    return [r.status, await r.json().catch(() => null)];
  }, data);
}
const choice = (p, n) => p.getAttribute('.porch', 'data-door');
const game = async (p) => p.evaluate(() => garden.state());
const stale = async (p, gate) => {
  const [status] = await send(p, { op: 'gift', item: 'coffee', target: gate, rid: rid() });
  assert([400, 409].includes(status), 'stale gate ' + status);
};

market(async ({ open, control, shot }) => {
  const status = (who) => control('status', { who });
  const [a, b, c, r] = await Promise.all([
    open('shared'),
    open('bob', 1920, 1080),
    open('clover', 2558, 1270),
    open('root'),
  ]);
  await start(a);
  await a.click('#townToggle');
  await a.click('.yard[data-neighbor=bob]');
  await wait(a, '.post-closed');
  assert.equal(await a.locator('.porch button').count(), 0);
  await a.click('#townExit');
  await Promise.all([start(b), start(c), start(r)]);
  await setting(b, 'picking');
  await control('fund', { who: 'bob' });
  await sync(b);
  await click(b, 'dog');
  await farm(b, 'buy', 'pup');
  await farm(b, 'equip', 'pup');
  await b.click('.gate-post');
  await setting(b, 'guard');
  await shot(b, 'dog');
  await control('host', { who: 'bob' });
  await b.context().close();
  await porch(a, 'bob');
  const entrance = await choice(a);
  const [ok, detail] = await send(a, { op: 'porch', target: entrance });
  assert.equal(ok, 200);
  assert.deepEqual(
    Object.keys(detail.porch).sort(),
    ['target', 'guard', 'baskets', 'quotas', 'home', 'pet', 'picking'].sort(),
  );
  assert.equal(detail.porch.guard, true);
  assert.equal(detail.porch.baskets[0].crop, 'carrot');
  assert.equal(
    (await send(a, { op: 'gift', owner: 'alice', item: 'tea', target: entrance, rid: rid() }))[0],
    400,
  );
  assert.equal(
    (await send(a, { op: 'gift', item: 'command', target: entrance, rid: rid() }))[0],
    409,
  );
  assert.equal((await send(c, { op: 'gift', item: 'tea', target: entrance, rid: rid() }))[0], 400);
  await click(a, 'mode', 'greet');
  await click(a, 'visit', 'heart');
  await wait(a, '.post-trip[data-effect=visit]');
  await a.waitForTimeout(1410);
  await shot(a, 'visiting');
  await wait(a, '.post-trip', true);
  assert.match(await a.textContent('#townInfo'), /托管/);
  assert.equal(await a.isDisabled(selector('mode', 'greet')), true);
  await click(a, 'mode', 'gifts');
  await shot(a, 'gift-options');
  await click(a, 'gift', 'chicken');
  await wait(a, '.post-trip[data-effect=gift]');
  await a.waitForTimeout(405);
  await shot(a, 'courier');
  await wait(a, selector('mode', 'gifts') + ':disabled');
  assert.equal((await status('bob')).social.pantry.chicken, 1);
  const bobMail = (await status('bob')).social;
  assert.equal(bobMail.unread, 2);
  const msg = bobMail.letters.find((x) => x.kind === 'gift');
  assert.equal((await send(c, { op: 'seen', letter: msg.id, rid: rid() }))[0], 409);
  await control('jump', { who: 'alice', seconds: 86400 });
  const back = await open('bob', 1920, 1080);
  await wait(back, '.gate-post b');
  assert.equal(await back.textContent('.gate-post b'), '2');
  await back.click('.gate-post');
  await click(back, 'choose', msg.id);
  await shot(back, 'letter');
  await click(back, 'reply', 'coffee');
  await wait(back, '.post-trip[data-effect=reply]');
  await click(back, 'readall');
  await wait(back, '.gate-post b', true);
  assert.equal((await status('alice')).social.pantry.coffee, 1);
  await sync(a);
  const reply = {
    op: 'reply',
    letter: msg.id,
    target: (await game(back)).social.letters.find((x) => x.id === msg.id).target,
    item: 'tea',
    rid: rid(),
  };
  assert.equal((await send(back, reply))[0], 409);
  await click(back, 'section', 'snacks');
  await shot(back, 'treats');
  await click(back, 'home');
  await farm(back, 'plot', 1);
  await farm(back, 'plant', 'tomato');
  await back.click('.gate-post');
  await click(back, 'section', 'snacks');
  await click(back, 'eat', 'chicken');
  assert.equal((await status('bob')).slots[1].seconds, 15);
  console.log(
    'PASS mutual opt-in, visit/return, hosted delivery with browser closed, next day return, mark read, pantry and forgery rejection',
  );
  await control('roll', { value: 0 });
  await porch(a, 'bob');
  await click(a, 'mode', 'pick');
  await shot(a, 'guard');
  await click(a, 'pick', '0');
  await wait(a, '.post-dog');
  await a.waitForTimeout(300);
  assert.equal(await a.locator('.post-print:visible').count(), 6);
  await shot(a, 'caught');
  await wait(a, '.post-trip', true);
  assert.equal((await status('bob')).slots[0].picked, false);
  assert.equal((await status('alice')).bag.carrot, 4);
  await wait(a, selector('mode', 'pick') + ':disabled');
  await control('roll', { value: 99 });
  await Promise.all([porch(c, 'bob'), porch(r, 'bob')]);
  await Promise.all([click(c, 'mode', 'pick'), click(r, 'mode', 'pick')]);
  await Promise.all([click(c, 'pick', '0'), click(r, 'pick', '0')]);
  const counts = [(await status('clover')).bag.carrot, (await status('root')).bag.carrot];
  assert.deepEqual(counts.slice().sort(), [4, 5]);
  const won = counts[0] === 5 ? c : r;
  await wait(won, '.post-trip[data-effect=pick]');
  await won.waitForTimeout(980);
  await shot(won, 'picked');
  await click(back, 'home');
  await farm(back, 'plot', 0);
  await farm(back, 'harvest', 0);
  assert.equal((await status('bob')).harvests.carrot, 1);
  await back.click('.gate-post');
  await shot(back, 'tracks');
  assert.equal(
    (await status('bob')).social.letters.filter((l) => l.kind === 'caught' || l.kind === 'pick')
      .length,
    2,
  );
  console.log(
    'PASS actual gate dog rejection, 2-browser race for one bonus, host harvest protected',
  );
  await porch(a, 'bob');
  const old = await choice(a);
  await setting(back, 'quiet');
  await stale(a, old);
  await sync(a);
  await wait(a, '.porch', true);
  await wait(a, '.post-closed');
  await setting(back, 'quiet', false);
  await sync(a);
  await wait(a, '.porch');
  assert.notEqual(await choice(a), old);
  await click(back, 'section', 'mail');
  await click(back, 'mute', msg.id);
  await sync(a);
  await wait(a, '.post-closed');
  await click(back, 'section', 'settings');
  await click(back, 'unmute');
  await sync(a);
  await wait(a, '.porch');
  const saved = await choice(a);
  await control('share', { who: 'bob', on: false });
  await stale(a, saved);
  await wait(a, '.yard[data-neighbor=bob]', true);
  await wait(a, '.porch', true);
  await sync(back);
  assert.equal((await game(back)).social.live, false);
  await shot(back, 'paused');
  await control('share', { who: 'bob', on: true });
  await wait(a, '.yard[data-neighbor=bob]');
  await porch(a, 'bob');
  assert.notEqual(await choice(a), saved);
  await control('restart');
  await sync(a);
  await sync(back);
  await stale(a, saved);
  await wait(a, '.porch');
  const rootOld = await choice(a);
  await control('expire');
  await stale(a, rootOld);
  await sync(a);
  await wait(a, '.post-open');
  assert.equal((await game(a)).social.live, false);
  assert.equal(await a.locator('[data-door]').count(), 0);
  await control('pulse');
  await sync(a);
  await wait(a, '.porch');
  await control('offline', { who: 'alice' });
  await sync(a);
  await wait(a, '.porch', true);
  await control('online', { who: 'alice' });
  await sync(a);
  await wait(a, '.porch');
  console.log(
    'PASS do-not-disturb, per-peer mute, town-off, old card, restart, expiry, missing game service and reconnect',
  );
  await control('neighbors', { count: 124 });
  await wait(a, '#townNext');
  await shot(a, 'page1');
  const exposed = await a.evaluate(() =>
    model.town.neighbors.map((n) => Object.keys(n).sort().join(',')),
  );
  assert.equal(exposed.length, 127);
  assert.deepEqual([...new Set(exposed)], ['idle,job,name,phase,wait,work']);
  await a.click('#townNext');
  await wait(a, '#townPopup', true);
  assert.equal(await a.locator('[data-door]').count(), 0);
  await a.locator('.yard').first().click();
  await wait(a, '.post-closed');
  await shot(a, 'page2');
  await a.click('#townExit');
  await a.click('.gate-post');
  await wait(a, '.post-letter');
  const lettersBefore = (await status('alice')).social.letters;
  const demo = await open('alice', 1440, 900, null, '/?town=demo');
  await wait(demo, '.yard');
  await demo.locator('.yard').first().click();
  await click(demo, 'demo', 'gift');
  await wait(demo, '.post-trip');
  await shot(demo, 'demo');
  assert.deepEqual((await status('alice')).social.letters, lettersBefore);
  assert.equal(
    await demo.evaluate(() =>
      performance.getEntriesByType('resource').some((e) => e.name.includes('/api/game')),
    ),
    false,
  );
  await demo.context().close();
  await r.emulateMedia({ reducedMotion: 'reduce' });
  await porch(r, 'alice');
  await click(r, 'mode', 'gifts');
  await click(r, 'gift', 'tea');
  assert.equal(await r.isVisible('.post-trip'), false);
  assert.equal((await status('alice')).social.pantry.tea, 1);
  await sync(a);
  const ref = (await status('alice')).social.letters.find(
    (x) => x.kind === 'gift' && x.incoming,
  ).id;
  await click(a, 'choose', ref);
  await control('shift', { who: 'alice', to: 'clover' });
  await wait(a, '#metrics:has-text("clover")');
  assert.equal(await a.locator('[data-post=reply],.post-letter,.porch').count(), 0);
  await wait(a, '.gate-post');
  await a.click('.gate-post');
  assert.equal(await a.locator(`[data-letter="${ref}"]`).count(), 0);
  await shot(a, 'switched');
  for (const p of [a, back, c, r])
    assert.deepEqual(await p.evaluate(() => Array.from(addon.failed)), []);
  console.log(
    'PASS six-field neighbors with 127 entries, paged cards, isolated demo, reduced motion, root gift and switched account cleanup',
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
