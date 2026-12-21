'use strict';
const stateNames = {
  work: '工作中',
  wait: '待回复',
  idle: '空闲',
  unknown: '待确认',
  error: '异常',
  job: '计算任务',
};
const snacks = ['鸡腿', '咖啡', '奶茶'];
const snackIcons = ['food', 'coffee', 'tea'];
const milestones = {
  3: '汗如雨下！',
  5: '暴走加速！',
  10: '老板饶了我吧！',
  20: '申请劳动仲裁！',
  30: '隔壁水车都转晕了！',
  50: '这鞭子有年卡吗？',
  66: '六六大顺，放我一马！',
  88: '发财了，给我涨工资！',
  100: '百鞭成就！我要带薪休假！',
};
const replies = {
  whip: [
    '老板来了，快干活！',
    '我在等 GPU 啊！',
    '我真的在跑啊！',
    'API 还没回来呀！',
    '等一下，我的咖啡！',
    '有本事你自己来写！',
    '刚才那行真没报错！',
    '键盘要冒火星了！',
    '手下留情，正在存档！',
    '再快就要超频啦！',
    '我就眨了一下眼！',
    '这块田包熟吗？',
    '别催，灵感快上钩了！',
    '我拿萝卜换休息！',
    '代码都吓得缩进了！',
    '已经开了八个终端！',
    '我的草帽飞走了！',
    '风车都没我转得快！',
    '先把需求写清楚嘛！',
    '我没摸鱼，鱼摸的我！',
    '报告，最后一个分号！',
    '脚本在跑，我也在跑！',
    '今天的工分翻倍吗？',
    '再抽就变陀螺了！',
    '我的奶茶还没插管！',
    '老板，鼠标借我用用！',
    '这也算压力测试？',
    '有人管管这个鼠标吗！',
    '这行注释都被吓醒了！',
    '在改了，在改了！',
    '给我三秒想个变量名！',
    '鞭子也该下班了吧！',
  ],
  food: [
    '鸡腿真香！',
    '外酥里嫩，满分！',
    '给我留点脆皮！',
    '这口比年终奖还香！',
    '我先啃一小口！',
    '再撒点孜然嘛！',
    '谁把香味传到隔壁了？',
    '两只手都占满啦！',
    '骨头给看门小狗留着！',
    '老板今天是大厨！',
    '要不要分你一半？',
    '我把饭盒都带来了！',
    '再配一碗白米饭！',
    '这鸡腿有隐藏加成！',
    '好吃到忘记存档！',
    '我能打包一个吗？',
    '先把爪子擦干净！',
    '香得我尾巴都翘了！',
    '这一口等了好久！',
    '今晚做梦都是烤鸡！',
  ],
  coffee: [
    '咖啡续命！',
    '双份浓缩，收到！',
    '这杯豆子有花香！',
    '加班搭子来啦！',
    '咖啡刚好不烫嘴！',
    '这口提神，眼睛亮了！',
    '闻到现磨的香气了！',
    '今天喝冰美式！',
    '拉花居然是只猫！',
    '再加半块方糖！',
    '困意被一键清空！',
    '我要把杯子收藏起来！',
    '下一杯换燕麦奶吧！',
    '这杯配饼干刚好！',
    '我的手速追上风车了！',
    '咖啡豆也能种吗？',
    '杯底还有一口！',
    '我先闻三秒！',
    '今天的苦都在杯子里！',
    '喝完这杯就出发！',
  ],
  tea: [
    '奶茶万岁！',
    '这杯三分糖，刚刚好！',
    '居然有双份珍珠！',
    '奶茶救了我的下午！',
    '茶香好浓啊！',
    '加了椰果，懂我！',
    '奶茶到了，吸管呢？',
    '热奶茶暖爪爪！',
    '封口让我来戳！',
    '最后一颗珍珠躲哪了？',
    '芋圆软软糯糯！',
    '我的奶茶有奶盖！',
    '先藏在草帽下面！',
    '这一口超幸福！',
    '下一杯我请客！',
    '咕噜咕噜，见底啦！',
    '少冰多料，完美！',
    '给水车也来一杯！',
    '比萝卜还甜！',
    '把奶茶杯当花盆吧！',
  ],
};
let storagePrefix = demo ? 'farm.demo.' : 'farm.live.';
// Preserve the single-user preferences. Keep shared-port accounts and demos separate.
const storageKey = (k) =>
  (k === 'opts' && storagePrefix === 'farm.named.' ? 'farm.live.' : storagePrefix) + k;
