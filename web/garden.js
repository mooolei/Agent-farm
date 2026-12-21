// Same-origin game client. Nothing in the live monitor waits for a game request.
globalThis.garden = (() => {
  let farm = null,
    layoutData = null,
    writing = false,
    reading = false,
    failed = false,
    ticket = 0,
    delayed,
    page = 'field',
    category = 'decor',
    choice = 'lamp',
    target = '',
    ground = 0,
    confirmReset = false,
    previous = 'detail';
  const sample = () => new URLSearchParams(location.search).get('town') === 'demo';
  const supported = () => !!profile.game && !sample() && !town.demo();
  const enabled = () => supported() && online && opts.life;
  const ready = () => enabled() && farm && !failed;
  const art = {
    lamp: 7,
    arch: 6,
    loft: 4,
    glass: 5,
    pup: 8,
    kitty: 9,
    chick: 10,
    bow: 11,
    winter: 10,
    hat: 12,
    crown: 13,
    sack: 14,
    water: 15,
    seed: 0,
    sprout: 1,
    green: 2,
    tomato: 3,
  };
  const props = { carrot: 0, sun: 15, bench: 14, flower: 3 };
  const crops = ['carrot', 'tomato', 'sun'];
  const phases = { seed: '播种', sprout: '发芽', green: '生长', ripe: '成熟' };
  const anchors = { bridge: '桥头', orchard: '东院', mill: '西院', grove: '林边' };
  const titles = [
    '小芽新手',
    '种菜能手',
    '花田园丁',
    '果园管家',
    '绿野农人',
    '四季花匠',
    '庄园主人',
    '丰收达人',
    '田园大师',
  ];
  const cats = { decor: '庭院', home: '房屋', wear: '衣橱', pet: '宠物', seed: '种子' };
  const names = { field: '我的菜园', shop: '小镇商店', bag: '布置农场', mail: '农场信箱' };
  const img = (name, size = 40, css = '') => {
    const stock = Object.hasOwn(props, name),
      index = stock ? props[name] : art[name],
      sheet = stock ? 'props' : name === 'winter' ? 'winter' : 'garden';
    return `<i aria-hidden="true" class="farm-icon ${stock ? 'old' : name === 'winter' ? 'knit' : ''} ${css}" style="--wh:${size}px;${tile(index ?? 0, 4, sheet)}"></i>`;
  };
  function cost(item) {
    return item
      ? `<i aria-hidden="true" class="dressed ${item}" style="${tile(art[item], 4, 'garden')}"></i>`
      : '';
  }
  function costume(m) {
    return enabled() && farm && m.friend ? cost(farm.outfits[m.friend]) : '';
  }
  const rid = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) =>
      x.toString(16).padStart(2, '0'),
    ).join('');
  async function request(payload) {
    const options = {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(3200),
      headers: { 'X-Farm-Key': profile.game },
    };
    if (payload) {
      options.method = 'POST';
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(payload);
    }
    const response = await fetch('/api/game', options);
    if (response.status === 403) {
      // Restarting the farm rotates the local key. Never follow a POST across identities.
      disconnect();
      try {
        const key = 'farm.lastReauth';
        if (Date.now() - Number(sessionStorage.getItem(key) || 0) > 30000) {
          sessionStorage.setItem(key, Date.now());
          reloadFarm();
        }
      } catch {}
      throw Error('session');
    }
    if (response.status === 429) return { ok: false, reason: '休息一会儿，再试一次吧' };
    if (!response.headers.get('Content-Type')?.includes('application/json')) throw Error('service');
    const data = await response.json();
    if (data.ok && !data.porch && (!data.farm?.slots || !data.farm?.catalog))
      throw Error('version');
    return data;
  }
  function disconnect() {
    ticket++;
    failed = true;
    farm = null;
    clearTimeout(delayed);
    menu(false);
    render();
    addon('postOffice', 'lost');
    if (tab === 'farm') side();
  }
  function outages() {
    failed = true;
    menu(false);
    render();
    addon('postOffice', 'lost');
    if (tab === 'farm') side();
  }
  function update(value) {
    const prior = farm;
    if (prior && prior.tag !== value.tag) {
      disconnect();
      reloadFarm();
      return;
    }
    farm = value;
    failed = false;
    addon('life', 'merge', farm.bonds);
    if (!prior || JSON.stringify(prior.outfits) !== JSON.stringify(farm.outfits)) {
      for (const m of model.members) {
        const node = nodes.get(m.id)?.querySelector('.body');
        if (node && m.friend) set(node, sprite(m) + costume(m));
      }
    }
    render();
    addon('life', 'calendar', prior?.plaza, farm.plaza);
    addon('postOffice', 'sync', prior?.social);
    addon('square', 'sync', prior?.plaza);
    if (tab === 'farm') side();
    if (prior && prior.day === value.day && value.turns > prior.turns) {
      const n = value.turns - prior.turns;
      if (!document.hidden && value.earned > prior.earned && !writing)
        toast('收工啦 · ' + n + ' 轮完成，金币已入袋');
    }
    feed();
  }
  async function refresh() {
    if (!enabled() || reading || writing) return;
    reading = true;
    const id = ++ticket;
    try {
      const response = await request();
      if (id === ticket && enabled()) {
        if (response.ok) update(response.farm);
        else if (!farm) outages();
      }
    } catch (err) {
      if (id === ticket) outages();
    } finally {
      reading = false;
    }
  }
  async function act(op, params = {}, after = null, quiet = false) {
    if (!ready() || writing) return;
    const payload = { op, rid: rid(), ...params };
    const id = ++ticket;
    writing = true;
    $('details').setAttribute('aria-busy', 'true');
    try {
      let response;
      try {
        response = await request(payload);
      } catch (e) {
        if (id !== ticket || !enabled()) return;
        // Retry a missing acknowledgement with exactly the same request identifier.
        response = await request(payload);
      }
      if (id !== ticket || !enabled()) return;
      if (!response.ok) {
        if (!quiet) toast(response.reason);
        setTimeout(refresh, 150);
        return;
      }
      if (after) after(response.result, response.farm);
      update(response.farm);
      if (!quiet) toast(response.result.note);
      return response.result;
    } catch (err) {
      if (id === ticket) {
        outages();
        if (!quiet) toast('暂未确认结果，恢复后请查看存档');
      }
    } finally {
      writing = false;
      $('details')?.removeAttribute('aria-busy');
    }
  }
  function feed() {
    if (!ready()) return;
    clearTimeout(delayed);
    delayed = setTimeout(() => {
      if (!ready()) return;
      if (writing) {
        feed();
        return;
      }
      const values = {};
      let n = 0;
      for (const m of model.members) {
        if (!m.friend) continue;
        const x = Math.min(9999, Math.floor(addon('life', 'level', m.id) || 0));
        if (x > (farm.bonds[m.friend] || 0)) {
          values[m.friend] = x;
          if (++n === 128) break;
        }
      }
      if (n) act('bond', { values }, null, true);
    }, 400);
  }

  function menu(show) {
    if (show) setRally(false);
    $('farmMenu').hidden = !show;
    $('farmToggle').setAttribute('aria-expanded', show);
  }
  function dismiss() {
    if ($('farmMenu').hidden) return false;
    menu(false);
    $('farmToggle').focus({ preventScroll: true });
    return true;
  }
  function open(next, group, item) {
    if (!ready()) return;
    menu(false);
    confirmReset = false;
    if (tab !== 'farm') {
      previous = tab;
      target = selected()?.friend || '';
    }
    if (!farm.started) {
      next = 'field';
    }
    if (next === 'mail') addon('postOffice', 'start', group);
    else if (group) category = group;
    if (item) choice = item;
    if (next === 'field' && (tab !== 'farm' || page !== 'field')) {
      const ripe = farm.slots.findIndex((x) => x?.stage === 'ripe');
      ground =
        ripe >= 0
          ? ripe
          : Math.max(
              0,
              farm.slots.findIndex((x) => !x),
            );
    }
    page = next;
    tab = 'farm';
    document.body.classList.remove('closed');
    draw();
    $('details').scrollTop = 0;
  }
  function back() {
    tab = previous === 'farm' ? 'detail' : previous;
    menu(false);
    draw();
  }
  const button = (kind, arg, body, cls = '', disabled = false, attrs = '') =>
    `<button data-farm="${kind}" data-which="${arg}" class="${cls}" ${disabled ? 'disabled' : ''} ${attrs}>${body}</button>`;
  const mark = (x) => `aria-pressed="${!!x}"`;
  const coin = (n) => `<span class="farm-money"><i aria-hidden="true"></i>${n}</span>`;
  const count = (item) => farm.bag[item] || 0;
  const duration = (n) =>
    n >= 60
      ? Math.floor(n / 60) + ' 分' + (n % 60 ? ' ' + (n % 60) + ' 秒' : '')
      : Math.max(0, n) + ' 秒';
  function welcome() {
    return `<div class="farm-welcome">${img('sack', 128)}<h3>给你留了一篮种子</h3>
      <p>胡萝卜、番茄和向日葵，三块地都归你。第一茬胡萝卜已经熟了，收下就能买一盏路灯。</p>
      ${button('start', '', '领种子，去收菜', 'sprout-btn wide')}
      <p class="farm-note">只在农场里生效，花费的是游戏金币。</p></div>`;
  }
  function head() {
    const {
      coins,
      earned,
      level,
      xp,
      catalog: { levels, cap },
    } = farm;
    const next = levels[level],
      low = levels[level - 1];
    return `<div class="farm-purse">
      <div class="farm-row"><b>${titles[level - 1]} Lv.${level}</b>${coin(coins)}</div>
      <div class="farm-row"><span>经验 ${xp}${next ? ' / ' + next : ' · 满级'}</span><span>今日收入 ${earned} / ${cap}</span></div>
      <meter min="${low}" max="${next || xp + 1}" value="${next ? xp : xp + 1}" aria-label="经验"></meter></div>
      <div class="farm-tabs">${['field', 'shop', 'bag'].map((k, i) => button('open', k, ['菜园', '商店', '装扮'][i], '', false, mark(k === page))).join('')}</div>`;
  }
  function cropIcon(slot, size, css = '') {
    return img(
      !slot ? 'seed' : slot.stage === 'ripe' ? slot.crop : slot.stage,
      size,
      css + (!slot ? ' bare' : ''),
    );
  }
  function field() {
    const {
      slots,
      watered,
      bonus,
      catalog: { crops: spec, reward, cap },
    } = farm;
    const s = slots[ground],
      growing = slots.some((t) => t && t.stage !== 'ripe');
    let content = `<div class="farm-plots">${slots
      .map((slot, i) =>
        button(
          'plot',
          i,
          cropIcon(slot, 68) +
            `<b>${slot ? spec[slot.crop].label : '空地'}</b><small>${slot ? phases[slot.stage] : '点此播种'}</small>`,
          slot?.stage === 'ripe' ? 'ripe' : '',
          false,
          mark(i === ground) +
            ' aria-label="' +
            (i + 1) +
            ' 号地 ' +
            (slot ? spec[slot.crop].label + phases[slot.stage] : '空地') +
            '"',
        ),
      )
      .join('')}</div>`;
    if (!s) {
      content +=
        `<h3>给 ${ground + 1} 号地选种子</h3>` +
        crops
          .map(
            (
              k,
            ) => `<div class="farm-row seed-line">${img(k, 49)}<div><b>${spec[k].label} × ${count(k)}</b>
        <small>${duration(spec[k].duration)} · ${spec[k].value} 金币</small></div>${count(k) ? button('plant', k, '播种', 'sprout-btn') : button('seeds', k, '补货', 'honey-btn')}</div>`,
          )
          .join('');
    } else {
      const status = s.stage === 'ripe';
      content += `<div class="growing"><div class="farm-row"><b>${ground + 1} 号地 · ${spec[s.crop].label}</b>${coin(spec[s.crop].value)}</div>
        <meter aria-label="生长进度" max="${s.total}" value="${s.seconds}"></meter>
        <p>${status ? '成熟啦！收获还能得到 ' + spec[s.crop].xp + ' 点经验。' : '已长 ' + duration(s.seconds) + ' · 还需工作 ' + duration(s.total - s.seconds)}</p>
        ${status ? button('harvest', ground, '收获' + spec[s.crop].label, 'sprout-btn wide') : ''}</div>`;
    }
    content += `<div class="farm-pair">${button('water', '', img('water', 32) + (watered ? '已浇水' : '浇水 +1 分'), 'honey-btn', watered || !growing)}
        ${button('daily', '', img('sack', 32) + (bonus ? '已补给' : '每日种子'), 'honey-btn', bonus)}</div>
        ${farm.earned >= cap ? '<p class="farm-limit">今日收入已满，仍可收菜攒经验。北京时间零点再领金币。</p>' : ''}
        <p class="farm-note">伙伴工作时，三块地一起长。多人同时工作只算一份时间，确认完成一轮可得 ${reward} 金币。每天能浇水一次。</p>
        <div class="farm-history">${crops.map((k) => `<span title="累计收获${spec[k].label}">${img(k, 30)}${farm.harvests[k] || 0}</span>`).join('')}</div>`;
    return content;
  }

  function categories() {
    return `<div class="farm-cats">${Object.entries(cats)
      .filter(([k]) => k !== 'seed' || page === 'shop')
      .map(([k, v]) => button('category', k, v, '', false, mark(category === k)))
      .join('')}</div>`;
  }
  function shop() {
    if (category === 'seed' && page !== 'shop') category = 'decor';
    const seeds = category === 'seed';
    const data = farm.catalog.items;
    const options = seeds ? crops : Object.keys(data).filter((k) => data[k][1] === category);
    const items = page === 'shop' ? options : options.filter((k) => count(k));
    if (!items.includes(choice)) choice = items[0] || options[0];
    const [label, kind, price, need, bond] = seeds
      ? [farm.catalog.crops[choice].label, 'seed', farm.catalog.crops[choice].price, 1, 0]
      : data[choice];
    let html = categories();
    if (!items.length)
      return (
        html +
        `<div class="farm-welcome">${img(choice, 100)}<h3>还没有${cats[category]}物品</h3>${button('open', 'shop', '去商店逛逛', 'sprout-btn')}</div>` +
        resetBtn()
      );
    const members = model.members.filter((m) => m.friend);
    const who =
      members.find((m) => m.friend === target) ||
      members.find((m) => m.id === focusId) ||
      members[0];
    if (who && kind === 'wear') target = who.friend;
    const wearing = kind === 'wear' && who;
    const show = wearing
      ? `<span class="wear-preview" data-status="${who.state}">${sprite(who) + cost(choice)}</span>`
      : img(choice, 102);
    const owned = !seeds && count(choice);
    const effect =
      kind === 'home'
        ? '换上整座房屋的外观'
        : kind === 'pet'
          ? '陪在自家小屋旁'
          : kind === 'decor'
            ? '可在院子里移动摆放'
            : kind === 'seed'
              ? '成熟时收获 ' + farm.catalog.crops[choice].value + ' 金币'
              : '工作与休息时都能穿戴';
    html += `<div class="farm-cards">${items
      .map((k) =>
        button(
          'item',
          k,
          img(k, 55) +
            `<small>${seeds ? '× ' + count(k) : page === 'bag' ? (farm.decor[k] ? anchors[farm.decor[k]] : farm[kind] === k ? '已装备' : data[k][0].split(' · ').at(-1)) : count(k) ? '已拥有' : coin(data[k][2])}</small>`,
          '',
          false,
          mark(k === choice) +
            ' aria-label="' +
            (seeds ? farm.catalog.crops[k].label : data[k][0]) +
            '"',
        ),
      )
      .join('')}</div>
      <div class="farm-preview">${show}<div><strong>${label}</strong>
      <small>${effect}</small>${page === 'shop' ? coin(price) : ''}</div></div>`;
    const enough = farm.coins >= price;
    const friends = Object.values(farm.bonds).some((n) => n >= bond);
    const locked =
      need > farm.level
        ? '农场 Lv.' + need + ' 解锁'
        : bond && !friends
          ? '任一伙伴亲密度达到 ' + bond + ' 解锁'
          : '';
    if (kind === 'wear' && who) {
      html += `<select id="wearer" aria-label="试穿伙伴">${members.map((m) => `<option value="${m.friend}" ${m === who ? 'selected' : ''}>${escapeText(nickname(m))} · 亲密 ${farm.bonds[m.friend] || 0}</option>`).join('')}</select>`;
    }
    if (!owned) {
      html += button(
        'buy',
        choice,
        locked ||
          (!enough
            ? '还差 ' + (price - farm.coins) + ' 金币'
            : seeds
              ? '买一颗种子 · ' + price
              : '购买 · ' + price + ' 金币'),
        'sprout-btn wide',
        !!locked || !enough,
      );
      if (seeds) html += button('open', 'field', '回菜园播种', 'wide');
    } else if (kind === 'decor') {
      const placed = farm.decor[choice];
      html += `<h3>${placed ? '移到哪里？' : '选个地方摆放'}</h3><div class="anchor-pick">${farm.catalog.anchors
        .map((a) => {
          const used = Object.entries(farm.decor).find(([k, v]) => v === a && k !== choice);
          return button(
            'place',
            a,
            anchors[a] + (used ? ' · 已占' : '') + (placed === a ? ' ✓' : ''),
            '',
            !!used || placed === a,
            mark(placed === a),
          );
        })
        .join('')}</div>`;
      if (placed) html += button('remove', choice, '撤下装饰', 'wide');
    } else if (kind === 'wear') {
      const equipped = farm.outfits[target] === choice;
      const needPoints = bond - (farm.bonds[target] || 0);
      html += button(
        'dress',
        equipped ? '' : choice,
        !who
          ? '等待伙伴到来'
          : equipped
            ? '换回原装'
            : needPoints > 0
              ? '再投喂 ' + needPoints + ' 次解锁'
              : '给伙伴穿上',
        'sprout-btn wide',
        !who || needPoints > 0,
      );
    } else {
      const equipped = farm[kind] === choice;
      html += button(
        equipped ? 'remove' : 'equip',
        choice,
        equipped
          ? kind === 'home'
            ? '恢复原屋'
            : '送回小窝'
          : kind === 'home'
            ? '换上新屋'
            : '带到院子里',
        'sprout-btn wide',
      );
    }
    if (page === 'bag') html += resetBtn();
    if (page === 'shop' && farm.night)
      html += button(
        'snack',
        '',
        img('sun', 32) + (farm.supper ? '今晚已尝过了' : '夜宵摊 · 免费尝葵花饼'),
        'wide honey-btn',
        farm.supper,
      );
    return html;
  }
  function resetBtn() {
    return confirmReset
      ? `<p>撤下所有装扮？背包和作物都会保留。</p><div class="farm-pair">${button('cancel', '', '取消', 'honey-btn') + button('reset', '', '全部撤下', 'honey-btn')}</div>`
      : button('confirm', '', '恢复默认布置', 'wide farm-note');
  }
  function side() {
    if (!supported() || !opts.life) return false;
    $('heading').textContent = names[page];
    set(
      $('all'),
      icon('back') +
        (previous === 'list'
          ? '返回花名册'
          : previous === 'jobs'
            ? '返回计算任务'
            : '返回成员详情'),
    );
    const body = !ready()
      ? '<p class="empty">存档连接中断，恢复后会自动更新。成员和今日榜仍可查看。</p>'
      : !farm.started
        ? welcome()
        : page === 'mail'
          ? addon('postOffice', 'inbox') || '信箱暂不可用'
          : head() + (page === 'field' ? field() : shop());
    const box = $('details'),
      markup = '<div id="gardenPanel">' + body + '</div>';
    if (box._content !== markup) {
      const top = box.scrollTop;
      const a = document.activeElement;
      const old = box.contains(a) && a;
      set(box, markup);
      if (old) {
        const b = Array.from(box.querySelectorAll('button,select')).find(
          (x) =>
            x.id === old.id &&
            x.dataset.farm === old.dataset.farm &&
            x.dataset.which === old.dataset.which &&
            x.dataset.post === old.dataset.post &&
            x.dataset.ref === old.dataset.ref,
        );
        b?.focus({ preventScroll: true });
      }
      box.scrollTop = top;
    }
    return true;
  }
  function click(ev) {
    const btn = ev.target.closest('button');
    if (!$('farmTools').contains(ev.target)) menu(false);
    if (!ready() || !btn) return;
    if (btn === $('farmToggle')) return menu($('farmMenu').hidden);
    if (!btn.dataset.farm || btn.disabled) return;
    const { farm: cmd, which: k } = btn.dataset;
    confirmReset = false;
    switch (cmd) {
      case 'open':
        return open(k);
      case 'pat':
        return toast(
          {
            pup: '麦麦叼来了一根小树枝！',
            kitty: '蜜糖靠过来，呼噜呼噜……',
            chick: '蛋黄啾啾地跟着你。',
          }[farm.pet],
        );
      case 'plot':
        ground = Number(k);
        if (tab !== 'farm' || page !== 'field') {
          open('field');
          ground = Number(k);
        }
        break;
      case 'seeds':
        return open('shop', 'seed', k);
      case 'category':
        category = k;
        break;
      case 'item':
        choice = k;
        break;
      case 'confirm':
        confirmReset = true;
        break;
      case 'cancel':
        break;
      case 'start':
        return act('start', {}, () => (ground = 0));
      case 'plant':
        return act(cmd, { slot: ground, item: k });
      case 'harvest': {
        const plot = farm.slots[Number(k)];
        if (plot)
          return act(cmd, { slot: Number(k), cycle: plot.cycle }, () => pop(Number(k), plot.crop));
        return;
      }
      case 'place':
        return act(cmd, { item: choice, anchor: k });
      case 'dress':
        return act(cmd, { item: k, friend: target });
      case 'buy':
      case 'remove':
      case 'equip':
        return act(cmd, { item: k });
      case 'water':
      case 'snack':
      case 'daily':
      case 'reset':
        return act(cmd);
      default:
        return;
    }
    side();
  }
  function pop(slot, item) {
    const b = document.querySelector(`#homestead [data-which="${slot}"]`);
    if (!b || document.body.classList.contains('still')) return;
    const r = b.getBoundingClientRect();
    const div = document.createElement('div');
    div.className = 'harvested';
    div.innerHTML = img(item, 58);
    div.style.left = r.left + r.width / 2 - 29 + 'px';
    div.style.top = r.top + 'px';
    document.body.append(div);
    setTimeout(() => div.remove(), 920);
  }
  function position(x, y, w) {
    return `left:${Math.round(x)}px;top:${Math.round(y)}px;width:${Math.round(w)}px`;
  }
  function yard() {
    const l = layoutData;
    if (!l || !enabled() || !farm) return '';
    const { venues, width: w, height: h } = l;
    const i = venues.findIndex((v) => v.empty && v.b !== 0);
    const vacancy = i >= 0 && venues[i].field,
      base = venues[2] || venues[0];
    const size = vacancy ? Math.min(86, Math.floor((vacancy.w - 64) / 3)) : 50;
    let html = '';
    if (vacancy && size >= 48) {
      const x = vacancy.x + vacancy.w / 2 - size * 1.5,
        y = vacancy.top + vacancy.h / 2 - size * 0.43;
      html += `<div id="beds" style="${position(x, y, size * 3)}">
        ${button('open', 'field', farm.started ? '小菜园' : '领种子', 'bed-sign', failed)}
        ${farm.slots.map((s, j) => button(farm.started ? 'plot' : 'open', farm.started ? j : 'field', cropIcon(s, size) + (s?.stage === 'ripe' ? '<em>可收</em>' : ''), 'bed', failed, 'aria-label="' + (j + 1) + ' 号地 ' + (s ? farm.catalog.crops[s.crop].label + phases[s.stage] : '空地') + '"')).join('')}</div>`;
    } else if (base) {
      html += button(
        'open',
        'field',
        img('sack', Math.floor(base.bw * 0.31)),
        'farm-gate',
        failed,
        `style="${position(base.bx + base.bw * 0.69, base.edge - base.bw * 0.31, base.bw * 0.31)}" title="打开菜园"`,
      );
    }
    const first = venues[0],
      last = venues[venues.length - 1],
      second = venues[1] || first;
    if (!first) return html;
    const house = (k, node, x, y, size) =>
      `<div class="yard-piece ${node}" style="${position(x, y, size)}" title="${farm.catalog.items[k][0]}">${img(k, size)}</div>`;
    if (farm.home) html += house(farm.home, 'farm-house', base.bx, base.by, base.bw);
    const compact = !vacancy || size < 48;
    const companionSize = compact ? Math.floor(base.bw * 0.36) : 61;
    html += addon('postOffice', 'mailbox', base, compact) || '';
    if (farm.pet)
      html += button(
        'pat',
        '',
        img(farm.pet, companionSize),
        'yard-piece companion',
        failed,
        `style="${position(base.bx + base.bw * (compact ? 0.31 : 0.2), base.edge - companionSize, companionSize)}" title="摸摸${farm.catalog.items[farm.pet][0]}"`,
      );
    const spots = {
      bridge: [w * 0.72 - 103, h - 124, 51],
      orchard: [second.bx - 4, second.edge - 69, 70],
      grove: [last.bx + (last.onLeft ? last.bw - 71 : 0), last.edge - 68, 69],
      mill: [first.bx + first.bw - 72, first.edge - 74, 74],
    };
    for (const [k, a] of Object.entries(farm.decor))
      html += house(k, 'decor spot-' + a + ' ' + k, ...spots[a]);
    if (farm.night)
      html += button(
        'open',
        'shop',
        '<i class="farm-icon supper" style="--wh:78px;' + tile(10) + '"></i><span>夜宵摊</span>',
        'farm-gate',
        failed,
        `style="${position(last.onLeft ? last.bx : last.bx + last.bw - 78, last.edge - 80, 78)}"`,
      );
    return html;
  }
  function render() {
    const available = !!ready();
    addon('square', 'available', available);
    $('farmTools').hidden = !available;
    if (!available) menu(false);
    const on = enabled() && farm;
    const h = $('homestead');
    const body = yard();
    set(h, body);
    const places = layoutData?.venues || [];
    const index = places.findIndex((v) => v.empty && v.b !== 0);
    for (const n of document.querySelectorAll('.vacancy'))
      n.hidden = !!(h.querySelector('#beds') && n.classList.contains('plot-' + index));
    const houses = document.querySelectorAll('#zones .house');
    houses.forEach((el, j) =>
      el.classList.toggle('replaced', !!on && !!farm.home && j === (places.length > 2 ? 2 : 0)),
    );
    h.classList.toggle('after-sunset', !!on && farm.night);
    if (!available) return;
    const label = $('farmToggle').querySelector('b'),
      ripe = farm.slots.filter((x) => x?.stage === 'ripe').length;
    label.hidden = !ripe && !!farm.started;
    label.textContent = farm.started ? ripe || '' : '礼';
    label.title = farm.started ? ripe + ' 块地可收获' : '欢迎礼';
    set(
      $('farmMenu'),
      [
        ['field', 'tomato', '菜园'],
        ['shop', 'sack', '商店'],
        ['bag', 'hat', '装扮'],
      ]
        .map(([k, i, name]) => button('open', k, img(i, 34) + name))
        .join('') +
        (addon('postOffice', 'shortcut') || '') +
        (addon('square', 'shortcut') || '') +
        (addon('cinema', 'shortcut') || ''),
    );
  }
  function init() {
    if (!profile.game) return;
    document.addEventListener('click', click);
    document.addEventListener('change', (e) => {
      if (e.target.id === 'wearer') {
        target = e.target.value;
        side();
      }
    });
    document.addEventListener('focusin', (e) => {
      if (!e.target.closest('#farmTools') && e.target.matches(':focus-visible')) menu(false);
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refresh();
    });
  }
  function tick() {
    if (!enabled() && !$('farmTools').hidden) render();
    if (enabled() && !farm && !failed && !reading) refresh();
  }
  return {
    init,
    act,
    request,
    img,
    button,
    menu,
    ready,
    state: () => (ready() ? farm : null),
    busy: () => writing,
    refresh,
    render,
    layout(l) {
      layoutData = l;
    },
    costume,
    side,
    disconnect,
    feed,
    open,
    back,
    dismiss,
    tick,
  };
})();
