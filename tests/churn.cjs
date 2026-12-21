// Race separately authenticated tabs using ordinary in-page browser requests.
const assert = require('node:assert/strict');
const market = require('./market.cjs');
const { randomBytes } = require('node:crypto');
const rid = () => randomBytes(16).toString('hex');
function send(p, cmd) {
  return p.evaluate(async (payload) => {
    const r = await fetch('/api/game', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Farm-Key': profile.game },
      body: JSON.stringify(payload),
    });
    return {
      status: r.status,
      ...(r.headers.get('content-type').includes('json') ? await r.json() : {}),
    };
  }, cmd);
}
market(async ({ open, control, shot }) => {
  const labels = ['alice', 'bob', 'clover', 'root'];
  const pages = await Promise.all(
    Array.from({ length: 12 }, (_, i) => open(i === 4 ? 'shared' : labels[i % 4])),
  );
  await Promise.all(pages.map((p) => p.waitForSelector('#farmToggle')));
  const welcome = { rid: rid(), op: 'start' };
  const starts = await Promise.all(pages.map((p) => send(p, welcome)));
  const tags = starts.map((r) => r.farm.tag);
  assert.equal(new Set(tags).size, 4);
  for (let i = 0; i < 12; i++) assert.equal(tags[i], tags[i % 4]);
  await pages[0].waitForTimeout(1150);
  const receipts = await Promise.all(
    pages.flatMap((p, i) =>
      Array.from({ length: 4 }, () => {
        return send(p, {
          op: 'harvest',
          rid: rid(),
          slot: 0,
          cycle: starts[i].farm.slots[0].cycle,
        });
      }),
    ),
  );
  assert.equal(receipts.filter((r) => r.status === 200).length, 4);
  assert.equal(receipts.filter((r) => r.status === 409).length, 44);
  for (const who of labels) {
    const f = await control('status', { who });
    assert.equal(f.coins, 24);
    assert.equal(f.harvests.carrot, 1);
  }
  const old = pages[0];
  await old.waitForTimeout(1100);
  const key = await old.evaluate(() => profile.game);
  assert.equal((await send(old, { op: 'buy', item: 'lamp', rid: rid() })).ok, true);
  await old.evaluate(() => garden.refresh());
  await old.click('#farmToggle');
  await old.click('#farmMenu [data-which=bag]');
  await old.waitForSelector('#gardenPanel [data-which=lamp]');
  await control('shift', { who: 'alice', to: 'bob' });
  await old.waitForSelector('#metrics:has-text("bob")');
  assert.equal(await old.evaluate(() => profile.owner), 'bob');
  await old.waitForSelector('#farmToggle');
  assert.equal(await old.isVisible('#gardenPanel'), false);
  const stale = await old.evaluate(
    async ({ key, rid }) =>
      (
        await fetch('/api/game', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Farm-Key': key },
          body: JSON.stringify({ op: 'buy', rid, item: 'lamp' }),
        })
      ).status,
    { key, rid: rid() },
  );
  assert.equal(stale, 403);
  assert.equal((await control('status', { who: 'bob' })).coins, 24);
  assert.equal((await control('status', { who: 'alice' })).coins, 4);
  await shot(old, 'switched');
  console.log(
    'PASS 12 simultaneous Chromium contexts, 4 households, 2 paths, 48 harvest attempts / 4 awards, stale browser credential blocked after switch',
  );
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
