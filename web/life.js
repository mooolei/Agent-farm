'use strict';

// Read only the current farm, with fictional weather in the offline story.
globalThis.life = (() => {
  const characters = [
    [
      '老实人',
      '一行一行来，稳当！',
      '鸡腿我分你一半。',
      '咖啡放在左手边啦。',
      '奶茶收好，谢谢你！',
      '有个细节想请你定。',
      '都核对过啦，交卷！',
      '我把工具擦干净了。',
    ],
    [
      '暴躁型',
      '鞭子放下，键盘拿来！',
      '鸡腿可以，别催！',
      '咖啡要双份，快！',
      '奶茶没少冰吧？',
      '快来拍板！',
      '搞定！谁说不行？',
      '我去溪边消消气。',
    ],
    [
      '摆烂型',
      '再给我五分钟嘛。',
      '鸡腿到，猫就醒。',
      '咖啡能换个枕头吗？',
      '奶茶配摇椅，绝了！',
      '等你回信，顺便晒太阳。',
      '下班！树荫归我了。',
      '醒着也算午休吧？',
    ],
    [
      '卷王型',
      '我早开第二块田了！',
      '鸡腿是我的加速包！',
      '咖啡就位，继续冲！',
      '奶茶续上，再来一轮！',
      '就等你点头，随时开跑。',
      '交卷！下一个呢？',
      '连梦里都在画图。',
    ],
    [
      '戏精型',
      '这出戏还差个替身！',
      '鸡腿奖颁给本喵！',
      '咖啡，今夜的男主角！',
      '奶茶登场，全场起立！',
      '导演，下一幕怎么演？',
      '谢幕！掌声在哪里？',
      '幕间休息，禁止剧透。',
    ],
  ];
  const scene = { whip: 1, food: 2, coffee: 3, tea: 4, wait: 5, done: 6, idle: 7 };
  const role = (id) => characters[hash(id) % characters.length];
  const bond = () => (memory ||= new Map(Object.entries(get('bonds', {}))));
  let memory,
    lastLayout,
    weatherKey = '',
    prior = null,
    previousDemo = false,
    lastMinute = null;
  let bulletin = '',
    bulletins = [],
    lastTotals,
    lastSlot = -1,
    lastRare = '',
    observed = [];
  const cooldown = new Map(),
    seen = new Set(),
    walkers = new Map();
  const piece = (n, cls = '') =>
    '<span class="breeze ' + cls + '" style="' + tile(n) + '" aria-hidden="true"></span>';
  const level = (id) => Number(bond().get(id)) || 0;
  const still = () => !opts.life || document.hidden || document.body.classList.contains('still');
  function lines(m, key) {
    if (!m || m.state === 'job') return replies[key];
    const r = role(m.id),
      lead = r[scene[key]];
    const extra = {
      wait: ['回信到了记得叫我！', '路口的灯给你留着。'],
      done: ['这一轮收好啦。', '总算能伸个懒腰！'],
      idle: ['先去河边坐坐。', '太阳暖烘烘的。'],
    };
    return [...new Set([lead, ...(replies[key] || extra[key] || [])])];
  }
  function card(m) {
    if (!opts.life || m.state === 'job') return '';
    const points = level(m.id);
    const tier = points >= 12 ? '挚友' : points >= 5 ? '玩伴' : points >= 2 ? '熟人' : '初识';
    const hint =
      points >= 12
        ? '已解锁服饰'
        : points >= 5
          ? '12 颗心解锁服饰'
          : points >= 2
            ? '5 颗心解锁欢呼'
            : '2 颗心解锁爱心';
    const r = role(m.id);
    const speech =
      m.state === 'wait' ? r[5] : m.state === 'idle' ? r[m.action === '本轮完成' ? 6 : 7] : '';
    return `<div class="nature" title="投喂增加亲密度，跨日保留。\n${hint}"><strong>${r[0]}</strong>
      <span>♥ ${points} · ${tier}</span><small>${hint}</small>${speech ? '<p>' + speech + '</p>' : ''}</div>`;
  }
  function chase(m, b) {
    if (!pointer || still() || !b) return;
    $('chaser')?.remove();
    const chaser = document.createElement('div');
    chaser.id = 'chaser';
    chaser.innerHTML = sprite(m, true) + icon('whip');
    document.body.append(chaser);
    const rect = b.getBoundingClientRect(),
      start = performance.now();
    let x = rect.left,
      y = rect.top;
    function step(t) {
      if (!chaser.isConnected || !pointer || still() || t - start > 1850) return chaser.remove();
      x += 0.12 * (clamp(pointer.x - 54, 0, innerWidth - 70) - x);
      y += 0.12 * (clamp(pointer.y - 48, 0, innerHeight - 60) - y);
      chaser.style.transform = `translate3d(${x}px,${y}px,0)`;
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  function interact(m, type, combo, group) {
    if (m.state === 'job') return;
    const b = nodeFor(m.id);
    if (type === 'food') {
      const n = Math.min(9999, level(m.id) + 1);
      bond().set(m.id, n);
      addon('garden', 'feed', m);
      if (!group) save();
      if (!group && opts.life && [2, 5, 12].includes(n))
        toast(n === 2 ? '小心心解锁！' : n === 5 ? '已学会欢呼！' : '解锁挚友服饰！');
      if (b) b.dataset.bond = n >= 5 ? 'cheer' : n >= 2 ? 'heart' : '';
    }
    if (!group && (combo === 5 || combo === 20 || combo === 50)) chase(m, b);
  }
  function save() {
    if (memory) put('bonds', Object.fromEntries(memory));
  }
  function merge(values) {
    let changed = false;
    for (const m of model.members) {
      const n = values[m.friend] || 0;
      if (n > level(m.id)) {
        bond().set(m.id, n);
        changed = true;
      }
    }
    if (changed) save();
  }
  // Joining a feed, replaying a cached response, or missing a span are baselines.
  function changes(old, next, connected) {
    if (
      !connected ||
      !old.ts ||
      !next.ts ||
      next.ts <= old.ts ||
      next.ts - old.ts > 15 ||
      next.user !== old.user ||
      next.warnings?.length ||
      old.warnings?.length
    )
      return [];
    const previous = new Map(old.members.filter((m) => m.state !== 'job').map((m) => [m.id, m]));
    const out = [];
    for (const m of next.members) {
      if (m.state === 'job') continue;
      const p = previous.get(m.id);
      previous.delete(m.id);
      let type;
      if (!p) type = 'join';
      else if (m.state === p.state) continue;
      else if (m.state === 'wait') type = 'wait';
      else if (m.state === 'idle') {
        const confirmed =
          p.state === 'work' &&
          m.action === '本轮完成' &&
          m.last >= old.ts - 1 &&
          m.last <= next.ts + 1 &&
          (!p.round || p.round === m.round);
        type = confirmed ? 'done' : 'idle';
      } else if (['unknown', 'error'].includes(m.state)) type = 'unknown';
      if (type)
        out.push({
          type,
          m,
          key:
            type === 'done'
              ? ['done', m.id, m.round || m.last].join('/')
              : [type, m.id, next.ts].join('/'),
        });
    }
    for (const m of previous.values())
      out.push({ type: 'leave', m, key: 'leave/' + m.id + '/' + next.ts });
    return out;
  }
  function transitions(events) {
    const visible = events.filter((e) => ['wait', 'join', 'done'].includes(e.type));
    if (!opts.life || document.hidden) return;
    if (visible.length > 3) {
      let count = (type) => visible.filter((e) => e.type === type).length;
      const joined = visible.filter((e) => e.type === 'join' && e.m.parent).length;
      toast(
        [
          joined && joined + ' 位小帮手加入',
          count('join') - joined && count('join') - joined + ' 位成员加入',
          count('wait') && count('wait') + ' 位成员待回复',
          count('done') && count('done') + ' 位成员完成本轮',
        ]
          .filter(Boolean)
          .join(' · '),
      );
    } else if (opts.chat && !mode && !$('modal').open) {
      for (const { m, type } of visible) {
        const el = nodeFor(m.id);
        if (el && !animationTimers.has(m.id))
          effect(m, type, type === 'join' ? '来帮忙啦！' : nextReply(el, type, m));
      }
    }
  }
  function observe(old, next, connected) {
    const demo = town.demo();
    observed = changes(old, next, connected && !!prior && demo === previousDemo).filter((e) => {
      if (seen.has(e.key)) return false;
      seen.add(e.key);
      if (seen.size > 1024) seen.delete(seen.values().next().value);
      return true;
    });
    prior = next.ts;
    previousDemo = demo;
    transitions(observed);
    broadcast(next.ts);
    paint();
    if (panel === 'sky') report();
  }
  function disconnect() {
    prior = null;
    observed = [];
    lastTotals = null;
    lastMinute = null;
    bulletin = '';
    bulletins = [];
    $('radio').hidden = true;
    $('waiting').hidden = true;
    paint();
    if (panel === 'sky') report();
  }
  function say(key, text, t) {
    if (!opts.life || !opts.radio || document.hidden || (cooldown.get(key) || 0) > t) return false;
    cooldown.set(key, t + 95);
    bulletin = (town.demo() ? '示例 · ' : '') + text;
    if (bulletins[0]?.[0] === hm(t) && ['cat', 'job', 'work', 'night'].includes(bulletins[0][2]))
      bulletins.shift();
    bulletins.unshift([hm(t), bulletin, key]);
    bulletins.length = Math.min(6, bulletins.length);
    set($('radio'), icon('horn') + '<span>' + bulletin + '</span>');
    $('radio').title = bulletin;
    $('radio').hidden = false;
    return true;
  }
  function counts() {
    const totals = { work: 0, job: 0, wait: 0, idle: 0 };
    if (!town.demo())
      for (const m of model.members) if (Object.hasOwn(totals, m.state)) totals[m.state]++;
    const neighbors = town.neighbors();
    for (const row of neighbors) for (const k of Object.keys(totals)) totals[k] += row[k];
    return { ...totals, others: neighbors.reduce((s, x) => s + x.job, 0), demo: town.demo() };
  }
  // All visitors in one ten-minute window share the same little surprise.
  function rare(t) {
    // The public calendar takes precedence over local surprises in a live town.
    if (profile.game && !town.demo()) {
      const day = globalThis.garden?.state()?.plaza;
      const events = day?.events || [];
      const live = (key) => events.some((e) => e.kind === key && e.start <= t && t < e.end);
      return live('meteor') ? 'meteor' : live('trader') ? 'merchant' : '';
    }
    const slot = Math.floor(t / 600),
      seed = hash('breeze/' + slot) % 19;
    if (seed < 3) return 'meteor';
    if (seed === 5 || seed === 10) return 'merchant';
    return '';
  }
  function calendar(prior, day) {
    if (!profile.game || town.demo() || !online) return;
    lastRare = rare(day?.now || now());
    if (prior && day && day.now >= prior.now && day.now - prior.now <= 12) {
      const starting = day.events.find(
        (e) => e.active && e.start > prior.now && e.start <= day.now,
      );
      if (starting) {
        const notes = {
          meteor: '广场上空有流星雨，来星光集市许愿吧。',
          trader: '神秘商人到广场了，带来了特价种子。',
          snow: '中央树挂上星星啦，来广场领圣诞小礼物。',
          spring: '新春灯会开场，来广场看烟花吧！',
        };
        if (notes[starting.kind]) say(starting.kind, notes[starting.kind], day.now);
      }
    }
    paint();
    if (panel === 'sky') report();
  }
  function broadcast(t) {
    const totals = counts(),
      minute = Math.floor(t / 60),
      before = lastTotals;
    const reset =
      !before || totals.demo !== before.demo || minute < lastMinute || minute - lastMinute > 1;
    if (reset) {
      cooldown.clear();
      bulletins = [];
      bulletin = '';
      $('radio').hidden = true;
      lastSlot = Math.floor(t / 600);
      lastRare = rare(t);
    }
    if (!opts.life || !opts.radio) $('radio').hidden = true;
    else if (!reset && before && totals.others - before.others >= 12)
      say('jobs', '隔壁来了 ' + (totals.others - before.others) + ' 台机器人，桥头开始卸货啦！', t);
    else if (
      !reset &&
      (!profile.game || town.demo()) &&
      Math.floor(t / 600) !== lastSlot &&
      rare(t)
    ) {
      const event = rare(t);
      say(
        event,
        event === 'meteor'
          ? '星星掠过屋顶，记得许个愿。'
          : '旅行商人的小车到了，带来了新种子的消息。',
        t,
      );
    } else if (reset || minute !== lastMinute || $('radio').hidden) {
      const all = town.neighbors().length ? '全镇' : '院里';
      const night = document.body.classList.contains('night');
      const options = [
        [
          'cat',
          totals.idle
            ? all + '有 ' + totals.idle + (night ? ' 只猫在做梦。' : ' 只猫在晒肚皮。')
            : '树下的秋千空着，来坐一会儿吧。',
        ],
        [
          'job',
          totals.job >= 5
            ? '桥边的货车正给 ' + totals.job + ' 项计算送补给。'
            : '风车转一圈，麦香飘进小院。',
        ],
        [
          'work',
          totals.work
            ? all + '有 ' + totals.work + ' 位伙伴正在忙。'
            : '此刻很安静，只听得见水车声。',
        ],
      ];
      const hour = Number(hm(t).slice(0, 2));
      if ((hour >= 22 || hour < 6) && totals.work)
        options.unshift(['night', '夜深了，还有 ' + totals.work + ' 位伙伴亮着灯。']);
      const start = reset ? 0 : minute % options.length;
      for (let i = 0; i < options.length; i++)
        if (say(...options[(start + i) % options.length], t)) break;
    }
    lastTotals = totals;
    lastMinute = minute;
    lastSlot = Math.floor(t / 600);
    lastRare = rare(t);
  }
  function sky(t) {
    const w = model.weather;
    const valid = online && w && t >= w.ts - 2 && t - w.ts < 45;
    const cpu = valid && w.cpu === 'wind',
      gpu = valid && w.gpu === 'bright',
      cloudy = valid && ['cloud', 'rain'].includes(w.ram),
      rain = valid && w.ram === 'rain',
      disk = valid && w.disk === 'low';
    const clear = valid && w.cpu === 'calm' && w.ram === 'calm' && !gpu && !disk;
    const night = document.body.classList.contains('night');
    const [name, n] = rain
      ? ['阵雨', 14]
      : cloudy
        ? ['积云', 5]
        : cpu
          ? ['起风', 6]
          : gpu
            ? ['矿灯', 9]
            : disk
              ? ['仓满', 7]
              : clear
                ? night
                  ? ['晴夜', 13]
                  : ['晴朗', 12]
                : ['待观测', 5];
    const describe = (k, flag, text, calm) =>
      !valid || !['calm', ...flag].includes(w[k]) ? '未知' : w[k] === 'calm' ? calm : text;
    return {
      cpu,
      gpu,
      cloudy,
      rain,
      disk,
      clear,
      night,
      name,
      n,
      rows: [
        ['风车 · CPU', describe('cpu', ['wind'], '整机 CPU 繁忙，起风了', '微风，负载平稳')],
        ['矿场 · GPU', describe('gpu', ['bright'], '有显卡利用率较高，矿灯亮起', '利用率平稳')],
        [
          '云层 · 内存',
          describe(
            'ram',
            ['cloud', 'rain'],
            rain ? '内存压力很高，阵雨' : '内存压力较高，积云',
            '内存余量充足',
          ),
        ],
        ['仓库 · 磁盘', describe('disk', ['low'], '指定挂载点余量较低', '指定挂载点余量正常')],
      ],
    };
  }
  function report() {
    const w = sky(now());
    const items = w.rows
      .map(([k, v]) => '<li><b>' + k + '</b><span>' + v + '</span></li>')
      .join('');
    const news = bulletins.map(([t, s]) => '<li><time>' + t + '</time>' + s + '</li>').join('');
    const market = addon('square', 'forecast') || '';
    set(
      $('content'),
      `<div class="forecast"><strong>${piece(w.n)}${w.name}</strong><ol>${items}</ol>
      <p>${demo || model.practice ? '试玩天气和资源均为虚构，不读取任何设备数据。' : '整机天气仅供娱乐，底栏只统计本人。矿灯取单卡最高利用率，缺少可靠读数时显示未知。'}</p>
      <h4>小镇广播</h4><ol>${opts.radio && opts.life ? news || '<li>等待下一次播报</li>' : '<li>广播已关闭</li>'}</ol>
      ${market}<button class="primary" data-panel="settings">调整天气和广播</button></div>`,
    );
  }
  function paint() {
    const t = now(),
      w = sky(t),
      enabled = opts.life && opts.weather && online;
    $('sky').hidden = !opts.life;
    set($('sky'), piece(w.n) + '<b>' + w.name + '</b>');
    $('sky').title = w.rows.map((row) => row.join(' · ')).join('\n');
    const busy =
      plots.byProject.size > 0 && [...plots.byProject.values()].some((xs) => xs.length >= 5);
    const key = [
      enabled,
      opts.life,
      opts.radio,
      still(),
      w.name,
      w.cpu,
      w.gpu,
      w.disk,
      w.cloudy,
      w.night,
      busy,
      lastRare,
      W,
      H,
      lastLayout?.top,
    ].join(':');
    if (key === weatherKey || !lastLayout) return;
    weatherKey = key;
    $('world').classList.toggle('lit', !!(enabled && w.gpu));
    $('world').classList.toggle('breezy', !!(enabled && w.cpu));
    $('world').classList.toggle('shipping', !!(opts.life && busy));
    let air = '';
    const putAt = (i, x, y, size, c, html = '') =>
      `<span class="air-spot ${c}" style="left:${x}px;top:${y}px;width:${size}px">${piece(i)}${html}</span>`;
    const [left, right] = lastLayout.venues;
    if (opts.life && busy) air += putAt(8, W * 0.72 - 34, lastLayout.top - 67, 61, 'truck');
    if (enabled) {
      if (w.clear && !w.night)
        for (let i = 0; i < 3; i++)
          air += putAt(
            4,
            W * [0.09, 0.45, 0.85][i],
            H * [0.33, 0.59, 0.19][i],
            30,
            'butter fly' + i,
          );
      if (w.cpu)
        for (let i = 0; i < 3; i++)
          air += putAt(6, W * [0.12, 0.57, 0.79][i], H * [0.3, 0.48, 0.7][i], 40, 'gust fly' + i);
      if (w.gpu) air += putAt(9, left.bx - 16, left.edge - 85, 96, 'mine');
      if (w.disk)
        air += putAt(7, right.bx + right.bw - 75, right.edge - 89, 94, 'keeper', '<b>余量低</b>');
      if (w.cloudy) {
        air +=
          putAt(w.n, W * 0.07, 38, 109, 'cloud') + putAt(w.n, W * 0.58, 41, 86, 'cloud second');
        if (w.rain) air += '<span class="drizzle"></span>';
      }
    }
    if (!still() && opts.radio && online && lastRare === 'meteor')
      air += putAt(15, W * 0.73, 58, 51, 'meteor');
    if (opts.life && opts.radio && online && lastRare === 'merchant')
      air += putAt(10, W * 0.21 - 42, lastLayout.top - 86, 84, 'merchant');
    set($('air'), air);
  }
  function clearWalks() {
    for (const [b, a] of walkers) {
      a.cancel();
      b.classList.remove('stroll');
      b.style.removeProperty('--stride');
    }
    walkers.clear();
  }
  function layout(l) {
    clearWalks();
    lastLayout = l;
    weatherKey = '';
  }
  function wander() {
    if (!lastLayout) return;
    if (!opts.life || !opts.wander || document.body.classList.contains('still')) {
      if (walkers.size) clearWalks();
      return;
    }
    if (!walkers.size) {
      const lanes = [...lastLayout.walks].sort(
        (a, b) => b[1].left + b[1].right - a[1].left - a[1].right,
      );
      for (const [id, lane] of lanes) {
        if (walkers.size >= 3) break;
        const b = nodes.get(id);
        if (!b || b.dataset.status !== 'idle' || lane.left + lane.right + lane.down < 8) continue;
        const orange = b.querySelector('.body .sprite')?.dataset.frame === '10';
        b.classList.add('stroll');
        b.style.setProperty('--stride', orange ? '0%' : '66.6667%');
        b.style.setProperty('--stride2', orange ? '33.3333%' : '100%');
        const far = lane.left > lane.right ? -lane.left : lane.right;
        const distance = Math.max(Math.abs(far), lane.down);
        const duration = 12000 + distance * 65;
        const frames = [
          { translate: '0px 0px', offset: 0 },
          { translate: '0px 0px', offset: 0.22 },
          { translate: far + 'px ' + lane.down + 'px', offset: 0.43 },
          { translate: far + 'px ' + lane.down + 'px', offset: 0.64 },
          { translate: '0px 0px', offset: 0.87 },
          { translate: '0px 0px', offset: 1 },
        ];
        const a = b.animate(frames, {
          duration,
          iterations: Infinity,
          delay: -duration * (0.27 + walkers.size * 0.19),
        });
        b.dataset.dir = far < 0 ? 'left' : 'right';
        walkers.set(b, a);
      }
    }
    for (const [b, a] of walkers) {
      const pause =
        still() ||
        !online ||
        $('modal').open ||
        b.matches(':hover,:focus,.selected,[data-fx],.muted') ||
        !!drag;
      if (pause && a.playState === 'running') a.pause();
      if (!pause && a.playState === 'paused') a.play();
      const f = a.effect.getComputedTiming().progress || 0;
      b.classList.toggle('walking', !pause && ((f > 0.22 && f < 0.43) || (f > 0.64 && f < 0.87)));
      b.classList.toggle('west', (b.dataset.dir === 'left') !== f > 0.5);
    }
  }
  function waits() {
    const waiting = model.members.filter((m) => m.state === 'wait');
    const gate = $('waiting');
    gate.hidden = !waiting.length || !online;
    if (waiting.length) {
      set(gate, piece(11) + '<span>' + waiting.length + ' 位待回复</span>');
      gate.title = '定位待回复成员 · ' + waiting.slice(0, 5).map(nickname).join('、');
      gate.onclick = () => {
        const next = waiting[(waiting.findIndex((m) => m.id === focusId) + 1) % waiting.length];
        choose(next.id, true);
      };
    }
  }
  function render() {
    waits();
    paint();
    wander();
  }
  function tick() {
    if (!model.ts) return;
    if (!opts.life || !opts.radio) $('radio').hidden = true;
    if (
      online &&
      !document.hidden &&
      lastTotals &&
      (lastTotals.demo !== town.demo() || Math.floor(now() / 60) !== lastMinute)
    )
      broadcast(now());
    paint();
    wander();
  }
  function init() {
    $('people').addEventListener('pointerover', (e) => {
      const b = e.target.closest('.stroll');
      if (b && walkers.has(b)) walkers.get(b).pause();
    });
    $('people').addEventListener('pointerdown', (e) => {
      const b = e.target.closest('.stroll');
      if (b && walkers.has(b)) walkers.get(b).pause();
    });
    document.addEventListener('click', () => {
      if (lastTotals && lastTotals.demo !== town.demo()) {
        prior = null;
        broadcast(now());
        paint();
      }
    });
  }
  return {
    init,
    layout,
    observe,
    render,
    tick,
    changes,
    sky,
    level,
    lines,
    card,
    interact,
    save,
    merge,
    report,
    disconnect,
    calendar,
    rare,
    events: () => observed.map(({ type, key }) => ({ type, key })),
    walkers,
  };
})();