const get = (k, d) => {
  try {
    return JSON.parse(localStorage.getItem(storageKey(k))) ?? d;
  } catch {
    return d;
  }
};
const put = (k, v) => {
  try {
    localStorage.setItem(storageKey(k), JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
};
let zoneNames = new Map();
const projectName = (p) => zoneNames.get(p) || defaultProjectName(p);
const optionsForView = () => ({
  theme: 'auto',
  sound: false,
  motion: !matchMedia('(prefers-reduced-motion: reduce)').matches,
  chat: true,
  life: true,
  radio: true,
  weather: true,
  wander: true,
  ...get('opts', {}),
});
let opts = optionsForView();
const offset = () => model.offset ?? -new Date().getTimezoneOffset() * 60;
const dayOf = (t) => new Date((t + offset()) * 1000).toISOString().slice(0, 10);
const hm = (t) => new Date((t + offset()) * 1000).toISOString().slice(11, 16);
const span = (n) =>
  n < 60
    ? Math.max(0, Math.floor(n)) + ' 秒'
    : (n >= 3600 ? Math.floor(n / 3600) + ' 小时 ' : '') + Math.floor((n % 3600) / 60) + ' 分钟';
const stat = (s, label = stateNames[s]) =>
  '<span class="badge ' + s + '"><i></i>' + label + '</span>';
const byId = (id) => model.members.find((m) => m.id === id);
const selected = () => byId(focusId);
const mobileLayout = matchMedia('(max-width:780px)');
const phone = () => mobileLayout.matches;
let model = { members: [], ts: 0, resources: {}, warnings: [], ranks: [] },
  focusId = '',
  filter = '',
  mode = '',
  tab = 'detail',
  mapKey = '',
  listKey = '',
  panel = '',
  online = false;
let lastSuccess = 0,
  toastTimer,
  zoom = 1,
  fitZoom = 1,
  followOverview = false,
  ratio = 1,
  panX = 0,
  panY = 0,
  W = 1200,
  H = 840,
  drag = null;
const nodes = new Map(),
  animationTimers = new Map(),
  chains = new Map();
let plots = mapMembers([]),
  jobProject = null,
  jobQuery = '',
  jobScroll = 0,
  returnToJobs = false;
const openScripts = new Map();
let fun = {},
  prefs = {},
  query = '',
  rankType = 'work',
  snack = 0;
// Optional layers must never turn an unavailable game feature into a sensor outage.
function addon(name, method, ...args) {
  try {
    return globalThis[name]?.[method]?.(...args);
  } catch (err) {
    if (!addon.failed.has(name + method)) console.warn(name, method, err.name);
    addon.failed.add(name + method);
  }
}
addon.failed = new Set();
function initIcons(scope = document) {
  scope
    .querySelectorAll('[data-icon]')
    .forEach((b) => b.insertAdjacentHTML('afterbegin', icon(b.dataset.icon)));
}
function set(el, html) {
  if (el._content !== html) {
    el.innerHTML = html;
    el._content = html;
  }
}
function toast(s) {
  if (changingOwner) return;
  $('toast').hidden = false;
  $('toast').textContent = s;
  addon('square', 'note', s);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 2700);
}
function now() {
  return model.ts + Math.floor((performance.now() - lastSuccess) / 1000);
}
let changingOwner = false;
function reloadFarm() {
  if (changingOwner) return;
  addon('cinema', 'close');
  changingOwner = true;
  online = false;
  clearTimeout(toastTimer);
  addon('garden', 'disconnect');
  document.body.replaceChildren(document.createTextNode('正在重新确认农场身份…'));
  location.reload();
}
function tick() {
  if (changingOwner) return;
  const t = model.ts ? now() : Date.now() / 1000;
  $('clock').textContent = hm(t);
  const hour = Number(hm(t).slice(0, 2));
  const night = opts.theme === 'night' || (opts.theme === 'auto' && (hour >= 19 || hour < 6));
  document.body.classList.toggle('night', night);
  document.body.classList.toggle(
    'still',
    !opts.life || !opts.motion || matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  document.body.classList.toggle('sleeping', document.hidden);
  document.body.classList.toggle('quiet-farm', !opts.life);
  addon('life', 'tick');
  addon('garden', 'tick');
  addon('square', 'tick');
  addon('cinema', 'tick');
  if (lastSuccess && performance.now() - lastSuccess > 12500) offline();
}
function offline() {
  if (changingOwner) return;
  online = false;
  addon('life', 'disconnect');
  addon('garden', 'disconnect');
  town.sync(null);
  $('health').className = 'bad';
  $('health').querySelector('span').textContent = '已断开';
  $('banner').hidden = false;
  $('banner').textContent = model.ts
    ? '连接中断  ·  显示 ' + hm(model.ts) + ' 的快照，正在重连'
    : '本机服务未连接，正在重试';
}
function notices() {
  $('banner').hidden = !model.warnings.length;
  $('banner').textContent = model.warnings.join(' · ');
  $('health').className = demo || model.practice ? 'demo' : model.warnings.length ? 'warn' : 'ok';
  $('health').querySelector('span').textContent = model.practice
    ? '试玩中'
    : demo
      ? '演示中'
      : model.warnings.length
        ? '部分连接'
        : '已连接';
}
function projectFor(m) {
  return prefs[m.id]?.project || m.detected;
}
function nickname(m) {
  return prefs[m.id]?.alias || m.name;
}
function applyPrefs() {
  for (let m of model.members) m.project = projectFor(m);
  plots = mapMembers(model.members);
}
const profile = {};
async function readSnapshot() {
  const response = await fetch('/api/snapshot', {
    headers: { 'X-Farm-UI': '1' },
    cache: 'no-store',
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw Error('offline');
  const next = await response.json();
  const game = response.headers.get('X-Farm-Key');
  const reels = response.headers.get('X-Reel-Key');
  if (model.ts && (game !== profile.game || reels !== profile.reels)) {
    reloadFarm();
    return;
  }
  if (!model.ts)
    Object.assign(profile, {
      game,
      reels,
      owner: next.user,
      version: response.headers.get('X-Farm-Version'),
    });
  return next;
}
let refreshTimer;
async function refresh() {
  if (changingOwner) return;
  clearTimeout(refreshTimer);
  try {
    const next = demo ? demoSnapshot() : await readSnapshot();
    if (changingOwner) return;
    if (model.ts && (!!next.showNames !== !!model.showNames || next.user !== model.user)) {
      // A restarted server changed modes. Discard open editors, search and cached DOM.
      return reloadFarm();
    }
    if (!model.ts) {
      if (next.user) {
        storagePrefix =
          (next.practice ? 'farm.practice.' : 'farm.town.') +
          encodeURIComponent(next.user) +
          (next.showNames ? '.named.' : '.');
        opts = optionsForView();
        document.title = (next.practice ? '试玩农场 · ' : 'Agent 农场 · ') + next.user;
      } else if (next.showNames) storagePrefix = 'farm.named.';
      zoneNames = new Map(Object.entries(get('zones', {})));
      prefs = get('assign', {});
      fun = get('fun', {});
      addon('garden', 'init');
      addon('cinema', 'init');
    }
    if (next.ts !== model.ts) {
      lastSuccess = performance.now();
    }
    const old = model;
    const wasOnline = online;
    if (old.ts && next.ts < old.ts - 20) addon('life', 'disconnect');
    for (let m of next.members) m.detected = m.project;
    model = next;
    town.sync(model.town);
    applyPrefs();
    if (fun.day !== dayOf(model.ts)) {
      fun = { day: dayOf(model.ts), items: {} };
      put('fun', fun);
    }
    online = true;
    notices();
    if (!selected()) {
      if (focusId && tab === 'detail') toast('该成员已离开农场');
      if (returnToJobs && tab === 'detail') tab = 'jobs';
      returnToJobs = false;
      focusId =
        model.members.find((m) => m.state === 'wait')?.id ||
        model.members.find((m) => m.state === 'work')?.id ||
        model.members.find((m) => m.state !== 'job')?.id ||
        model.members[0]?.id ||
        '';
    }
    draw();
    addon('life', 'observe', old, model, wasOnline);
    addon('garden', 'refresh');
    if (panel === 'rank') renderRanks();
    if (panel === 'health') health();
  } catch (e) {
    if (!(e instanceof TypeError || e.name === 'TimeoutError')) console.warn(e.message);
    offline();
  } finally {
    if (!changingOwner) refreshTimer = setTimeout(refresh, document.hidden ? 9000 : 3000);
  }
}
function summary() {
  let html = '';
  for (let [s, text] of Object.entries(stateNames)) {
    const group = model.members.filter((m) => m.state === s),
      count = group.length,
      subs = group.filter((m) => m.parent).length;
    if ((s === 'unknown' || s === 'error') && !count && s !== filter) continue;
    html +=
      '<button title="' +
      (s === 'job'
        ? '按脚本查看计算任务和进程数'
        : '主会话 ' + (count - subs) + ' · 子任务 ' + subs) +
      '" class="' +
      s +
      (s === filter ? ' active' : '') +
      '" data-state="' +
      s +
      '" aria-pressed="' +
      (s === filter) +
      '">' +
      (s === 'job' ? icon('robot') : '<i></i>') +
      text +
      ' <strong>' +
      count +
      '</strong></button>';
  }
  set($('summary'), html);
  $('filter').hidden = !filter;
  if (filter) {
    const shown = model.members.filter((m) => m.state === filter),
      sub = shown.filter((m) => m.parent).length;
    const split = filter === 'job' ? '' : ' · 主会话 ' + (shown.length - sub) + ' / 子任务 ' + sub;
    set(
      $('filter'),
      '<button data-state="">' + stateNames[filter] + split + icon('x') + '</button>',
    );
  }
  const r = model.resources;
  const chip = (i, k, v) => '<span>' + icon(i) + k + ' <b>' + v + '</b></span>';
  set(
    $('metrics'),
    '<button data-panel="health">' +
      chip('user', demo ? '演示' : escapeText(model.user || '本机'), r.processes + ' 个进程') +
      chip('cpu', 'CPU', r.cores + ' 核') +
      chip('water', 'RSS', r.rss + ' GiB') +
      chip('bolt', 'GPU', r.gpu + ' 个进程') +
      chip('io', '读写', r.io + ' MiB/s') +
      (demo || model.practice ? '</button><small>虚构数据 · ' : '</button><small>只读采集 · ') +
      hm(model.ts) +
      ':' +
      ('0' + (model.ts % 60)).slice(-2) +
      ' 更新</small>',
  );
  $('world').style.setProperty('--flow', Math.max(0.5, 8 / (1 + r.io)) + 's');
  $('world').style.setProperty('--wind', Math.max(0.5, 10 / (1 + r.cores)) + 's');
  $('world').classList.toggle('gpu', r.gpu > 0);
}
function transform() {
  if (town.active()) zoom = town.scale();
  const v = $('view'),
    s = ratio * zoom;
  const bound = (n, f, e) => (f <= e ? (e - f) / 2 : clamp(n, e - f, 0));
  panX = bound(panX, W * s, v.clientWidth);
  const visibleHeight = phone() && $('side').offsetHeight ? $('side').offsetTop : v.clientHeight;
  panY = bound(panY, H * s, visibleHeight);
  $('world').style.transform = 'translate(' + panX + 'px,' + panY + 'px) scale(' + s + ')';
  $('percent').textContent = Math.round(zoom * 100) + '%';
  town.render();
}
function scaleTo(value, x = $('view').clientWidth / 2, y = $('view').clientHeight / 2) {
  if (town.handleZoom(value)) return;
  followOverview = false;
  const next = clamp(value, Math.min(fitZoom, 0.65), Math.max(3.2, 1.35 / ratio));
  panX = x - ((x - panX) * next) / zoom;
  panY = y - ((y - panY) * next) / zoom;
  zoom = next;
  transform();
}
function reset() {
  town.leave();
  followOverview = false;
  zoom = 1;
  panX = 0;
  panY = 0;
  transform();
}
function overview() {
  town.leave();
  followOverview = true;
  zoom = fitZoom;
  panX = 0;
  panY = 0;
  transform();
}
function nodeFor(id) {
  const direct = nodes.get(id);
  if (direct) return direct;
  const m = byId(id);
  return m?.state === 'job' ? nodes.get(jobMarkerId(m.project)) : undefined;
}
function locate(id) {
  const n = nodeFor(id);
  if (!n) return;
  const v = $('view');
  if (town.active()) town.home();
  if ((phone() || ratio < 0.73) && zoom * ratio < 0.73) scaleTo(0.73 / ratio);
  panX = v.clientWidth / 2 - n.offsetLeft * zoom * ratio;
  panY = v.clientHeight * (phone() ? 0.3 : 0.5) - n.offsetTop * zoom * ratio;
  transform();
}
function actionMark(m) {
  if (m.state === 'job') return '⚙';
  if (m.state === 'wait') return '<span class="wait-card">回信</span>';
  if (m.state !== 'work')
    return { idle: 'z ᶻ', wait: '?', error: '!', unknown: '…' }[m.state] || '';
  if (m.action.includes('思考')) return icon('lamp');
  if (m.action.includes('等待')) return icon('hour');
  if (m.action.includes('编写')) return icon('write');
  if (m.action.includes('执行')) return icon('hammer');
  if (m.action.includes('工具')) return icon('settings');
  return '';
}
function drawMap() {
  if (changingOwner) return;
  const v = $('view'),
    w = v.clientWidth,
    h = v.clientHeight;
  if (!w || !h) return;
  const members = plots.actors;
  const k = JSON.stringify([
    w,
    h,
    ...members.map((m) => [m.id, m.project, m.state === 'idle', m.state === 'job']),
  ]);
  if (k !== mapKey) {
    mapKey = k;
    const single = w < 695 && h > w;
    const layout = planMap(members, w, h, single);
    W = layout.width;
    H = layout.height;
    ratio = w / W;
    fitZoom = Math.min(w / W, h / H) / ratio;
    if (followOverview) zoom = fitZoom;
    else zoom = Math.max(zoom, Math.min(fitZoom, 0.65));
    // Extend the scenery to the viewport edges even at the smallest zoom.
    const minScale = ratio * Math.min(fitZoom, 0.65, town.scale());
    const margin = Math.ceil(Math.max(w / minScale - W, h / minScale - H) / 2) + 110;
    Object.assign($('world').style, { width: W + 'px', height: H + 'px' });
    $('world').style.setProperty('--scenery-inset', -margin + 'px');
    ground(W, H, layout.roads, layout.top, single, margin);
    $('zones').innerHTML = layout.zones;
    addon('life', 'layout', layout);
    addon('garden', 'layout', layout);
    for (let [id, el] of nodes) {
      if (layout.positions.has(id)) continue;
      nodes.delete(id);
      clearTimeout(animationTimers.get(id));
      animationTimers.delete(id);
      chains.delete(id);
      el.classList.add('leaving');
      el.disabled = true;
      setTimeout(() => el.remove(), 520);
    }
    for (let m of members) {
      let b = nodes.get(m.id);
      if (!b) {
        b = document.createElement('button');
        b.dataset.id = m.id;
        b.className = 'person';
        b.innerHTML =
          '<span class="tag"></span><span class="body"></span><span class="mood"></span><span class="say" hidden></span>';
        if (m.jobs) {
          b.classList.add('job-stack');
          b.dataset.jobs = m.project;
          b.querySelector('.body').innerHTML = sprite(m) + sprite({ ...m, name: '计算-02' });
        }
        nodes.set(m.id, b);
        $('people').append(b);
      }
      const [cx, cy, size] = layout.positions.get(m.id);
      b.style.left = cx + 'px';
      b.style.top = cy + 'px';
      b.style.setProperty('--size', size + 'px');
      b.style.setProperty('--delay', -(hash(m.id) % 210) / 100 + 's');
    }
    transform();
  } else town.render();
  for (const badge of $('zones').querySelectorAll('.job-count')) {
    const sign = badge.parentElement;
    const project = sign.dataset.zone;
    const count = plots.byProject.get(project)?.length ?? 0;
    if (badge.lastElementChild.textContent !== String(count)) {
      badge.lastElementChild.textContent = count;
      sign.setAttribute(
        'aria-label',
        '修改分区名称 · ' +
          projectName(project) +
          '（' +
          sign.querySelector('b').textContent +
          ' 人，' +
          count +
          ' 个计算任务）',
      );
    }
  }
  const activeNode = nodeFor(focusId);
  let moving = 0;
  for (let m of members) {
    let b = nodes.get(m.id);
    const active =
      tab === 'jobs' ? m.state === 'job' && jobProject === m.project : activeNode === b;
    b.classList.toggle('selected', active);
    b.classList.toggle('resting-frame', members.length > 32 && !active && ++moving > 12);
    b.classList.toggle('muted', !!filter && filter !== m.state);
    b.setAttribute('aria-pressed', active);
    b.dataset.status = m.state;
    if (m.jobs) {
      const text = projectName(m.project) + ' · ' + m.jobs.length + ' 个计算任务，点击按脚本查看';
      b.title = text;
      b.setAttribute('aria-label', text);
      set(b.querySelector('.tag'), '计算 ×' + m.jobs.length + '<span aria-hidden="true">›</span>');
      continue;
    }
    b.classList.toggle('junior', !!m.parent);
    b.dataset.action = m.action;
    b.title =
      nickname(m) +
      ' · ' +
      stateNames[m.state] +
      '\n' +
      projectName(m.project) +
      ' · ' +
      m.title +
      '\n' +
      m.action;
    b.setAttribute('aria-label', nickname(m) + ' ' + stateNames[m.state]);
    const tag = nickname(m);
    const compact =
      prefs[m.id]?.alias || tag.replace(/^子Claude-/, '子Cl-').replace(/^子Codex-/, '子Cx-');
    const nameplate = b.querySelector('.tag');
    nameplate.title = '点击改名 · ' + tag;
    if (nameplate.dataset.label !== compact) {
      set(nameplate, '<i></i><span>' + escapeText(compact) + '</span>');
      nameplate.dataset.label = compact;
      const label = nameplate.lastElementChild;
      // Measure the glyph run before constraining the tag, including with CJK font fallback.
      const range = document.createRange();
      range.selectNodeContents(label);
      for (let px = 15; px >= 10; px--) {
        label.style.fontSize = px + 'px';
        if (range.getBoundingClientRect().width / (ratio * zoom) < (m.parent ? 56 : 70)) break;
      }
    }
    b.style.setProperty('--fur', (hash(m.id) % 9) * 8 - 26 + 'deg');
    set(b.querySelector('.body'), sprite(m) + (addon('garden', 'costume', m) || ''));
    set(b.querySelector('.mood'), actionMark(m));
  }
  addon('life', 'render');
  addon('garden', 'render');
}
function daily(id) {
  return fun.items?.[id] || { whip: 0, food: 0 };
}
function info(m) {
  const line = (k, v, title = '') =>
    '<div><dt>' + k + '</dt><dd title="' + escapeText(title) + '">' + v + '</dd></div>';
  const detail = escapeText(
      zoneNames.has(m.project) ? projectName(m.project) + '（' + m.project + '）' : m.project,
    ),
    task =
      model.showNames === false
        ? (m.scriptLabel ? escapeText(m.scriptLabel) + ' · ' : '') + '标题已隐藏'
        : escapeText(m.title);
  const time = m.state === 'idle' || m.state === 'unknown' ? m.last : m.start;
  let html =
    '<div class="identity"><div class="avatar">' +
    sprite(m, true) +
    (addon('garden', 'costume', m) || '') +
    '</div><div><h3><button class="edit-name' +
    (nickname(m).replace(/[^\x00-\x7f]/g, 'aa').length > 10 ? ' long' : '') +
    '" data-panel="assign" title="修改成员昵称">' +
    escapeText(nickname(m)) +
    icon('edit') +
    '</button></h3>' +
    stat(m.state) +
    '</div></div>';
  html +=
    '<dl>' +
    line('所属项目', detail) +
    line(m.state === 'idle' ? '上次任务' : '当前任务', task) +
    line('最近动作', escapeText(m.action)) +
    line(
      m.state === 'idle'
        ? '已空闲'
        : m.state === 'unknown'
          ? '距上报'
          : m.kind === 'Claude'
            ? '已观测至少'
            : '本轮时长',
      span(model.ts - time),
    );
  if (m.owner)
    html += line(
      '父会话',
      '<button class="link" data-choose="' +
        m.parent +
        '">' +
        escapeText(prefs[m.parent]?.alias || m.owner) +
        '</button>',
    );
  if (m.workers)
    html += line('进程树', (m.pid ? 'PID ' + m.pid + ' · ' : '') + m.workers + ' 个进程');
  html +=
    '</dl><section><h4>最近活动</h4><ol class="history">' +
    m.events
      .slice(0, 4)
      .map(([t, text]) => '<li><time>' + hm(t) + '</time>' + escapeText(text) + '</li>')
      .join('') +
    '</ol></section>';
  if (demo && m.sample) {
    html +=
      '<div class="sample-action">' +
      (m.state === 'wait'
        ? '原图要保留吗？<button class="primary" data-sample="approve">演示 · 另存副本</button>'
        : m.state === 'work'
          ? '正在给猫片加水印…'
          : '副本已存好，去河边打个盹。<button class="primary" data-sample="reset">再演一次</button>') +
      '</div>';
  }
  const d = daily(m.id);
  html += addon('life', 'card', m) || '';
  html +=
    '<section><h4>趣味互动 <small>仅本地</small></h4><div class="duo"><button data-fun="whip">' +
    icon('whip') +
    '鞭子 <small>' +
    d.whip +
    '</small></button><button data-fun="food">' +
    icon(snackIcons[snack]) +
    snacks[snack] +
    ' <small>' +
    d.food +
    '</small></button></div>';
  const mood = clamp(4 + Math.floor(d.food / 2) - Math.floor(d.whip / 4), 1, 5);
  const energy = clamp(92 - Math.floor((m.today?.work || 0) / 360) + d.food * 6 - d.whip, 8, 100);
  html +=
    '<div class="energy" title="趣味精力，仅用于展示">精力 <meter min="0" max="100" value="' +
    energy +
    '"></meter>' +
    energy +
    '%</div>';
  html +=
    '<div class="extra"><span class="hearts" title="趣味心情">✦ ' +
    '♥'.repeat(mood) +
    '♡'.repeat(5 - mood) +
    '</span><button data-panel="snack" class="link">换投喂物</button></div></section>';
  html +=
    '<div class="source"><span>' +
    escapeText(m.source) +
    '</span><button class="link" data-panel="assign">改名 / 分区</button></div>';
  return html;
}
function showJobs(project = null, { restore = false, search = '' } = {}) {
  if (!restore) {
    jobProject = project;
    jobQuery = search;
    jobScroll = 0;
    openScripts.clear();
  }
  if (jobProject !== null || filter !== 'job') filter = '';
  tab = 'jobs';
  returnToJobs = false;
  document.body.classList.remove('closed');
  draw();
  $('jobFind').value = jobQuery;
  $('details').scrollTop = jobScroll;
  if (phone() && project !== null) locate(jobMarkerId(project));
}
function matches(m, q) {
  return (
    !q ||
    [
      m.name,
      nickname(m),
      m.project,
      projectName(m.project),
      defaultProjectName(m.project),
      m.title,
      m.scriptLabel,
      m.pid && 'PID ' + m.pid,
    ]
      .join(' ')
      .toLowerCase()
      .includes(q)
  );
}
// A snapshot can add or retire many PIDs while a user is picking one.
// Keep surviving buttons and keyboard focus, appending new tasks at the end.
function jobRows(body, items) {
  const previous = new Map([...body.children].map((el) => [el.dataset.choose, el]));
  for (const m of items.sort(memberOrder)) {
    let row = previous.get(m.id);
    if (!row) {
      row = document.createElement('button');
      row.className = 'job-row';
      row.dataset.choose = m.id;
      body.append(row);
    }
    previous.delete(m.id);
    const id = m.pid ? 'PID ' + m.pid : (m.workers || 1) + ' 个进程';
    set(
      row,
      `<span>${escapeText(nickname(m))}</span><small>${m.gpu ? 'GPU · ' : ''}${escapeText(id)}</small>`,
    );
  }
  for (const row of previous.values()) row.remove();
}
function jobList() {
  if (!$('jobFind')) {
    set(
      $('details'),
      '<div class="search job-search"><div id="jobStats"></div><input type="search" id="jobFind" aria-label="搜索计算任务" placeholder="搜索脚本、PID、任务编号"></div><div id="jobList"></div><p id="jobEmpty" class="empty" hidden></p>',
    );
    if (model.showNames === false) $('jobFind').placeholder = '搜索脚本编号、任务编号、昵称';
    $('jobFind').value = jobQuery;
    $('jobFind').oninput = () => {
      jobQuery = $('jobFind').value;
      openScripts.clear();
      $('details').scrollTop = 0;
      jobList();
    };
  }
  const q = jobQuery.trim().toLowerCase();
  const jobs =
    jobProject === null
      ? model.members.filter((m) => m.state === 'job')
      : plots.byProject.get(jobProject) || [];
  const groups = new Map();
  let total = 0,
    processes = 0;
  for (const m of jobs) {
    if (!matches(m, q)) continue;
    const key = JSON.stringify([m.project, m.scriptLabel || m.title]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
    total++;
    processes += m.workers || 1;
  }
  set(
    $('jobStats'),
    (jobProject === null ? '' : '<strong>' + escapeText(projectName(jobProject)) + '</strong>') +
      (q ? '匹配 ' : '') +
      total +
      ' 项任务 · ' +
      groups.size +
      ' 组 · ' +
      processes +
      ' 个进程',
  );
  // Keep existing groups in place as counts change. Swapping equal-sized
  // groups during a refresh could otherwise move a click onto another script.
  const list = $('jobList');
  const previous = new Map([...list.children].map((el) => [el.firstChild.dataset.script, el]));
  const rows = [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  for (const [key, items] of rows) {
    let block = previous.get(key);
    if (!block) {
      block = document.createElement('div');
      block.innerHTML = '<button class="script"></button><div class="job-rows"></div>';
      block.firstChild.dataset.script = key;
      list.append(block);
    }
    previous.delete(key);
    const [button, body] = block.children;
    const first = items[0];
    const expanded = openScripts.get(key) ?? (!!q && total <= 12);
    const count = items.reduce((n, m) => n + (m.workers || 1), 0);
    const subtitle =
      (jobProject === null ? projectName(first.project) + ' · ' : '') + count + ' 个进程';
    button.setAttribute('aria-expanded', expanded);
    set(
      button,
      `<span class="script-text"><strong>${escapeText(first.scriptLabel || first.title)}</strong><small>${escapeText(subtitle)}</small></span>
      <b>${items.length} 项</b><span class="arrow" aria-hidden="true">›</span>`,
    );
    body.hidden = !expanded;
    if (expanded) jobRows(body, items);
    else if (body.firstChild) body.replaceChildren();
  }
  for (const block of previous.values()) block.remove();
  $('jobEmpty').hidden = total !== 0;
  if (!total) $('jobEmpty').textContent = q ? '没有匹配的计算任务' : '当前没有运行中的计算任务';
}
function side() {
  if (tab === 'farm') {
    listKey = '';
    if (addon('garden', 'side')) return;
    tab = 'detail';
  }
  const m = selected();
  $('heading').textContent = tab === 'jobs' ? '计算任务' : tab === 'list' ? '花名册' : '成员详情';
  const n = model.members.filter((x) => x.state !== 'job').length;
  set(
    $('all'),
    icon('list') +
      (tab === 'jobs'
        ? '返回花名册'
        : tab === 'list'
          ? '返回详情'
          : returnToJobs
            ? '返回计算任务'
            : '全部成员 ' + n),
  );
  if (tab === 'jobs') {
    const entering = !$('jobFind');
    listKey = '';
    jobList();
    if (entering) $('details').scrollTop = jobScroll;
    return;
  }
  if (tab === 'list') {
    if (!$('find')) {
      $('details').innerHTML =
        '<div class="search"><input id="find" aria-label="查找成员" placeholder="搜索名字、项目、任务、PID"></div><div id="list"></div>';
      $('details')._content = null;
      if (model.showNames === false) $('find').placeholder = '搜索昵称、分区、任务编号';
      $('details').scrollTop = 0;
      $('find').value = query;
      $('find').oninput = () => {
        query = $('find').value;
        list();
      };
    }
    list();
    return;
  }
  if (!m) {
    listKey = '';
    set(
      $('details'),
      '<p class="empty">暂未检测到在线会话<br><a href="?demo">先逛逛演示农场</a></p>',
    );
    return;
  }
  const signature = [
    m.id,
    m.title,
    m.scriptLabel,
    m.action,
    m.state,
    m.project,
    m.workers,
    projectName(m.project),
    prefs[m.parent]?.alias || m.owner,
    m.events.map((a) => a.join()),
    nickname(m),
    Math.floor((m.today?.work || 0) / 360),
    snack,
    JSON.stringify(daily(m.id)),
    addon('life', 'level', m.id),
    addon('garden', 'costume', m),
    opts.life,
  ].join('|');
  if (signature !== listKey || $('find')) {
    const top = $('details').scrollTop;
    set($('details'), info(m));
    $('details').scrollTop = signature.split('|')[0] === listKey.split('|')[0] ? top : 0;
    listKey = signature;
  } else {
    const t = m.state === 'idle' || m.state === 'unknown' ? m.last : m.start;
    $('details').querySelector('dl > div:nth-child(4) dd').textContent = span(model.ts - t);
  }
}
function list() {
  const q = query.trim().toLowerCase();
  const results = q ? mapMembers(model.members.filter((m) => matches(m, q))) : plots;
  const rows = results.actors.filter((m) => !filter || filter === m.state);
  const order = ['wait', 'error', 'work', 'unknown', 'stack', 'idle', 'job'];
  const rank = (m) => order.indexOf(m.jobs ? 'stack' : m.state);
  rows.sort((a, b) => rank(a) - rank(b) || memberOrder(a, b));
  set(
    $('list'),
    rows
      .map((m) =>
        m.jobs
          ? `<button class="job-summary" data-jobs="${escapeText(m.project)}">${sprite(m, true)}
            <span><strong>${escapeText(projectName(m.project))}</strong><small>按脚本查看</small></span>
            <span class="badge job">${m.jobs.length} 项 ›</span></button>`
          : '<button data-choose="' +
            m.id +
            '" title="' +
            escapeText(m.title) +
            '">' +
            sprite(m, true) +
            '<span><strong>' +
            escapeText(nickname(m)) +
            '</strong><small>' +
            escapeText(
              m.state === 'job'
                ? (m.scriptLabel || m.title) + (m.pid ? ' · PID ' + m.pid : '')
                : projectName(m.project),
            ) +
            '</small></span>' +
            stat(m.state) +
            '</button>',
      )
      .join('') || '<p class="empty">没有匹配的成员</p>',
  );
}
function draw() {
  summary();
  drawMap();
  side();
  tick();
}
function choose(id, go = false) {
  if (!byId(id)) {
    toast('该会话已离线');
    return;
  }
  returnToJobs = tab === 'jobs' && byId(id).state === 'job';
  if (returnToJobs) jobScroll = $('details').scrollTop;
  focusId = id;
  tab = 'detail';
  if (filter && filter !== selected().state) filter = '';
  document.body.classList.remove('closed');
  draw();
  if (go) requestAnimationFrame(() => locate(id));
}
const cursorTool = document.createElement('div');
cursorTool.id = 'cursorTool';
cursorTool.setAttribute('aria-hidden', 'true');
cursorTool.hidden = true;
document.body.append(cursorTool);
let pointer = null;
function positionTool() {
  cursorTool.hidden = !mode || !pointer;
  if (cursorTool.hidden) return;
  const { x, y } = pointer;
  const left = x + 80 < innerWidth ? x + 10 : x - 74;
  const top = y + 80 < innerHeight ? y + 10 : y - 74;
  cursorTool.style.transform = 'translate3d(' + left + 'px,' + top + 'px,0)';
}
function trackPointer(e) {
  pointer = e.pointerType === 'touch' ? null : { x: e.clientX, y: e.clientY };
  if (mode) positionTool();
}
function clearPointer() {
  pointer = null;
  cursorTool.hidden = true;
}
document.addEventListener('pointermove', trackPointer, { passive: true });
document.addEventListener('pointerdown', trackPointer, { passive: true });
document.documentElement.addEventListener('pointerleave', clearPointer);
window.addEventListener('blur', clearPointer);
window.addEventListener('resize', positionTool);
function updateTools() {
  const food = document.querySelector('button[data-mode="food"]');
  food.innerHTML = icon(snackIcons[snack]) + '投喂';
  food.title = '投喂 · ' + snacks[snack];
  const groupFood = $('rallyMenu').querySelector('[data-group="food"]');
  groupFood.innerHTML = icon(snackIcons[snack]) + '全体投喂';
  groupFood.title = '全体投喂 · ' + snacks[snack];
  for (const b of document.querySelectorAll('button[data-mode]')) {
    const active = b.dataset.mode === mode;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', active);
  }
  cursorTool.dataset.iconName = mode === 'food' ? snackIcons[snack] : mode;
  cursorTool.innerHTML = mode ? icon(cursorTool.dataset.iconName) : '';
  positionTool();
}
function toggleMode(next) {
  mode = next === mode ? '' : next;
  updateTools();
  if (mode)
    toast((mode === 'whip' ? '督工' : '投喂 · ' + snacks[snack]) + '模式 · 点击小人，Esc 退出');
  else $('toast').hidden = true;
}
function sound(kind) {
  if (!opts.sound || !opts.life || document.hidden) return;
  try {
    const ctx = (sound.ctx ||= new AudioContext());
    ctx.resume();
    const g = ctx.createGain(),
      a = ctx.currentTime;
    g.connect(ctx.destination);
    g.gain.setValueAtTime(0.105, a);
    g.gain.exponentialRampToValueAtTime(0.001, a + 0.23);
    let src;
    if (kind === 'whip') {
      src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.15), ctx.sampleRate);
      const samples = src.buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    } else {
      src = ctx.createOscillator();
      src.frequency.value = 565;
      src.frequency.exponentialRampToValueAtTime(1010, a + 0.15);
    }
    src.connect(g);
    src.start();
    src.stop(a + 0.24);
  } catch {}
}
function effect(m, type, text, combo = 0) {
  if (!opts.life || document.hidden) return;
  const b = nodeFor(m.id);
  if (!b) return;
  const say = b.querySelector('.say');
  const nodeId = b.dataset.id;
  clearTimeout(animationTimers.get(nodeId));
  b.removeAttribute('data-fx');
  if (text) void b.offsetWidth;
  b.dataset.fx = type;
  b.dataset.level =
    combo >= 20 ? '20' : combo >= 10 ? '10' : combo >= 5 ? '5' : combo >= 3 ? '3' : '1';
  animationTimers.set(
    nodeId,
    setTimeout(() => {
      say.hidden = true;
      b.removeAttribute('data-fx');
      animationTimers.delete(nodeId);
    }, 2400),
  );
  b.querySelector('.burst')?.remove();
  say.hidden = !text;
  if (!text) return;
  say.textContent = (combo > 1 ? combo + ' 连击 · ' : '') + text;
  const rect = b.getBoundingClientRect(),
    v = $('view').getBoundingClientRect();
  const scale = ratio * zoom;
  say.style.maxWidth = Math.min(320, (v.width - 24) / scale) + 'px';
  say.style.fontSize = clamp(16 * scale, 13, 22) / scale + 'px';
  const half = say.getBoundingClientRect().width / 2 + 6;
  say.classList.toggle('under', rect.top - v.top < (say.offsetHeight + 10) * scale);
  const center = rect.left + rect.width / 2;
  const shift = (clamp(center, v.left + half, v.right - half) - center) / scale;
  say.style.marginLeft = shift + 'px';
  say.style.setProperty('--tip', -shift + 'px');
  const fx = document.createElement('span');
  fx.className = 'burst ' + type;
  fx.innerHTML =
    type === 'whip'
      ? icon('whip') + '<em>!</em>'
      : type === 'food'
        ? icon(snackIcons[snack]) + '<em>♥</em>'
        : '<em>✦</em>';
  b.append(fx);
  setTimeout(() => fx.remove(), 850);
}
function nextReply(node, key, m) {
  // Each member goes through a shuffled deck per tool, without repeating at the boundary.
  const decks = (node.replies ||= {});
  const deck = (decks[(m?.id || '') + key] ||= { remaining: [], last: '' });
  if (!deck.remaining.length) {
    const pool = addon('life', 'lines', m, key) || replies[key] || ['知道了！'];
    deck.remaining = [...pool];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck.remaining[i], deck.remaining[j]] = [deck.remaining[j], deck.remaining[i]];
    }
    if (!deck.last) {
      deck.remaining.splice(deck.remaining.indexOf(pool[0]), 1);
      deck.remaining.push(pool[0]);
    } else if (deck.remaining.at(-1) === deck.last) {
      deck.remaining.unshift(deck.remaining.pop());
    }
  }
  deck.last = deck.remaining.pop();
  return deck.last;
}
function play(m, type, { group = false, quiet = false } = {}) {
  if (!m) return;
  if (!group) sound(type);
  const d = daily(m.id);
  d[type]++;
  d.name = m.name;
  fun.items[m.id] = d;
  let combo = 0;
  if (type === 'whip') {
    const last = chains.get(m.id),
      t = performance.now();
    combo = last && t - last.t < 2200 ? last.n + 1 : 1;
    chains.set(m.id, { n: combo, t });
  }
  const key = type === 'whip' ? type : snackIcons[snack];
  const text = quiet ? '' : milestones[combo] || nextReply(nodeFor(m.id), key, m);
  addon('life', 'interact', m, type, combo, group);
  effect(m, type, text, combo);
  if (!group) {
    put('fun', fun);
    side();
  }
}

function setRally(open, restoreFocus = false) {
  if (open) addon('garden', 'menu', false);
  $('rallyMenu').hidden = !open;
  $('rallyToggle').setAttribute('aria-expanded', open);
  if (restoreFocus) $('rallyToggle').focus({ preventScroll: true });
}
function dismissRally(event) {
  if (!$('rallyMenu').hidden && !$('rally').contains(event.target)) setRally(false);
}
// On narrow screens the zoom controls move when this row closes. Let a
// pointer click land on its original button before moving the controls.
document.addEventListener('click', dismissRally);
document.addEventListener('focusin', (e) => {
  if (e.target.matches(':focus-visible')) dismissRally(e);
});
const titles = {
  settings: '农场设置',
  health: '连接与资源',
  rank: '今日榜',
  sky: '小镇气象台',
  assign: '成员设置',
  zone: '修改分区名称',
  snack: '选择投喂物',
};
function openPanel(name, target) {
  if (name === 'rally') return setRally($('rallyMenu').hidden);
  if (name === 'list') {
    if (tab === 'jobs' || filter === 'job') filter = '';
    returnToJobs = false;
    tab = tab === 'list' && !document.body.classList.contains('closed') ? 'detail' : 'list';
    document.body.classList.remove('closed');
    draw();
    return;
  }
  if (name === 'assign' && !target) target = selected();
  if (name === 'assign' && !target) return;
  panel = name;
  $('dialogTitle').textContent = titles[name];
  // All panels share this node. Keep its DOM and set()'s cached markup in sync.
  const el = $('content');
  if (name === 'rank') renderRanks();
  if (name === 'health') health();
  if (name === 'sky') addon('life', 'report');
  if (name === 'settings') {
    set(
      el,
      '<label>农场光照<select id="theme"><option value="auto">跟随本机时钟</option><option value="day">白天</option><option value="night">夜晚</option></select></label>' +
        [
          ['sound', '互动音效'],
          ['motion', '角色与环境动画'],
          ['chat', '随机趣味台词'],
          ['life', '娱乐展示与互动特效'],
          ['weather', '天气效果'],
          ['wander', '休息区散步'],
          ['radio', '小镇广播'],
        ]
          .map(([k, v]) => '<label>' + v + '<input type="checkbox" id="' + k + '"></label>')
          .join('') +
        (addon('cinema', 'settings') || '') +
        '<p>改名和今日互动榜保存在此浏览器。接入经营服务后，物品和亲密度按账号保存。农场不会向 Agent 发送指令。</p>',
    );
    for (let k of ['theme', 'sound', 'motion', 'chat', 'life', 'weather', 'wander', 'radio']) {
      const b = $(k);
      if (k === 'theme') b.value = opts[k];
      else b.checked = opts[k];
      b.onchange = () => {
        opts[k] = k === 'theme' ? b.value : b.checked;
        put('opts', opts);
        tick();
        if (k === 'sound') sound('food');
        if (!opts.life && mode) toggleMode(mode);
        if (!opts.life && tab === 'farm') tab = 'detail';
        if (model.ts) draw();
      };
    }
  }
  if (name === 'assign') nameEditor(el, target);
  if (name === 'zone') nameEditor(el, null, target);
  if (name === 'snack') {
    set(
      el,
      '<div class="tabs">' +
        snacks
          .map(
            (s, i) =>
              '<button data-snack="' +
              i +
              '" class="' +
              (snack === i ? 'active' : '') +
              '">' +
              icon(snackIcons[i]) +
              s +
              '</button>',
          )
          .join('') +
        '</div>',
    );
  }
  if (!$('modal').open) $('modal').showModal();
  // A native modal is in the top layer, above every element in the page.
  $('modal').append(cursorTool);
  if (name === 'assign' || name === 'zone') {
    $('alias').focus();
    $('alias').select();
  }
}
function nameEditor(el, member, zone) {
  const original = member ? member.name : defaultProjectName(zone);
  const projectField = member
    ? `<label>所在分区<input maxlength="36" id="proj" list="projects" placeholder="${escapeText(member.detected)}"></label>
       <datalist id="projects">${[
         ...new Set([...Object.keys(places), ...model.members.map((m) => m.project)]),
       ]
         .map((p) => `<option value="${escapeText(p)}">${escapeText(projectName(p))}</option>`)
         .join('')}</datalist>`
    : '';
  set(
    el,
    `<form id="nameEditor" autocomplete="off">
    <label>${member ? '昵称' : '分区名'}<input maxlength="16" id="alias" placeholder="${escapeText(original)}"></label>
    ${projectField}
    <p>默认名称为 ${escapeText(original)}。${member ? '分区留空时自动识别为 ' + escapeText(member.detected) + '。' : '只修改显示名称，成员分组保持不变。'}设置仅保存在当前浏览器。</p>
    <div class="name-actions"><button type="button" id="restoreName">恢复默认名称</button><button class="primary" id="save">保存</button></div>
  </form>`,
  );
  const input = $('alias');
  input.value = (member ? prefs[member.id]?.alias : zoneNames.get(zone)) || '';
  if (member) $('proj').value = prefs[member.id]?.project || '';
  $('restoreName').onclick = () => {
    input.value = '';
    input.focus();
  };
  $('nameEditor').onsubmit = (event) => {
    event.preventDefault();
    const alias = input.value.trim();
    let saved;
    if (member) {
      const project = $('proj').value.trim();
      if (alias || project) prefs[member.id] = { alias, project };
      else delete prefs[member.id];
      saved = put('assign', prefs);
      applyPrefs();
    } else {
      if (alias) zoneNames.set(zone, alias);
      else zoneNames.delete(zone);
      saved = put('zones', Object.fromEntries(zoneNames));
      mapKey = '';
    }
    draw();
    $('modal').close();
    if (!saved) toast('浏览器未能保存设置，本次更改仅在当前页面有效');
  };
}
function health() {
  if (model.practice) {
    const doors = Object.entries(model.doors).filter(
      ([who, port]) => who !== model.user && Number.isInteger(port) && port > 0 && port < 65536,
    );
    const visit = doors.map(([who, port]) => {
      const url = new URL('/', location.origin);
      url.port = String(port);
      return `<a target="_blank" rel="noopener" href="${escapeText(url.href)}">${escapeText(who)}家 ↗</a>`;
    });
    set(
      $('content'),
      `<h3>冬日试玩 · ${escapeText(model.user)}家</h3>
      <p>这里的成员、天气和日期都是虚构的。没有读取真实会话。按 Ctrl+C 停止试玩后，经营存档会随临时目录一起清理。</p>
      <p>小满寄了鸡腿给橘子。去信箱回个礼，给中央树浇水，再把三份木料送到溪谷木桥。橘子家的放映机还留着昨天的胶片。</p>
      <p>换一户体验，一起修桥、收信或看院子。新窗口和当前窗口可以同时玩。</p>
      <p>${visit.join('　')}</p>`,
    );
    return;
  }
  const r = model.resources;
  set(
    $('content'),
    '<p><b>' +
      (demo || model.practice
        ? '演示中 · 成员和资源均为虚构'
        : online
          ? '本机连接正常'
          : '暂时断开') +
      '</b>　时间跟随运行农场的电脑。</p>' +
      '<p>' +
      r.processes +
      ' 个进程，CPU 约 ' +
      r.cores +
      ' 核。RSS 合计 ' +
      r.rss +
      ' GiB，包含重复的共享页。读写合计 ' +
      r.io +
      ' MiB/s。</p>' +
      '<p>检测到 ' +
      r.gpu +
      ' 个计算进程打开 GPU 设备。风标速度跟随 CPU，河流跟随进程读写，工坊亮光提示 GPU 设备占用。仅展示当前用户可归属的数据。</p>' +
      '<p>状态依据 Codex 线程与 Claude 会话事件。子任务看近期日志，长时间没有新证据显示待确认。空闲指当前轮次已结束或会话空闲。计算任务按脚本名和进程树估计。未识别的进程不会冒充 Agent。</p>' +
      (demo
        ? '<p>点击分区牌或角色头顶的名字，给他们改个名。</p>'
        : model.showNames
          ? '<p>正在显示项目名和会话标题，分享屏幕前请检查内容。</p>'
          : '<p>分区默认用编号，任务标题已隐藏。点击分区牌可以改名。需要看原名时，用 python3 server.py --show-names 启动。</p>') +
      (location.protocol === 'file:'
        ? '<p>在 Linux 上运行 <code>python3 demo.py</code> 试玩种菜、修桥和送礼。想看自己的会话，请运行 <code>python3 server.py</code>。</p>'
        : demo
          ? '<p><a href="/">回到本机农场</a></p>'
          : '<p><a href="?demo">逛逛演示农场</a></p>'),
  );
}
const ranks = {
  work: '劳模',
  late: '加班',
  idle: '摸鱼',
  done: '完成轮次',
  tokens: 'Token',
  whip: '挨鞭',
  food: '投喂',
};
function renderRanks() {
  let rows = model.ranks.map((r) => ({
    name: nickname(r),
    value: r[rankType],
  }));
  if (['whip', 'food'].includes(rankType))
    rows = Object.entries(fun.items || {}).map(([id, r]) => ({
      name: prefs[id]?.alias || byId(id)?.name || r.name,
      value: r[rankType],
    }));
  rows = rows
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 10);
  set(
    $('content'),
    '<div class="tabs">' +
      Object.entries(ranks)
        .map(
          ([k, v]) =>
            '<button class="' +
            (rankType === k ? 'active' : '') +
            '" data-rank="' +
            k +
            '">' +
            v +
            '</button>',
        )
        .join('') +
      '</div><ol class="leaders">' +
      rows
        .map(
          (r) =>
            '<li><div><strong>' +
            escapeText(r.name) +
            '</strong><b>' +
            (['work', 'late', 'idle'].includes(rankType)
              ? span(r.value)
              : r.value.toLocaleString()) +
            '</b></div></li>',
        )
        .join('') +
      '</ol>' +
      (!rows.length ? '<p class="empty">今天还没有可统计的记录</p>' : '') +
      '<p>按本机自然日统计。' +
      ({
        tokens: '仅统计观测到的 Codex 线程累计 Token 增量，无法用于计费。',
        done: 'Codex 取当日完成轮数，Claude 取观测到的完成切换。',
        late: '仅统计观测期间 22:00 至次日 07:00 的工作时长。',
        idle: '按观测到的空闲时长排名，仅供娱乐。',
        work: '按农场运行期间观测到的工作时长排名。',
      }[rankType] || '只统计本浏览器中的娱乐互动。') +
      '</p>',
  );
}
$('modal').onclose = () => {
  // A queued close event may arrive after the next panel has already opened.
  if (!$('modal').open) {
    panel = '';
    document.body.append(cursorTool);
  }
};
$('modal').onclick = (e) => {
  if (e.target === $('modal')) $('modal').close();
};
$('dismiss').onclick = () => $('modal').close();
function closeSide() {
  document.body.classList.add('closed');
  transform();
}
$('close').onclick = closeSide;
$('less').onclick = () => scaleTo(zoom / 1.2);
$('more').onclick = () => scaleTo(zoom * 1.2);
$('home').onclick = overview;
$('percent').onclick = reset;
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (demo && d.sample) {
    approvedAt = d.sample === 'approve' ? Math.floor(Date.now() / 1000) : 0;
    refresh();
    return;
  }
  if (d.jobs !== undefined)
    return showJobs(d.jobs, { search: b.classList.contains('job-summary') ? query : '' });
  if (d.script !== undefined) {
    openScripts.set(d.script, b.getAttribute('aria-expanded') !== 'true');
    jobList();
    return;
  }
  if (b === $('all') && returnToJobs && tab === 'detail')
    return showJobs(jobProject, { restore: true });
  if (b === $('all') && tab === 'farm') return addon('garden', 'back');
  if (d.zone !== undefined) return openPanel('zone', d.zone);
  if (d.panel) return openPanel(d.panel);
  if (d.mode) return toggleMode(d.mode);
  if (d.id) {
    const m = byId(d.id);
    if (!m) return;
    if (e.target.closest('.tag')) return openPanel('assign', m);
    if (e.target.closest('.wait-card')) return choose(d.id, true);
    if (mode) {
      play(m, mode);
      return;
    }
    if (e.shiftKey) {
      play(m, 'whip');
      return;
    }
    choose(d.id, phone());
    return;
  }
  if (d.choose) return choose(d.choose, true);
  if (d.fun) {
    locate(focusId);
    play(selected(), d.fun);
    return;
  }
  if (d.state !== undefined) {
    if (
      d.state === 'job' &&
      (filter !== 'job' || tab !== 'jobs' || document.body.classList.contains('closed'))
    ) {
      filter = 'job';
      return showJobs();
    }
    filter = filter === d.state ? '' : d.state;
    if (tab === 'jobs') tab = 'list';
    draw();
    if (filter && !model.members.some((m) => m.state === filter))
      toast('暂时没有' + stateNames[filter] + '的成员');
  }
  if (d.rank) {
    rankType = d.rank;
    renderRanks();
  }
  if (d.snack) {
    snack = Number(d.snack);
    updateTools();
    $('modal').close();
    side();
  }
  if (d.group) {
    setRally(false, true);
    overview();
    const items = model.members.filter((m) => m.state !== 'job');
    if (d.group !== 'join') sound(d.group);
    const speaker = items.find((m) => m.id === focusId) || items[0];
    for (let m of items) {
      const quiet = items.length > 12 && m !== speaker;
      if (d.group === 'join') effect(m, 'join', quiet ? '' : '到！');
      else play(m, d.group, { group: true, quiet });
    }
    put('fun', fun);
    addon('life', 'save');
    side();
    const action = { join: '点名', food: '投喂', whip: '督工' }[d.group];
    toast('已' + action + ' ' + items.length + ' 位成员 · 纯娱乐');
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || $('modal').open || $('cinema').open) return;
  if (!$('rallyMenu').hidden) return setRally(false, true);
  if (addon('square', 'dismiss')) return;
  if (addon('garden', 'dismiss')) return;
  if (town.dismiss()) return;
  if (mode) toggleMode(mode);
  else if (filter) {
    filter = '';
    if (tab === 'jobs') tab = 'list';
    draw();
  } else closeSide();
});
const viewport = $('view');
viewport.onwheel = (e) => {
  e.preventDefault();
  const r = viewport.getBoundingClientRect();
  scaleTo(zoom * Math.exp(-e.deltaY * 0.0012), e.clientX - r.left, e.clientY - r.top);
};
viewport.onpointerdown = (e) => {
  dismissRally(e);
  if (town.active() || e.button !== 0 || e.target.closest('button')) return;
  viewport.setPointerCapture(e.pointerId);
  drag = [e.clientX, e.clientY, panX, panY];
  viewport.classList.add('drag');
};
viewport.onpointermove = (e) => {
  if (!drag) return;
  panX = drag[2] + e.clientX - drag[0];
  panY = drag[3] + e.clientY - drag[1];
  transform();
};
viewport.onlostpointercapture = () => {
  drag = null;
  viewport.classList.remove('drag');
};
new ResizeObserver(() => {
  if (model.ts) drawMap();
}).observe(viewport);
setInterval(() => {
  if (
    !opts.life ||
    !opts.chat ||
    document.body.classList.contains('still') ||
    document.hidden ||
    !online ||
    mode ||
    $('modal').open
  )
    return;
  const ms = model.members.filter((m) => m.state === 'work' && !animationTimers.has(m.id));
  if (!ms.length) return;
  const text = [
    '萝卜快熟啦！',
    '今天也要加油！',
    '老板来了！',
    '再来杯咖啡？',
    '慢工出细活～',
    '认真工作中！',
  ];
  effect(
    ms[Math.floor(Math.random() * ms.length)],
    'talk',
    text[Math.floor(Math.random() * text.length)],
  );
}, 38000);
if (phone()) document.body.classList.add('closed');
mobileLayout.addEventListener('change', () => {
  // On narrow screens the desktop sidebar becomes a drawer over the toolbar.
  if (phone()) closeSide();
});
document.addEventListener('visibilitychange', tick);
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', tick);
initIcons();
town.init();
addon('life', 'init');
addon('postOffice', 'init');
addon('square', 'init');
updateTools();
tick();
setInterval(tick, 1000);
refresh();
