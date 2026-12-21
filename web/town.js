'use strict';

// Each viewer has an independent camera. No neighbor is a member of the owner's map.
const town = (() => {
  const samples = [
    ['松果', 3, 1, 2, 0],
    ['小满', 2, 0, 1, 89, 'hosted'],
    ['白桃汽水', 1, 0, 3, 1],
    ['栗子', 4, 1, 0, 2],
    ['小岛', 0, 0, 4, 0],
    ['月亮邮局', 2, 0, 0, 5, 'hosted'],
    ['麦芽', 3, 2, 4, 0],
    ['云朵', 0, 0, 0, 0],
  ].map(([name, work, wait, idle, job, phase = 'online']) => ({
    name,
    work,
    wait,
    idle,
    job,
    phase,
  }));
  const statusText = {
    local: ['还没接入小镇', '现在只有自己的农场。接入小镇后，同一台服务器上的邻居登录就会出现。'],
    paused: ['已暂停共享', '你的院子已收起，恢复共享后就能看到邻居。'],
    unavailable: ['小镇暂时连不上', '自家农场照常运行。连接恢复后，邻居会自动回来。'],
    unverified: ['暂时无法确认登录状态', '已暂停共享，等登录状态恢复后再试。'],
    offline: ['农场已下线', '下次登录时会自动回到小镇。'],
    ready: ['邻居们还没上线', '其他人登录服务器后，院子会出现在篱笆外。'],
  };
  const states = ['work', 'wait', 'idle', 'job'];
  const labels = { work: '工作中', wait: '待回复', idle: '摸鱼', job: '计算任务' };
  const query = new URL(location.href).searchParams.get('town');
  const yards = new Map();
  let snapshot = { status: 'local', neighbors: [] };
  let first = true,
    saved = null,
    page = 0,
    popup = '',
    slots = [];
  const active = () => Boolean(saved);
  const list = () => (demo ? samples : snapshot.neighbors);
  const phase = (m) => (m.phase === 'hosted' ? '托管' : '在线');
  const viewport = () => $('view');
  const vertical = () => viewport().clientWidth < 510 && viewport().clientHeight > 410;
  function scale() {
    const w = viewport().clientWidth;
    if (vertical()) return Math.min(0.7, fitZoom * 0.45);
    const across = clamp(1 - (w >= 880 ? 410 : 344) / Math.max(1, w), 0.45, 0.65);
    return Math.min(across, fitZoom * (w < 700 ? 0.76 : 0.68));
  }
  function sync(data = { status: 'local', neighbors: [] }) {
    snapshot = data || { status: 'unavailable', neighbors: [] };
    if (first && model.ts) {
      first = false;
      if (query === 'demo' || (query === '1' && list().length)) {
        requestAnimationFrame(enter);
      }
    }
    render();
  }
  function button() {
    const toggle = $('townToggle');
    const n = list().length;
    $('townCount').hidden = active() || !n;
    $('townCount').textContent = n;
    $('townText').textContent = active() ? '回家' : '小镇';
    toggle.title = active()
      ? '回到我的农场'
      : n
        ? `小镇 · ${n} 户邻居`
        : statusText[snapshot.status]?.[0] || '小镇';
    toggle.setAttribute('aria-label', active() ? '回到我的农场' : '小镇');
    toggle.setAttribute('aria-expanded', String(active() || !!popup));
    toggle.classList.toggle('active', active() || !!popup);
  }
  function closePopup(focus = false) {
    const target = yards.get(popup) || $('townToggle');
    target.setAttribute('aria-expanded', String(target === $('townToggle') && active()));
    addon('postOffice', 'leave');
    popup = '';
    $('townPopup').hidden = true;
    $('townInfo').replaceChildren();
    $('townInfo')._content = null;
    if (focus) target.focus({ preventScroll: true });
    button();
  }
  function enter() {
    closePopup();
    if (!model.ts) return toast('正在连接个人农场');
    if (!saved) saved = { zoom, panX, panY, followOverview };
    page = 0;
    slots = [];
    if (phone()) document.body.classList.add('closed');
    if (mode) toggleMode(mode);
    setRally(false);
    $('map').classList.add('in-town');
    followOverview = false;
    transform();
  }
  function leave() {
    if (!saved && !popup) return;
    closePopup();
    if (saved) {
      ({ zoom, panX, panY, followOverview } = saved);
      if (followOverview) zoom = fitZoom;
    }
    saved = null;
    slots = [];
    yards.clear();
    $('townLayer').replaceChildren();
    $('townLayer').hidden = $('townBar').hidden = true;
    $('map').classList.remove('in-town');
    const url = new URL(location.href);
    if (url.searchParams.has('town')) {
      if (demo && location.protocol !== 'file:') url.searchParams.set('demo', '1');
      url.searchParams.delete('town');
      history.replaceState(null, '', url);
    }
    button();
  }
  function home() {
    leave();
    transform();
  }
  function dismiss() {
    if (popup) closePopup(true);
    else if (active() && !mode) {
      home();
      $('townToggle').focus();
    } else return false;
    return true;
  }
  function handleZoom(value) {
    if (active()) {
      if (value > zoom) home();
      return true;
    }
    if (value <= 0.65 && list().length && zoom > value) {
      enter();
      return true;
    }
    return false;
  }

  // Each side has one to three lots. Never scale the map according to population.
  function lots() {
    const w = viewport().clientWidth,
      h = viewport().clientHeight,
      boxes = [];
    const reserve = phone() ? 6 : Math.max(55, $('map').clientHeight - $('zoom').offsetTop + 7);
    if (vertical()) {
      const band = (h - H * ratio * zoom) / 2;
      const upper = filter ? 87 : 48;
      const available = band - upper - 10;
      const canFit = available >= 106;
      const width = Math.min((w - 26) / 2, canFit ? (available - 48) / 0.45 : 190);
      for (const x of [w / 4, w * 0.75]) {
        if (canFit) boxes.push([x, upper + available / 2, width]);
      }
      for (const x of [w / 4, w * 0.75]) {
        boxes.push([
          x,
          h - (band + reserve - 3) / 2,
          Math.min(width, Math.max(96, (band - reserve - 53) / 0.45)),
        ]);
      }
      return boxes;
    }
    const s = ratio * zoom;
    const gutter = (w - W * s) / 2;
    const top = w < 720 || filter ? 58 : 12;
    const bottom = h - reserve - 5;
    // The river leaves the east and west boundaries at slightly different heights.
    const end = (h + H * s) / 2;
    const north = Math.min(bottom, end - 224 * s - 9);
    const south = end - 114 * s + 8;
    const limit = Math.min(gutter - 22 - 18 * s, 365);
    const wanted = h > 870 && gutter >= 225 ? 3 : h > 395 ? 2 : 1;
    const fit = (height) => Math.min((height - 48) / 0.45, (height - 22) / 0.59);
    const lower = fit(bottom - south);
    const below = wanted > 1 && lower >= Math.min(130, limit * 0.9);
    const n = wanted - Number(below);
    const room = (north - top) / n;
    const width = Math.max(86, Math.min(limit, fit(room - 10)));
    const row = (y, width) => {
      const x = gutter / 2 - Math.min(6, 8 * s);
      boxes.push([x, y, width], [w - x, y, width]);
    };
    for (let i = 0; i < n; i++) row(top + (i + 0.5) * room, width);
    if (below) row((south + bottom) / 2, Math.min(limit, lower));
    return boxes;
  }
  function inhabit(m) {
    const seed = hash(m.name);
    const kinds = states.filter((k) => m[k]);
    const people = kinds.slice();
    for (let n = 1; n < 6 && people.length < 6; n++)
      for (const k of kinds) {
        if (people.length < 6 && m[k] > n && k !== 'job') people.push(k);
      }
    people.sort((a, b) => states.indexOf(a) - states.indexOf(b));
    const rows = people.length > 3 ? 2 : 1;
    const cols = Math.ceil(people.length / rows);
    return people
      .map((key, i) => {
        const n = Math.floor(i / cols),
          count = Math.min(cols, people.length - n * cols);
        const x = 42 + (((i % cols) + 0.5) * 54) / count,
          y = rows === 1 ? 48 : 28 + n * 39;
        const index =
          key === 'idle'
            ? 10 + ((seed + i) % 2)
            : key === 'job'
              ? 12 + (seed % 2)
              : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 14, 15][(seed + 5 * i) % 12];
        const mark = { work: icon(i % 2 ? 'hammer' : 'lamp'), wait: '?', idle: 'z', job: '' }[key];
        return `<span class="guest g-${key}" style="left:${x}%;top:${y}%;width:${cols < 3 ? 22 : 18}%;--delay:-${((i + seed) % 9) / 4}s">
        <span class="sprite" style="${tile(index)}"></span><b>${mark}</b></span>`;
      })
      .join('');
  }
  function field(m) {
    const seed = hash(m.name);
    const sites = [2, 8, 4, 0, 3, 1, 6];
    const b = sites[(demo ? samples.indexOf(m) : (seed ^ (seed >>> 8)) >>> 0) % sites.length];
    const placed = (kind, n, x, y, w) =>
      `<span class="yard-${kind}" style="${tile(n, kind === 'house' ? 3 : 4)};left:${x}%;top:${y}%;width:${w}%"></span>`;
    const decor =
      placed('house', b, 3, 7, 38) +
      placed('prop', seed % 2 ? 8 : 3, 0, 52, 16) +
      placed('prop', [0, 15, 12, 10][seed % 4], 25, 56, 19) +
      placed('prop', seed % 2 ? 9 : 7, 85, -4, 14);
    const fence = [5, 22, 67, 84].map((x) => placed('prop', 2, x - 2, 72, 17)).join('');
    const noOne = !states.some((k) => m[k]);
    return `<span class="yard-scene" aria-hidden="true">
      <svg class="yard-grass" viewBox="0 0 300 162" preserveAspectRatio="none">
        <rect x="8" y="20" width="284" height="128" rx="40" stroke="#9bca63" stroke-width="3" fill="#d4ee95"/>
        <path d="M62 91 Q54 130 125 119 T163 154" stroke="#f7d999" stroke-width="15" fill="none" stroke-linecap="round"/>
        <path d="M34 115l-5-6m6 6 4-8m185 19-4-7m4 7 6-5M100 45l-4-6m4 6 4-7" stroke="#acd471" stroke-width="4" fill="none" stroke-linecap="round"/>
        <path d="M22 92h5m58-53h5m22 89h6m126-21h6" stroke="#fff1bc" stroke-width="4" stroke-linecap="round"/>
      </svg>${decor}${fence}${noOne ? placed('prop', 0, 52, 21, 29) : inhabit(m)}
    </span>`;
  }
  function yardContent(m, compact) {
    const badge = `<span class="yard-sign"><i></i><strong>${escapeText(m.name)}</strong>${m.phase === 'hosted' ? '<small>托管</small>' : ''}</span>`;
    const text = compact ? { work: '忙', idle: '闲' } : { work: '工作', idle: '摸鱼' };
    const counts = states
      .filter((k) => m[k] || k === 'work' || k === 'idle')
      .map((k) => {
        const label = text[k] || (k === 'job' ? icon('robot') : '等');
        return `<span class="yard-stat ${k}">${k === 'wait' || k === 'job' ? '' : '<i></i>'}${label}<b>${m[k]}</b></span>`;
      });
    return badge + field(m) + `<span class="yard-stats">${counts.join('')}</span>`;
  }
  function updateSlots(items, size) {
    const names = new Set(items.map((m) => m.name));
    // Fill a vacated lot before adding new rows. Keep remaining neighbors in their lots.
    const capacity = Math.ceil(items.length / size) * size;
    slots = Array.from({ length: capacity }, (_, i) => (names.has(slots[i]) ? slots[i] : null));
    const kept = new Set(slots);
    for (const m of items) if (!kept.has(m.name)) slots[slots.indexOf(null)] = m.name;
    page = clamp(page, 0, Math.max(0, capacity / size - 1));
  }
  function render() {
    button();
    if (!active()) {
      if (popup === 'empty:') info();
      return;
    }
    const items = list(),
      boxes = lots();
    const pages = Math.ceil(items.length / boxes.length);
    updateSlots(items, boxes.length);
    $('townBar').hidden = $('townLayer').hidden = false;
    $('townName').textContent =
      (demo ? '示例邻居' : '小镇') +
      ' · ' +
      (items.length ? items.length + ' 户' : statusText[snapshot.status]?.[0] || '暂无邻居');
    $('townBar').classList.toggle('sample', demo);
    $('townPages').hidden = pages <= 1;
    $('townPage').textContent = page + 1 + ' / ' + pages;
    const current = slots.slice(page * boxes.length, (page + 1) * boxes.length);
    for (const [key, el] of yards)
      if (!current.includes(key)) {
        el.remove();
        yards.delete(key);
      }
    current.forEach((name, i) => {
      if (!name) return;
      const m = items.find((m) => m.name === name);
      let el = yards.get(name);
      if (!el) {
        el = document.createElement('button');
        el.className = 'yard';
        el.dataset.neighbor = name;
        el.setAttribute('aria-controls', 'townPopup');
        $('townLayer').append(el);
        yards.set(name, el);
      }
      const [x, y, w] = boxes[i];
      const compact = w < 181 || states.some((k) => m[k] >= 1000);
      const key = JSON.stringify([m, compact, w]);
      if (key !== el.dataset.key) {
        el.dataset.key = key;
        el.classList.toggle('small', compact);
        el.classList.toggle('hosted', m.phase === 'hosted');
        el.setAttribute(
          'aria-label',
          m.name + ' · ' + phase(m) + ' · ' + states.map((k) => labels[k] + ' ' + m[k]).join('，'),
        );
        el.innerHTML = yardContent(m, compact);
        el.style.width = w + 'px';
        const stats = el.querySelector('.yard-stats');
        stats.style.transform =
          'translateX(-50%) scale(' + Math.min(1, (w + 6) / stats.scrollWidth) + ')';
      }
      el.setAttribute('aria-expanded', String(popup === name));
      el.style.left = x + 'px';
      el.style.top = y + 'px';
    });
    if (popup) info();
  }
  function info() {
    const pop = $('townPopup');
    let x = 12,
      y = $('zoom').offsetTop - 10;
    if (popup === 'empty:') {
      const [head, copy] = statusText[snapshot.status] || statusText.local;
      set(
        $('townInfo'),
        `<h3>${escapeText(head)}</h3><p>${copy}</p>
        <button id="previewTown" class="primary">${list().length ? '去看邻居' : '逛逛示例小镇'}${icon('forward')}</button>`,
      );
    } else {
      const m = list().find((v) => v.name === popup),
        anchor = yards.get(popup);
      if (!m || !anchor) return closePopup();
      const totals = states
        .map((k) => `<span class="${k}"><i></i>${labels[k]} <b>${m[k]}</b></span>`)
        .join('');
      set(
        $('townInfo'),
        `<h3>${escapeText(m.name)}<small>${phase(m)}</small></h3>
        <div class="town-numbers">${totals}</div>
        <p>${demo ? '示例小镇，成员和任务都是虚构的。' : m.phase === 'hosted' ? '主人已下线，农场暂时托管。' : '成员和任务详情只在各自的农场显示。'}</p>` +
          (addon('postOffice', 'card', m) || ''),
      );
      const width = viewport().clientWidth;
      x =
        anchor.offsetLeft > width / 2
          ? anchor.offsetLeft - anchor.offsetWidth / 2 - 296
          : anchor.offsetLeft + anchor.offsetWidth / 2 + 12;
      if (vertical()) x = width / 2 - 142;
      y = vertical() ? viewport().clientHeight / 2 + 80 : anchor.offsetTop + 80;
    }
    pop.hidden = false;
    pop.style.left = clamp(x, 7, viewport().clientWidth - pop.offsetWidth - 7) + 'px';
    pop.style.top =
      clamp(y - pop.offsetHeight, 7, viewport().clientHeight - pop.offsetHeight - 7) + 'px';
    button();
  }
  function init() {
    $('townToggle').onclick = () => {
      if (active()) return home();
      if (popup) return closePopup();
      if (list().length) return enter();
      popup = 'empty:';
      info();
    };
    $('townPopup').addEventListener('click', (e) => {
      if (!e.target.closest('#previewTown')) return;
      if (list().length) enter();
      else location.href = '?demo&town=1';
    });
    $('townLayer').addEventListener('click', (e) => {
      const el = e.target.closest('.yard');
      if (!el) return;
      const next = el.dataset.neighbor;
      const wasOpen = next === popup;
      closePopup();
      if (wasOpen) return;
      popup = next;
      el.setAttribute('aria-expanded', 'true');
      info();
    });
    $('townExit').onclick = home;
    $('townClose').onclick = () => closePopup(true);
    const changePage = (step) => {
      closePopup();
      const pages = Math.ceil(list().length / lots().length);
      if (pages > 1) page = (page + step + pages) % pages;
      render();
    };
    $('townPrev').onclick = () => changePage(-1);
    $('townNext').onclick = () => changePage(1);
    document.addEventListener('pointerdown', (e) => {
      if (popup && !e.target.closest('#townToggle,#townPopup,.yard')) closePopup();
    });
  }
  return {
    init,
    sync,
    render,
    active,
    scale,
    handleZoom,
    home,
    leave,
    dismiss,
    demo: () => demo,
    neighbors: list,
    selected: () => popup,
    refreshCard: () => {
      if (popup) info();
    },
    anchor: () => yards.get(popup),
    closePopup,
  };
})();
