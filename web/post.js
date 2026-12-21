// The town map stays on its original six-field feed. Never cache personal mail in the browser.
globalThis.postOffice = (() => {
  const label = {
    chicken: '鸡腿',
    coffee: '咖啡',
    tea: '奶茶',
    wave: '挥挥爪',
    heart: '比个心',
    cheer: '加把劲',
    carrot: '胡萝卜',
    tomato: '番茄',
    sun: '向日葵',
  };
  const cells = { chicken: 8, coffee: 9, tea: 10, wave: 6, heart: 15, cheer: 14 };
  const treats = ['chicken', 'coffee', 'tea'];
  const state = () => globalThis.garden?.state()?.social;
  const iconAt = (n, size = 32, extra = '') =>
    `<i class="post-icon ${extra}" aria-hidden="true" style="--post:${size}px;${tile(n)}"></i>`;
  const btn = (op, k, body, cls = '', disabled = false, attrs = '') =>
    `<button data-post="${op}" data-ref="${k}" class="${cls}" ${disabled ? 'disabled' : ''} ${attrs}>${body}</button>`;
  const choice = (op, key, name, on) => btn(op, key, name, '', false, `aria-pressed="${on}"`);
  let tabName = 'mail',
    reply = '',
    mode = '',
    door = null,
    epoch = 0,
    loading = '',
    parcel = null;
  const sample = () => town.demo() && opts.life;
  const gate = (name) => state()?.yards.find((x) => x.name === name)?.target || '';
  function shortcut() {
    const d = state();
    if (!d) return '';
    return garden.button(
      'open',
      'mail',
      iconAt(d.unread ? 1 : 0, 32) + '信箱' + (d.unread ? '<em class="flag-dot"></em>' : ''),
    );
  }
  function mailbox(base, small) {
    const d = state();
    if (!d) return '';
    const size = Math.floor(small ? base.bw * 0.3 : Math.min(56, base.bw * 0.37));
    const x = base.bx + (small ? 0 : base.bw - size);
    const title = '农场信箱' + (d.unread ? ' · ' + d.unread + ' 封未读' : '');
    return btn(
      'open',
      'mail',
      iconAt(d.unread ? 1 : 0, size) + (d.unread ? ' <b>' + d.unread + '</b>' : ''),
      'gate-post',
      false,
      `style="left:${Math.round(x)}px;top:${Math.round(base.edge - size)}px;width:${size}px" aria-label="${title}" title="${title}"`,
    );
  }
  function start(group) {
    tabName = group || 'mail';
    if (!state()?.prefs.enabled && !state()?.letters.length && !group) tabName = 'settings';
    reply = '';
  }
  function inbox() {
    const d = state();
    if (!d) return '';
    const tabs = `<div class="farm-tabs post-tabs">${choice('section', 'mail', '信件' + (d.unread ? ' ' + d.unread : ''), tabName === 'mail')}
      ${choice('section', 'snacks', '点心盒', tabName === 'snacks')}${choice('section', 'settings', '邻里设置', tabName === 'settings')}</div>`;
    const body =
      tabName === 'settings' ? settings(d) : tabName === 'snacks' ? snacks(d) : letters(d);
    return `<div class="inbox">${tabs}${body}${btn('home', '', '回菜园', 'wide')}</div>`;
  }
  function settings(d) {
    const prefs = d.prefs;
    const dog = garden.state().pet === 'pup';
    const options = [
      ['enabled', '邻里互动', '两家都同意后，才可互访和送礼。', !d.live && !prefs.enabled],
      ['picking', '允许邻居摘菜', '每茬多留一份，不扣你的收成。', !prefs.enabled && !prefs.picking],
      [
        'guard',
        '放狗看院',
        dog ? '麦麦有一半机会拦住摘菜的邻居。' : '先去装扮里带柴犬回家。',
        !dog || (!prefs.picking && !prefs.guard),
      ],
      ['quiet', '免打扰', '暂停双向来往，旧信件仍在。', false],
    ];
    return (
      `<div class="post-banner">${iconAt(0, 59)}<div><b>${!d.live ? '共享已暂停' : prefs.quiet ? '请勿打扰' : prefs.enabled ? '欢迎邻居来玩' : '我的小院'}</b>
      <small>${!d.live ? '恢复共享后才能往来。' : '只分享院子外观和可摘的作物。'}</small></div></div>` +
      options
        .map(([k, name, desc, off]) =>
          btn(
            'setting',
            k,
            `<span><b>${name}</b><small>${desc}</small></span><span class="post-switch"></span>`,
            'post-setting',
            off,
            `role="switch" aria-checked="${prefs[k]}" aria-label="${name}"`,
          ),
        )
        .join('') +
      (!dog ? btn('dog', '', garden.img('pup', 36) + '去看看麦麦', 'wide honey-btn') : '') +
      (d.muted.length
        ? '<h3>已静音</h3>' +
          d.muted
            .map(
              (x) =>
                `<div class="farm-row"><span class="peer">${escapeText(x.name)}</span>${btn('unmute', x.ban, '取消静音', 'honey-btn')}</div>`,
            )
            .join('')
        : '') +
      (prefs.enabled && d.live && !prefs.quiet
        ? btn('town', '', icon('village') + ' 去邻居家看看', 'wide sprout-btn')
        : '')
    );
  }
  function snacks(d) {
    return (
      `<div class="post-banner">${iconAt(11, 66)}<div><b>邻居捎来的好吃的</b><small>今天还可以分享 ${d.remaining.eat} 次</small></div></div>
      <p class="farm-note">每次和伙伴分享一份，三块地上的作物一起长 15 秒。只影响自家菜园。</p>` +
      treats
        .map((k) => {
          const n = d.pantry[k] || 0;
          return `<div class="farm-row seed-line">${iconAt(cells[k], 48)}<div>${label[k]} × ${n}</div>${btn('eat', k, '一起吃', 'sprout-btn', !n || !d.remaining.eat)}</div>`;
        })
        .join('') +
      `<p class="farm-note">送礼有单独的免费额度，今天还可送 ${d.remaining.gift} 份、回赠 ${d.remaining.reply} 份。</p>`
    );
  }
  function summarize(m) {
    const item = label[m.item],
      v = m.incoming;
    return (
      {
        visit: v ? '来串门 · ' + item : '去串门 · ' + item,
        gift: v ? '送来一份' + item : '已送达 · ' + item,
        reply: v ? '回赠了' + item : '已回礼 · ' + item,
        pick: v ? '摘走一份' + item : '摘到' + item + '种子',
        caught: v ? '被麦麦拦在门外' : '被看门狗发现啦',
      }[m.kind] || '邻里往来'
    );
  }
  function giftButtons(cmd, disabled) {
    return `<div class="post-gifts">${treats.map((k) => btn(cmd, k, iconAt(cells[k], 36) + label[k], '', disabled)).join('')}</div>`;
  }
  function letters(d) {
    if (!d.letters.length)
      return `<div class="farm-welcome">${iconAt(2, 98)}<h3>还没有信件</h3>
      <p class="farm-note">串门、送礼和摘菜的脚印都会留在这里。信件保留 ${d.retention} 天。</p>
      ${d.prefs.enabled && d.live && !d.prefs.quiet ? btn('town', '', '去邻居家串门', 'sprout-btn') : btn('section', 'settings', '查看邻里设置', 'sprout-btn')}</div>`;
    return (
      `<div class="farm-row"><small>最近 ${d.retention} 天 · ${d.letters.length} 封</small>${btn('readall', '', '全部已读', '', !d.unread)}</div>` +
      d.letters
        .map((m) => {
          const type = { visit: 6, caught: 12, pick: 7 }[m.kind] ?? cells[m.item];
          const canReply = m.incoming && m.kind === 'gift' && !m.answered;
          const stamp = dayOf(m.at).slice(5).replace('-', '/') + ' ' + hm(m.at);
          return `<article class="post-letter ${m.seen ? '' : 'unread'}" data-letter="${m.id}">
        <div class="post-line">${iconAt(type, 45)}<div><div class="farm-row"><b class="peer">${escapeText(m.peer)}</b><small>${stamp}</small></div>
        <span>${summarize(m)} ${m.count > 1 ? '× ' + m.count : ''}</span></div></div>
        <div class="post-actions">
          ${m.muted ? '<small>已静音</small>' : btn('mute', m.id, '静音')}
          ${!m.seen ? btn('seen', m.id, '标已读') : ''}
          ${m.answered ? '<small>已回礼</small>' : ''}
          ${canReply ? btn('choose', m.id, !m.target ? '暂不可回礼' : reply === m.id ? '收起回礼' : '回礼', 'honey-btn', !m.target || !d.remaining.reply) : ''}
        </div>
        ${canReply && m.target && reply === m.id ? giftButtons('reply', false) : ''}
      </article>`;
        })
        .join('')
    );
  }
  function clearTrip() {
    parcel?.remove();
    parcel = null;
  }
  function leave() {
    door = null;
    epoch++;
    loading = '';
    mode = '';
    clearTrip();
  }
  function lost() {
    leave();
    reply = '';
    if (!changingOwner) town.refreshCard();
  }
  function sync(prior) {
    const d = state();
    if (!d) {
      if (prior) lost();
      return;
    }
    if (
      prior &&
      d.unread > prior.unread &&
      !document.hidden &&
      !d.prefs.quiet &&
      opts.radio &&
      d.prefs.enabled
    )
      toast('院门口的小旗升起来了 · ' + d.unread + ' 封未读');
    if (town.active() && town.selected() && !town.demo()) {
      town.refreshCard();
      const key = gate(town.selected());
      if (key) lookup(key);
    }
  }
  async function lookup(target) {
    if (!target || sample() || target === loading || !state()) return;
    const id = ++epoch;
    loading = target;
    try {
      const r = await garden.request({ op: 'porch', target });
      if (id !== epoch || gate(town.selected()) !== target) return;
      door = r.ok && r.porch.target === target ? r.porch : { target, offline: true };
    } catch {
      if (id === epoch) door = { target, offline: true };
    } finally {
      if (id === epoch) {
        loading = '';
        town.refreshCard();
      }
    }
  }
  function card(m) {
    if (!opts.life || !online) return '';
    if (sample())
      return `<div class="porch demo">${btn('demo', 'visit', iconAt(6) + '模拟串门') + btn('demo', 'gift', iconAt(3) + '模拟送礼') + btn('demo', 'caught', iconAt(12) + '模拟看院')}</div>`;
    const d = state();
    if (!d || model.town?.status !== 'ready') return '';
    if (!garden.state().started) return btn('home', '', '先领种子，再来串门', 'post-open primary');
    if (!d.live || !d.prefs.enabled || d.prefs.quiet)
      return btn('open', 'settings', iconAt(0) + '邻里设置', 'post-open primary');
    const target = gate(m.name);
    if (!target) return '<p class="post-closed">院门暂未开放，仍可看小镇状态。</p>';
    if (target !== door?.target) {
      if (target !== loading)
        queueMicrotask(() => {
          if (gate(town.selected()) === target) lookup(target);
        });
      return '<p>看看院门有没有开…</p>';
    }
    if (door.offline) return '<p class="post-closed">院门正在更新，稍后再来吧。</p>';
    const { baskets, picking, guard, quotas: q } = door;
    const stop = (key) => !q[key].left || !!q[key].wait;
    const reason = (key) =>
      !q[key].left
        ? { visit: '今日已访', gift: '今日已送', pick: '今日已摘' }[key]
        : q[key].wait
          ? '等 ' + q[key].wait + ' 秒'
          : '';
    const disabled = stop('pick') || !baskets.length;
    let extra = '';
    if (mode === 'gifts')
      extra =
        giftButtons('gift', stop('gift')) + '<small>每天可给这家送一份，托管也能收到。</small>';
    else if (mode === 'pick' && picking) {
      extra = `<div class="post-gifts">${baskets.map((s) => btn('pick', s.slot, garden.img(s.crop, 42) + (s.slot + 1) + ' 号地', '', disabled, `data-cycle="${s.cycle}"`)).join('')}</div>
         <small>${guard ? '麦麦在看家，有一半机会被抓。' : '每茬留一份。'}主人的收成不变。</small>`;
    } else if (mode === 'greet')
      extra = `<div class="post-gifts">${Object.keys(cells)
        .slice(3)
        .map((k) => btn('visit', k, iconAt(cells[k]) + label[k], '', stop('visit')))
        .join('')}</div>`;
    const skin = door.home ? garden.img(door.home, 36) : iconAt(0, 34);
    return `<div class="porch" data-door="${target}">
      <div class="porch-sign">${skin}${door.pet ? garden.img(door.pet, 32) : ''}<b>${guard ? '麦麦看院' : picking ? baskets.length + ' 块地可摘' : '欢迎做客'}</b></div>
      <div class="porch-buttons">
      ${btn('mode', 'greet', iconAt(6, 32) + (reason('visit') || '串门'), mode === 'greet' ? 'primary' : '', stop('visit'))}
      ${btn('mode', 'gifts', iconAt(3, 32) + (reason('gift') || '送夜宵'), mode === 'gifts' ? 'primary' : '', stop('gift'))}
      ${picking ? btn('mode', 'pick', iconAt(guard ? 12 : 7, 32) + (reason('pick') || (baskets.length ? '偷菜' : '已摘完')), mode === 'pick' ? 'primary' : '', disabled) : ''}
      </div>${extra}</div>`;
  }

  function trip(result) {
    clearTrip();
    if (document.hidden || document.body.classList.contains('still') || !opts.life) return;
    const { effect, item } = result;
    if (!effect) return;
    const view = $('view').getBoundingClientRect();
    const world = $('world').getBoundingClientRect();
    const point = (el) => {
      const r = el.getBoundingClientRect();
      return [r.left - view.left + r.width / 2, r.top - view.top + r.height / 2];
    };
    const from = document.querySelector('.gate-post');
    const start = from ? point(from) : [view.width * 0.44, view.height * 0.58];
    const bridge = [
      world.x - view.left + world.width * 0.72,
      world.y - view.top + world.height * 0.91,
    ];
    const to = town.anchor() ? point(town.anchor()) : [view.width - 52, view.height * 0.62];
    to[1] -= 10;
    const layer = document.createElement('div');
    layer.className = 'post-trip';
    layer.dataset.effect = effect;
    layer.setAttribute('aria-hidden', 'true');
    $('view').append(layer);
    parcel = layer;
    const move = (which, a, b, u, curve = 0) => {
      const f = [
        a[0] + u * (b[0] - a[0]),
        a[1] + u * (b[1] - a[1]) + Math.sin(Math.PI * u) * curve,
      ];
      which.style.transform = `translate(${f[0]}px,${f[1]}px) translate(-50%,-50%)`;
    };
    const add = (body, cls) => {
      const node = document.createElement('div');
      node.className = cls;
      node.innerHTML = body;
      layer.append(node);
      return node;
    };
    const kitty = add(iconAt(4, 64), 'post-cat');
    const message = add(
      (effect === 'pick'
        ? garden.img(item, 38)
        : iconAt(cells[item] ?? (effect === 'caught' ? 12 : 15), 38)) +
        { caught: '汪！', pick: '得手啦', visit: label[item], gift: '送达', reply: '回礼' }[effect],
      'post-signal',
    );
    const returner = effect === 'visit' || effect === 'pick' || effect === 'caught';
    const dog = effect === 'caught' ? add(iconAt(12, 63), 'post-dog') : null;
    message.hidden = true;
    if (dog) dog.hidden = true;
    move(kitty, start, start, 0);
    const paths = [start, bridge, to, to, bridge, start];
    const span = [0, 0.2, 0.4, 0.61, 0.8, 1];
    const arc = clamp((bridge[1] - to[1]) * 0.35, 0, view.height * 0.14);
    const marks = [];
    if (effect === 'pick' || dog)
      for (let i = 0; i < 6; i++) {
        const n = add(iconAt(14, 15), 'post-print');
        n.hidden = true;
        move(n, bridge, to, (i + 1) / 7, arc);
        marks.push(n);
      }
    const time = performance.now(),
      duration = returner ? 3360 : 2660;
    function paint(at) {
      if (parcel !== layer) return;
      const f = (at - time) / duration;
      if (f >= 1 || !opts.life || document.hidden || document.body.classList.contains('still')) {
        clearTrip();
        return;
      }
      const step = Math.min(
        4,
        Math.max(
          0,
          span.findLastIndex((t) => t <= f),
        ),
      );
      const a = paths[step],
        b = paths[step + 1],
        u = clamp((f - span[step]) / (span[step + 1] - span[step]), 0, 1);
      const frame = Math.floor((f * duration) / 118) % 2;
      const face = b[0] === a[0] ? to[0] - bridge[0] : b[0] - a[0];
      const cat = kitty.firstElementChild;
      const carrying = effect === 'pick' && item === 'carrot' && step > 2;
      const mail = (effect === 'gift' || effect === 'reply') && step < 2;
      const walking = step !== 2 && !mail && !carrying;
      cat.classList.toggle('trotting', walking);
      cat.style.backgroundPosition = tile(
        walking ? frame : carrying ? 7 : mail ? 4 + frame : 6,
      ).split(':')[1];
      cat.style.transform = `translateY(${-Math.abs(Math.sin(f * 45)) * 6}px) scaleX(${face < 0 ? -1 : 1})`;
      move(kitty, a, b, u, step === 1 || step === 3 ? arc : step === 2 ? 0 : -32);
      move(message, [to[0], to[1] - 55], [to[0], to[1] - 71], clamp((f - 0.35) / 0.4, 0, 1));
      message.hidden = f < 0.36 || f > 0.76;
      if (dog) {
        dog.hidden = f < 0.34 || f > 0.83;
        dog.firstElementChild.style.backgroundPosition = tile(f < 0.6 ? 12 : 13).split(':')[1];
        dog.firstElementChild.style.transform = `scaleX(${to[0] > bridge[0] ? 1 : -1})`;
        const origin = [to[0] + (to[0] > bridge[0] ? 43 : -43), to[1] + 22];
        move(dog, origin, bridge, clamp((f - 0.62) / 0.31, 0, 1), arc);
      }
      marks.forEach((el, i) => (el.hidden = f < 0.22 + i * 0.028));
      layer.style.opacity = Math.min(1, (1 - f) * 10);
      requestAnimationFrame(paint);
    }
    requestAnimationFrame(paint);
  }
  async function click(e) {
    const b = e.target.closest('button[data-post]');
    if (!b || b.disabled) return;
    const { post: cmd, ref: k } = b.dataset;
    if (cmd === 'demo' && sample()) {
      trip({ effect: k, item: k === 'gift' ? 'tea' : k === 'visit' ? 'wave' : '' });
      toast('示例互动 · 不写入存档');
      return;
    }
    const d = state();
    if (!d) return;
    if (cmd === 'open') {
      town.closePopup();
      garden.open('mail', k === 'mail' ? undefined : k);
      return;
    }
    if (cmd === 'home') {
      town.closePopup();
      garden.open('field');
      return;
    }
    if (cmd === 'dog') return garden.open('shop', 'pet', 'pup');
    if (cmd === 'town') {
      if (!town.active()) $('townToggle').click();
      else town.closePopup();
      return;
    }
    if (cmd === 'section') {
      tabName = k;
      reply = '';
      side();
      $('details').scrollTop = 0;
      return;
    }
    if (cmd === 'choose') {
      reply = reply === k ? '' : k;
      side();
      return;
    }
    if (cmd === 'mode') {
      mode = mode === k ? '' : k;
      town.refreshCard();
      return;
    }
    if (garden.busy()) return;
    let params = {},
      neighbor = town.selected();
    if (cmd === 'setting') params = { option: k, on: !d.prefs[k] };
    else if (cmd === 'mute' || cmd === 'seen') params = { letter: k };
    else if (cmd === 'unmute') params = { ban: k };
    else if (cmd === 'eat') params = { item: k };
    else if (cmd === 'reply') {
      const letter = d.letters.find((v) => v.id === reply);
      if (!letter?.target) return;
      params = { item: k, letter: reply, target: letter.target };
    } else if (['pick', 'visit', 'gift'].includes(cmd)) {
      const target = b.closest('[data-door]')?.dataset.door;
      if (!target || target !== gate(neighbor) || target !== door?.target) return;
      params =
        cmd === 'pick' ? { target, cycle: b.dataset.cycle, slot: Number(k) } : { target, item: k };
      mode = '';
    } else if (cmd !== 'readall') return;
    const result = await garden.act(cmd, params);
    if (!result) return;
    if (cmd === 'reply') reply = '';
    if (result.effect && neighbor === town.selected()) {
      sound('food');
      trip(result);
    }
  }
  function init() {
    document.addEventListener('click', click);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearTrip();
    });
  }
  return { init, sync, start, inbox, mailbox, shortcut, leave, lost, card };
})();
