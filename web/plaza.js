// A separate camera. The live farm stays mounted, polling and keeping its selection.
globalThis.square = (() => {
  let spot = 'tree',
    origin = null,
    seasonKey = '',
    backTo = 'bridge',
    noticeTimer;
  const ongoing = () => !$('plaza').hidden;
  const farm = () => garden.state();
  const park = () => farm()?.plaza;
  const places = {
    station: [0, 145, 174, 173, '小镇车站'],
    pets: [1, 556, 157, 165, '宠物店'],
    timber: [2, 952, 163, 169, '建材铺'],
    bridge: [4, 261, 434, 179, '溪谷木桥'],
    fountain: [5, 982, 420, 165, '许愿喷泉'],
    cafe: [6, 479, 668, 182, '花间咖啡馆'],
    ride: [7, 868, 662, 183, '旋转木马'],
    tree: [8, 606, 413, 213, '中央树'],
    calendar: [10, 114, 666, 112, '星光集市'],
  };
  const events = { meteor: '流星雨', snow: '圣诞星光', spring: '新春灯会', trader: '神秘商人' };
  const actions = { bridge: '过桥散步', cafe: '喝杯咖啡', fountain: '许个愿', ride: '坐一圈木马' };
  const picture = (i, w = 40, cls = '', sheet = 'plaza') =>
    `<i aria-hidden="true" class="town-pic tile-${i} ${cls}" style="--px:${w}px;${tile(i, 4, sheet)};background-image:url(${sheet}.png)"></i>`;
  const cmd = (kind, arg, content, style = '', disabled = false, attrs = '') =>
    `<button data-square="${kind}" data-arg="${arg}" class="${style}" ${disabled ? 'disabled' : ''} ${attrs}>${content}</button>`;
  const route = (arg, txt, style = '') =>
    cmd('go', arg, txt, style, false, `aria-pressed="${spot === arg}"`);
  const figure = (i, w = 40) => picture(i, w, '', 'breeze');
  const counter = (n) => `<span class="farm-money"><i aria-hidden="true"></i>${n}</span>`;
  const amount = (item) => farm().bag[item] || 0;
  const qty = (item) =>
    picture(item === 'wood' ? 12 : 13, 30) + farm().catalog.materials[item][0] + ' ' + amount(item);
  const clock = (t) => new Date((t + 28800) * 1000).toISOString().slice(11, 16);
  const festive = (kind) => park().events.some((e) => e.kind === kind && e.active);
  const waterDay = () => park().tree;
  // Each new bloom takes over one of six planters in turn. Keep the central
  // construction wreath permanent while seasons can advance indefinitely.
  const flowerName = (n) => (Math.floor(n / 6) % 2 ? '郁金香' : '向日葵');
  function seasonGarden(growth, w) {
    const blooms = Math.floor(growth / 30);
    return Array.from({ length: Math.min(blooms, 6) }, (_, i) => {
      const last = i + 6 * Math.floor((blooms - 1 - i) / 6);
      const side = i % 2 ? 1 : -1;
      const row = Math.floor(i / 2);
      const x = w / 2 + side * [137, 171, 179][row] - 23;
      const y = w * 0.7 + [-104, -60, -13][row] - 22;
      const variety = flowerName(last);
      return `<b class="park-bloom" aria-hidden="true" data-flower="${variety}" style="left:${x}px;top:${y}px">${garden.img(variety === '向日葵' ? 'sun' : 'flower', 46)}</b>`;
    }).join('');
  }

  function groundPlan() {
    const defs2 = defs().replaceAll('id="', 'id="town-').replaceAll('href="#', 'href="#town-');
    const lines = (d, layers) =>
      layers
        .map(
          ([color, w]) =>
            `<path fill="none" d="${d}" stroke="${color}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`,
        )
        .join('');
    const river = 'M294 -250 C 335 120 232 342 261 440 S300 740 204 1040';
    const roads =
      'M-335 447 C 0 434 388 425 537 445 S860 456 1251 430 H1540 M119 176 Q100 255 182 273 L204 441 M476 693 Q401 567 605 439 L571 179 M607 445 Q792 520 861 666 M951 208 Q813 271 979 427 M626 440 Q732 330 811 292 H1306 M953 458 Q1073 491 1128 750 M185 434 Q47 511 132 692';
    const track = 'M-350 160 H142 Q178 160 190 98 L265 -250';
    let svg = `<svg viewBox="-400 -260 2000 1320" width="2000" height="1320" style="position:absolute;left:-400px;top:-260px">${defs2}
      <rect x="-400" y="-260" width="2000" height="1320" fill="url(#town-grass)"/><rect x="-400" y="-260" width="2000" height="1320" fill="url(#town-meadow)"/>
      ${lines(roads, [
        ['#d6b775', 47],
        ['#fae1ab', 43],
      ])}
      ${lines(track, [
        ['#8e704c', 38],
        ['#bf9057', 34],
      ])}<path d="${track}" fill="none" stroke="#784e32" stroke-width="32" stroke-dasharray="7 9"/>
      ${lines(track, [
        ['#656957', 25],
        ['#d6be99', 22],
        ['#8d7257', 17],
      ])}
      ${lines(river, [
        ['#89b666', 108],
        ['#ccac6f', 100],
        ['#409eb0', 92],
        ['#5ad0d6', 85],
        ['#83e2e4', 71],
      ])}
      <path class="river" d="${river}" stroke="#ecffff" stroke-width="3" stroke-linecap="round" fill="none" stroke-dasharray="25 20 9 23"/>
      <ellipse cx="606" cy="457" rx="164" ry="96" fill="#f7e0ab" stroke="#dfbd80" stroke-width="3"/>
      <ellipse cx="606" cy="457" rx="143" ry="79" fill="#b5da78" stroke="#ddac72" stroke-width="9" stroke-dasharray="18 2"/>
      <ellipse cx="606" cy="449" rx="141" ry="77" fill="#d2eb90" stroke="#ffdc9e" stroke-width="8" stroke-dasharray="18 2"/>`;
    for (let k = 0; k < 34; k++) {
      const x = -180 + k * 49;
      if (x < 148 || x > 371)
        svg += `<use href="#town-bush" transform="translate(${x} ${Math.round(Math.sin(k) * 7) + 8})scale(1.65)"/>`;
      if (x < 193 || x > 321)
        svg += `<use href="#town-bush" transform="translate(${x} ${794 + Math.round(Math.cos(k) * 8)})scale(1.54)"/>`;
    }
    for (const x of [-21, 1211])
      for (let k = 0; k < 24; k++) {
        if (![4, 5, 11, 12].includes(k))
          svg += `<use href="#town-bush" transform="translate(${x} ${k * 37})scale(1.38)"/>`;
      }
    for (const [x, y, w] of [
      [416, 237, 278],
      [774, 223, 324],
      [340, 737, 299],
      [730, 715, 297],
      [875, 496, 217],
    ])
      svg += `<g transform="translate(${x} ${y})"><rect width="${w}" height="40" rx="6" fill="url(#town-rail)" /></g>`;
    let seed = 104729;
    const rand = () => (seed = (seed * 16807) % 2147483647);
    for (let k = 0; k < 59; k++) {
      const x = (rand() % 1160) + 20,
        y = (rand() % 732) + 32;
      if (x < 195 || x > 351)
        svg += `<use href="#town-flowers" transform="translate(${x} ${y})scale(.69)"/>`;
    }
    let html = svg + '</svg>';
    for (const [x, y, w] of [
      [3, 289, 99],
      [328, 16, 116],
      [687, 48, 102],
      [1096, 57, 119],
      [1023, 564, 139],
      [1105, 635, 97],
      [2, 512, 95],
      [311, 563, 83],
      [632, 620, 111],
      [744, 264, 88],
      [1078, 312, 116],
      [-96, 351, 120],
      [1195, 527, 117],
    ])
      html += art((x + y) % 2 ? 5 : 7, x, y, w, 'tree');
    for (const [i, x, y, w] of [
      [3, 181, 227, 51],
      [7, 66, 208, 65],
      [8, 351, 212, 64],
      [8, 1100, 234, 61],
      [14, 331, 324, 76],
      [7, 695, 213, 65],
      [3, 641, 213, 53],
      [7, 389, 461, 58],
      [7, 756, 464, 54],
      [7, 853, 281, 53],
      [3, 359, 422, 51],
      [8, 782, 478, 65],
      [3, 1007, 483, 52],
      [3, 96, 444, 47],
      [8, 174, 697, 60],
      [3, 321, 694, 60],
      [3, 917, 715, 54],
      [1, 1030, 179, 69],
      [1, 817, 159, 70],
      [14, 1015, 696, 93],
      [8, 693, 707, 66],
      [10, 79, 375, 53],
      [1, 358, 511, 62],
    ])
      html += prop(i, x, y, w);
    const keeper = (idx, w, x, y, sheet, cls = '') =>
      `<div class="park-guest ${cls}" style="left:${x}px;top:${y}px">${picture(idx, w, '', sheet)}</div>`;
    return (
      html +
      keeper(6, 70, 19, 211, 'post') +
      keeper(8, 68, 399, 152, 'garden') +
      keeper(9, 59, 654, 149, 'garden') +
      keeper(7, 78, 768, 150, 'breeze') +
      keeper(0, 59, 363, 255, 'breeze', 'scout') +
      keeper(4, 43, 641, 278, 'breeze', 'park-fly') +
      keeper(4, 34, 1015, 536, 'breeze', 'park-fly')
    );
  }
  function resize() {
    if (!ongoing()) return;
    const land = $('plazaLand');
    const scale = Math.min(land.clientWidth / 1200, land.clientHeight / 800);
    $('plazaMap').style.transform = `translate(-50%,-50%) scale(${scale})`;
  }
  function plot(key) {
    const [i, x, y, w, title] = places[key],
      s = park().sites[key];
    let art = picture(i, w),
      descriptor = '',
      extra = '';
    if (s) {
      if (s.phase < 3) {
        art = picture(i, w, 'planned') + picture(3, [84, 105, 127][s.phase], 'site-progress');
        extra = ' unfinished';
        descriptor = `<small>${s.percent}%</small>`;
      } else descriptor = s.played ? '' : '<small class="prize">礼</small>';
    }
    if (key === 'tree') {
      const { stage, today, growth } = waterDay();
      const bloomed = Object.values(park().sites).filter((s) => s.finished).length;
      const garland = Array.from({ length: bloomed * 4 }, (_, n) => {
        const a = ((n % 4) * Math.PI) / 2 + Math.floor(n / 4) * 0.38;
        return `<b style="left:${w / 2 + Math.cos(a) * 132 - 21}px;top:${w * 0.7 + Math.sin(a) * 70 - 20}px">${garden.img('flower', 42)}</b>`;
      }).join('');
      art =
        seasonGarden(growth, w) +
        garland +
        picture(
          festive('snow') ? 11 : 8 + stage,
          stage === 0 && !festive('snow') ? 185 : w,
          'heart-tree',
        );
      descriptor = `<small>今日 ${today} 户</small>`;
    }
    if (key === 'calendar') {
      art = festive('spring')
        ? picture(14, w)
        : festive('snow')
          ? picture(11, w)
          : figure(festive('meteor') ? 15 : 10, w);
      descriptor = park().events.some((e) => e.active && !e.claimed)
        ? '<small class="prize">营业中</small>'
        : '';
    }
    return cmd(
      'go',
      key,
      art + `<span>${title}${descriptor}</span>`,
      'park-lot ' + key + extra,
      false,
      `aria-pressed="${spot === key}" style="left:${x - w / 2}px;top:${y - w / 2}px;width:${w}px;height:${w}px"`,
    );
  }
  function lead(img, name, text) {
    return `<div class="park-lead">${img}<div><h3>${name}</h3><p>${text}</p></div></div>`;
  }
  function bar(n, d) {
    return `<div class="park-bar"><span style="width:${Math.min(100, (n / d) * 100)}%"></span></div>`;
  }
  function projectList() {
    return (
      '<div class="park-index">' +
      Object.entries(park().sites)
        .map(([key, s]) =>
          route(
            key,
            picture(places[key][0], 47) +
              `<div><strong>${s.label}</strong>${bar(s.percent, 100)}</div><small>${s.finished ? '竣工' : s.percent + '%'}</small>`,
          ),
        )
        .join('') +
      '</div>'
    );
  }
  function tree() {
    const t = waterDay(),
      stage = ['萌芽', '青枝', '花树'][t.stage],
      blossoms = Object.values(park().sites).filter((x) => x.finished).length;
    const season = Math.floor(t.growth / 180) + 1;
    const nextFlower = flowerName(Math.floor(t.growth / 30));
    const tending =
      t.stage < 2
        ? '每天第一次浇水或捐料都能让树长大一点。每修好一座建筑，树下就多一簇花。'
        : `浇水或捐料每天可贡献一次。每 30 点新开一朵花，六朵后换季。第 ${season} 季，再攒 ${t.next - t.growth} 点开${nextFlower}。`;
    return (
      lead(
        picture(8 + t.stage, 83),
        '中央树 · ' + stage,
        `今天已有 ${t.today} 户帮忙，竣工花环添了 ${blossoms} 簇花。`,
      ) +
      `<div class="park-card"><div class="park-line">生长 ${t.growth} / ${t.next}<small>${t.stage < 2 ? '下一阶段' : '新花丛'}</small></div>${bar(t.growth, t.next)}${cmd('tend', '', garden.img('water', 33) + (t.watered ? '今日已出力' : '浇水 · 生长 +1'), 'wide sprout-btn', t.watered)}
        <p class="farm-note">${tending}</p></div>
        <h4>全镇一起建</h4>${projectList()}`
    );
  }
  function sitePanel(s) {
    const key = spot,
      label = places[key][4],
      icon = picture(places[key][0], 86);
    if (s.finished)
      return (
        lead(icon, label, '已经竣工，来玩一会儿吧。') +
        `<div class="park-card"><div class="park-line">${garden.img(s.reward, 48)}每日纪念礼 · ${farm().catalog.crops[s.reward].label}种子 ×1</div>
        ${cmd('play', key, actions[key] + (s.played ? ' · 已领礼物' : ' · 领纪念礼'), 'wide sprout-btn', s.played)}
        ${cmd('tour', key, '再玩一次', 'wide honey-btn', !s.played)}
        <p class="farm-note">每天零点更新礼物，游玩不限次数。</p></div><h4>逛逛别处</h4>${projectList()}`
      );
    return (
      lead(icon, label, ['待开工', '打地基', '施工中'][s.phase] + ' · ' + s.percent + '%') +
      bar(s.percent, 100) +
      Object.entries(s.required)
        .map(([item, n]) => {
          const given = s.given[item],
            left = n - given,
            num = Math.min(left, amount(item), 10),
            name = farm().catalog.materials[item][0];
          return `<div class="park-card"><div class="park-line">${qty(item)}<small>${left ? '还缺 ' + left + ' 份' : '已备齐'}</small></div>${bar(given, n)}
          <div class="park-line"><span>${name} ${given} / ${n}</span>${num ? cmd('donate', item + ':' + num, '捐 ' + num + ' 份', 'sprout-btn') : left ? route('timber', '买' + name, 'honey-btn') : '✓'}</div>${num > 1 ? '<div class="farm-pair">' + cmd('donate', item + ':1', '捐 1 份', 'honey-btn') + (num > 5 ? cmd('donate', item + ':5', '捐 5 份', 'honey-btn') : '') + '</div>' : ''}</div>`;
        })
        .join('') +
      route('timber', picture(2, 35) + '去建材铺', 'wide honey-btn') +
      '<p class="farm-note">每份物料可得 1 经验。多人一起捐，只扣工地还缺的数量。竣工后每天都能来领纪念礼。</p>' +
      route('tree', '查看其他工程', 'wide')
    );
  }
  function supplies() {
    return (
      lead(picture(2, 76), '建材铺', '木头和石头，备好就能开工。') +
      Object.entries(farm().catalog.materials)
        .map(
          ([
            item,
            [name, price],
          ]) => `<div class="park-card"><div class="park-line">${qty(item)}<small>每份 ${counter(price)}</small></div>
      <div class="farm-pair">${[1, 5].map((n) => cmd('buy', item + ':' + n, '买 ' + n + ' 份 ' + counter(n * price), 'honey-btn', farm().coins < n * price, `aria-label="买${name} ${n} 份"`)).join('')}</div></div>`,
        )
        .join('') +
      route(backTo, picture(places[backTo][0], 38) + '回' + places[backTo][4], 'wide sprout-btn') +
      route('tree', '查看所有工程', 'wide')
    );
  }
  function animals() {
    return (
      '<p class="farm-note">领回家后，宠物会在小屋旁等你。柴犬可以在信箱里开启看院。</p>' +
      Object.entries(farm().catalog.items)
        .filter(([, x]) => x[1] === 'pet')
        .map(([key, [label, , price, level]]) => {
          const here = farm().pet === key,
            have = !!amount(key),
            locked = level > farm().level;
          return `<div class="park-card">${lead(garden.img(key, 74), label, here ? '正在陪你' : have ? '在背包里' : locked ? '农场达到 ' + level + ' 级即可领养' : '等一个新家')}${cmd(have ? 'adopt' : 'pet', key, have ? (here ? '已带回家' : '带回家') : '领养 ' + counter(price), 'wide ' + (have ? 'sprout-btn' : 'honey-btn'), here || (!have && (locked || price > farm().coins)))}</div>`;
        })
        .join('')
    );
  }
  function schedule() {
    return (
      '<p class="farm-note">北京时间 · 每场仅限一次。每天有两趟商队，入夜还有流星雨。</p>' +
      park()
        .events.map((e) => {
          const kind = e.kind,
            art =
              kind === 'spring'
                ? picture(14, 56)
                : kind === 'snow'
                  ? picture(11, 56)
                  : figure(kind === 'trader' ? 10 : 15, 56);
          const window =
            e.end - e.start > 86400
              ? kind === 'snow'
                ? '12 月 22 至 26 日'
                : '除夕至元宵 · 夜间烟花'
              : clock(e.start) + ' – ' + clock(e.end);
          const label = e.claimed
            ? '已领取'
            : e.active
              ? e.cost
                ? '换购 ' + counter(e.cost)
                : '收礼物'
              : park().now < e.start
                ? '未开始'
                : '已结束';
          return `<div class="park-card ${e.active ? 'hot' : ''}">${lead(art, events[kind], window)}<div class="park-line">${farm().catalog.crops[e.item].label}种子 × ${e.count}${cmd('event', e.code, label, 'sprout-btn', e.claimed || !e.active || farm().coins < e.cost)}</div></div>`;
        })
        .join('') +
      '<p class="farm-note">圣诞节会点亮星光树。除夕到元宵挂灯笼，晚上七点后放烟花。</p>'
    );
  }
  function station() {
    return (
      lead(picture(0, 93), '小镇车站', '下一站想去哪儿？') +
      `<div class="park-index">${cmd('home', '', garden.img('loft', 51) + '回我的农场') + cmd('neighbor', '', figure(0, 51) + '去邻居家', '', !town.neighbors().length) + route('calendar', figure(10, 51) + '星光集市') + route('pets', garden.img('kitty', 51) + '宠物店') + route('timber', picture(2, 51) + '建材铺') + route('tree', picture(10, 51) + '中央树') + (addon('cinema', 'enabled') ? cmd('theater', '', picture(15, 51) + '放映机') : '')}</div>`
    );
  }
  function panel() {
    const f = farm(),
      p = park();
    const item = p.sites[spot];
    let html = `<div class="park-line purse"><strong>${counter(f.coins)}</strong>${qty('wood')}${qty('stone')}</div>`;
    if (!f.started)
      html += `<div class="farm-welcome">${garden.img('sack', 104)}<h3>准备出发</h3><p>先领种子，再来广场逛一逛吧。</p>${cmd('start', '', '领取种子', 'sprout-btn wide')}</div>`;
    else
      html += item
        ? sitePanel(item)
        : { tree, station, timber: supplies, pets: animals, calendar: schedule }[spot]();
    return html;
  }

  function keep(container, html) {
    if (container._content === html) return;
    const focused = container.contains(document.activeElement) && document.activeElement.dataset,
      top = container.scrollTop;
    set(container, html);
    if (focused)
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.dataset.square === focused.square && b.dataset.arg === focused.arg)
        ?.focus({ preventScroll: true });
    container.scrollTop = top;
  }
  function lights() {
    const spring = festive('spring'),
      snow = festive('snow'),
      star = festive('meteor');
    const show = spring && farm().night,
      key = [spring, snow, show, star].join();
    if (key === seasonKey) return;
    seasonKey = key;
    const many = (count, fn) => Array.from({ length: count }, (_, i) => fn(i)).join('');
    set(
      $('plazaGuide'),
      spring || snow
        ? many(
            6,
            (i) =>
              `<div class="park-guest" style="left:${[36, 348, 688, 826, 1065, 1090][i]}px;top:${[72, 385, 194, 240, 433, 49][i]}px">${picture(spring ? 14 : 11, 65)}</div>`,
          )
        : '',
    );
    set(
      $('plazaWeather'),
      (star
        ? many(
            6,
            (i) =>
              `<div class="park-star" style="left:${12 + i * 16}%;top:${5 + ((i * 13) % 40)}%;animation-delay:-${i * 1.13}s">${figure(15, 86)}</div>`,
          )
        : '') +
        (snow
          ? many(
              20,
              (i) =>
                `<b class="park-snow" style="left:${2 + i * 5}%;animation-delay:-${(i * 7) % 17}s"></b>`,
            )
          : '') +
        (show
          ? many(
              4,
              (i) =>
                `<div class="park-firework" style="left:${12 + i * 25}%;top:${[36, 14, 53, 22][i]}%;animation-delay:-${i * 1.4}s;color:${['#fff9b6', '#ff8992', '#74ffcf', '#ffd06f'][i]}">${many(18, (j) => `<b style="transform:rotate(${j * 20}deg) translateY(-66px)"></b>`)}</div>`,
            )
          : ''),
    );
  }
  function note(s) {
    if (!ongoing()) return;
    clearTimeout(noticeTimer);
    const b = $('plazaNote');
    b.hidden = false;
    b.textContent = s;
    noticeTimer = setTimeout(() => (b.hidden = true), 2800);
  }
  function animate(key, celebrate = false) {
    if (!ongoing() || document.hidden || document.body.classList.contains('still')) return;
    const [, x, y] = places[key];
    const sprites = {
      bridge: figure(0, 75),
      tree: garden.img('water', 78),
      cafe: picture(9, 72, '', 'post'),
      ride: garden.img('chick', 62),
      fountain: picture(15, 60, '', 'post'),
      calendar: figure(15, 68),
      pets: picture(15, 56, '', 'post'),
    };
    const fx = document.createElement('div');
    fx.className = 'plaza-spark ' + (celebrate ? 'inauguration' : key);
    fx.style.cssText = `left:${x}px;top:${y}px`;
    fx.innerHTML = celebrate
      ? Array.from(
          { length: 16 },
          (_, j) =>
            `<b style="--turn:${j * 22.5}deg;color:${['#ff6a6d', '#ffcf4a', '#5dbbee', '#fffde9'][j % 4]}"></b>`,
        ).join('')
      : sprites[key];
    $('plazaFx').append(fx);
    setTimeout(() => fx.remove(), 2600);
    sound('food');
  }
  function tick() {
    if (!ongoing()) return;
    if (!park()) {
      leave();
      return;
    }
    const n = model.members.filter((m) => m.state === 'wait').length,
      b = $('plazaBar').querySelector('[data-square=jump]');
    b.hidden = !n;
    b.textContent = '待回复 ' + n;
  }
  function sync(prior) {
    available(!!farm());
    if (!ongoing()) return;
    const p = park();
    if (!p) {
      leave();
      return;
    }
    keep($('plazaLots'), Object.keys(places).map(plot).join(''));
    keep($('plazaInfo'), panel());
    keep(
      $('plazaTabs'),
      [
        ['station', '车站'],
        ['tree', '建设'],
        ['pets', '宠物店'],
        ['timber', '建材铺'],
      ]
        .map(([k, v]) => route(k, v))
        .join(''),
    );
    lights();
    tick();
    if (prior && p.now >= prior.now && p.now - prior.now <= 12)
      for (const [key, s] of Object.entries(p.sites)) {
        if (s.finished && !prior.sites[key]?.finished && p.now - s.finished < 12) {
          animate(key, true);
          if (!garden.busy() && !document.hidden) note(s.label + '竣工！今天起可以来玩啦。');
        }
      }
  }
  function available(ready) {
    $('townSquare').hidden = !ready || !park();
    if (ongoing() && (!ready || !park())) leave();
  }
  function forecast() {
    if (!park() || town.demo() || !opts.life || !opts.radio) return '';
    const live = park().events.filter((e) => e.active);
    const upcoming = park().events.find((e) => e.start > park().now);
    const text = live.length
      ? live.map((e) => events[e.kind]).join(' · ') + '进行中'
      : upcoming
        ? hm(upcoming.start) + ' · ' + events[upcoming.kind]
        : '今天的集市打烊啦';
    return cmd(
      'from-sky',
      '',
      picture(10, 35) + '<span>星光集市 · ' + text + '</span>' + icon('back'),
      'sky-market',
    );
  }
  function enter(target = 'tree') {
    if (!park()) return;
    origin = document.activeElement;
    if (mode) toggleMode(mode);
    garden.menu(false);
    setRally(false);
    $('map').inert = $('side').inert = true;
    $('plaza').hidden = false;
    $('plazaNote').hidden = true;
    document.body.classList.add('at-square');
    if (!$('plazaBase').firstChild) set($('plazaBase'), groundPlan());
    spot = target;
    backTo = 'bridge';
    sync();
    resize();
    $('plazaInfo').scrollTop = 0;
    $('plazaBar').querySelector('button').focus({ preventScroll: true });
    garden.refresh();
  }
  function leave() {
    if (!ongoing()) return false;
    $('map').inert = $('side').inert = false;
    $('plaza').hidden = true;
    document.body.classList.remove('at-square');
    for (const n of ['plazaInfo', 'plazaLots', 'plazaWeather', 'plazaGuide', 'plazaTabs'])
      set($(n), '');
    $('plazaFx').replaceChildren();
    clearTimeout(noticeTimer);
    seasonKey = '';
    if (!changingOwner)
      (origin?.offsetWidth ? origin : $('farmToggle')).focus({ preventScroll: true });
    return true;
  }
  async function click(e) {
    const b = e.target.closest('[data-square]');
    if (!b || b.disabled) return;
    const { square: op, arg: k } = b.dataset;
    if (op === 'from-sky' && park()) {
      $('modal').close();
      if (!ongoing()) enter('calendar');
      else {
        spot = 'calendar';
        sync();
        $('plazaInfo').scrollTop = 0;
      }
      return;
    }
    if (op === 'enter') return enter();
    if (!ongoing()) return;
    if (op === 'leave') return leave();
    if (op === 'home' || op === 'neighbor' || op === 'jump' || op === 'theater') {
      leave();
      if (op === 'neighbor') {
        if (!town.active()) $('townToggle').click();
      } else if (op === 'jump') choose(model.members.find((m) => m.state === 'wait')?.id, true);
      else if (op === 'theater') addon('cinema', 'open');
      else if (town.active()) town.home();
      return;
    }
    if (!park()) return;
    if (op === 'go') {
      if (park().sites[k]) backTo = k;
      spot = k;
      sync();
      $('plazaInfo').scrollTop = 0;
      return;
    }
    if (op === 'tour') {
      animate(k);
      return note(
        {
          bridge: '猫咪从桥上跑过，脚步哒哒响。',
          fountain: '小鸭子把你的愿望藏到了水底。',
          ride: '蛋黄又坐上了最外圈的小马！',
          cafe: '刚烤好的小饼，配一杯热拿铁。',
        }[k],
      );
    }
    if (garden.busy()) return;
    let answer;
    if (op === 'buy' || op === 'donate') {
      const [item, n] = k.split(':');
      answer = await garden.act(op === 'buy' ? 'supply' : op, {
        item,
        count: Number(n),
        ...(op === 'donate' ? { site: spot } : {}),
      });
    } else if (op === 'pet' || op === 'adopt')
      answer = await garden.act(op === 'pet' ? 'buy' : 'equip', { item: k });
    else if (op === 'event') answer = await garden.act(op, { code: k });
    else if (op === 'play') answer = await garden.act(op, { site: k });
    else if (op === 'tend' || op === 'start') answer = await garden.act(op);
    if (!answer || !ongoing()) return;
    if (op === 'tend') animate('tree');
    if (op === 'play') animate(k);
    if (op === 'event') animate('calendar');
    if (op === 'adopt') animate('pets');
    if (op === 'pet') note('领养成功 · 再点「带回家」就能出现在院里');
  }
  function init() {
    document.addEventListener('click', click);
    $('summary').addEventListener('click', leave, true);
    new ResizeObserver(resize).observe($('plazaLand'));
  }
  return {
    init,
    sync,
    note,
    tick,
    available,
    dismiss: leave,
    active: ongoing,
    enter,
    forecast,
    picture,
    shortcut: () => (park() ? cmd('enter', '', picture(10, 32) + '广场') : ''),
  };
})();
