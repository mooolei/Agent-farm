// One browser storage partition per virtual household. One real Linux test user.
const market = require('./market.cjs');
const { until } = require('./ui.cjs');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const rid = () => randomBytes(16).toString('hex');
const names = [
  'alice',
  'bob',
  'clover',
  'root',
  ...Array.from({ length: 28 }, (_, i) => 'yard' + String(i).padStart(2, '0')),
];
const n = names.length;
const prev = (i) => (i + n - 1) % n;
const next = (i) => (i + 1) % n;
async function call(p, body = null, want = 200) {
  const [status, result] = await p.evaluate(async (q) => {
    const headers = { 'X-Farm-Key': profile.game };
    const opts = q
      ? {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(q),
        }
      : { headers };
    const r = await fetch('/api/game', opts);
    return [r.status, await r.json().catch(() => null)];
  }, body);
  assert.equal(status, want, JSON.stringify([p.url(), body?.op, status, result?.reason]));
  if (want === 200) assert(result.ok);
  return result?.farm;
}
market(async ({ open, shot, browser }) => {
  const pages = [];
  // Ramp up renderers in groups, then exercise all 32 windows at once.
  for (let i = 0; i < n; i += 4) {
    const batch = await Promise.all(
      names.slice(i, i + 4).map((name) => open(name === 'alice' ? 'shared' : name)),
    );
    for (const p of batch) p.setDefaultTimeout(16000);
    pages.push(...batch);
  }
  const all = (fn) => Promise.all(pages.map(fn));
  assert.equal(browser.contexts().length, n);
  const initial = await all(async (p) => {
    await p.waitForSelector('#farmToggle');
    return p.evaluate(() => [profile.owner, profile.game, profile.reels, garden.state().tag]);
  });
  assert.deepEqual(
    initial.map((c) => c[0]),
    names,
  );
  for (let j = 1; j < 4; j++) assert.equal(new Set(initial.map((c) => c[j])).size, n);
  console.log('PASS 32 active Chromium profiles with separate game and film credentials');
  await all((p) => p.click('#beds .bed-sign'));
  await all((p) => p.click('#details [data-farm=start]'));
  await all((p) => p.waitForSelector('#details [data-farm=harvest]'));
  const turnOn = { op: 'setting', option: 'enabled', on: true, rid: rid() };
  await all((p) => call(p, turnOn));
  const first = await all((p) => call(p));
  const gate = first.map((f, i) => {
    assert.equal(f.social.letters.length, 0);
    assert.equal(f.social.yards.length, n - 1);
    assert.equal(f.tag, initial[i][3]);
    return f.social.yards.find((y) => y.name === names[next(i)]).target;
  });
  assert.equal(new Set(gate).size, n);
  const gifts = gate.map((target) => ({ op: 'gift', target, item: 'chicken', rid: rid() }));
  await all((p, i) => Promise.all([call(p, gifts[i]), call(p, gifts[i])]));
  const sent = await all((p) => call(p));
  const letters = sent.map((f, i) => {
    assert.equal(f.social.letters.length, 2);
    assert.equal(f.social.pantry.chicken, 1);
    const received = f.social.letters.find((l) => l.incoming);
    assert.equal(received.peer, names[prev(i)]);
    return received;
  });
  assert.equal(new Set(letters.map((l) => l.id)).size, n);
  await all((p, i) => call(p, { op: 'seen', letter: letters[(i + 2) % n].id, rid: rid() }, 409));
  const cross = await all((p, i) =>
    p.evaluate(
      async (key) => (await fetch('/api/game', { headers: { 'X-Farm-Key': key } })).status,
      initial[next(i)][1],
    ),
  );
  assert(cross.every((s) => s === 403));
  await all((p, i) =>
    call(p, {
      op: 'reply',
      item: 'coffee',
      target: letters[i].target,
      letter: letters[i].id,
      rid: rid(),
    }),
  );
  await all((p) => call(p, { op: 'tend', rid: rid() }));
  const final = await all((p) => call(p));
  for (const [i, f] of final.entries()) {
    assert.equal(f.social.pantry.chicken, 1);
    assert.equal(f.social.pantry.coffee, 1);
    assert.equal(f.social.letters.length, 4);
    for (const l of f.social.letters) {
      assert.equal(l.peer, names[(l.kind === 'gift') === l.incoming ? prev(i) : next(i)]);
      const echo = final[names.indexOf(l.peer)].social.letters.find((m) => m.id === l.id);
      assert.equal(echo.peer, names[i]);
      assert.equal(echo.incoming, !l.incoming);
      if (l.kind === 'gift') assert(l.answered);
    }
    assert.equal(f.plaza.tree.growth, n);
  }
  await all((p) => p.evaluate(() => garden.refresh()));
  await all((p) => until(p, () => garden.state().social.letters.length === 4));
  await all((p) => p.click('.gate-post'));
  await all((p) => until(p, () => document.querySelectorAll('.post-letter').length === 4));
  const visible = await all((p) =>
    p.locator('.post-letter').evaluateAll((list) => list.map((el) => el.dataset.letter)),
  );
  for (let i = 0; i < n; i++)
    assert.deepEqual(visible[i].sort(), final[i].social.letters.map((l) => l.id).sort());
  await shot(pages[0], 'ring-first');
  await shot(pages[3], 'ring-root');
  await shot(pages[n - 1], 'ring-last');
  console.log(
    'PASS 32 senders, 32 duplicate retries, 32 replies, 32 wrong letter IDs, 32 foreign keys, 128 verified DOM mail entries and exactly 32 tree participants',
  );
}, true).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
