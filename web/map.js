'use strict';
const $ = (id) => document.getElementById(id);
const clamp = (x, a, b) => Math.max(a, Math.min(x, b));
const escapeText = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[x],
  );
const svgPaths = {
  village: '<path d="M2 13 8 8l6 5m-10-1v8h8v-8M11 7l5-4 6 5m-2-1v12h-5m0-9h2m-9 6v4"/>',
  back: '<path d="m15 6-6 6 6 6"/>',
  forward: '<path d="m9 6 6 6-6 6"/>',
  lamp: '<path d="M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0q0 4-4 7v2z" fill="#ffdc49"/><path d="M10 20h4m-3 2h2"/>',
  hammer:
    '<path fill="#e9a462" d="M2 20 14 8l3 3L5 23z"/><path d="m9 5 4-4 9 9-4 4z" fill="#c0d3dc"/>',
  hour: '<path d="M6 3h12c0 9-12 9-12 18h12C18 12 6 12 6 3z" fill="#f8cd64"/><path d="M4 2h16M4 22h16"/>',
  write: '<path d="M3 16 16 3l5 5L8 21l-6 1z" fill="#ffbf6f"/><path d="m14 5 5 5M3 16l5 5"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M9 4l1-2h4l1 2 2 1 2-.3 2 3.5-1.4 2V14l1.4 1.8-2 3.5-2-.3-2 1-1 2h-4l-1-2-2-1-2 .3-2-3.5L4.4 14v-4L3 8l2-3.3 2 .3z"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  edit: '<path d="m15 5 4 4M4 16 17 3a2 2 0 0 1 3 3L7 19l-4 1zM12 20h9"/>',
  target:
    '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="1"/><path d="M2 12h3m14 0h3M12 2v3m0 14v3"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5"/>',
  cup: '<path d="M6 3h12v6c0 9-12 9-12 0zM12 16v5m-5 0h10M6 5H2q0 6 4 6m12-6h4q0 6-4 6"/>',
  horn: '<path d="M3 9v6h5l11 5V4L8 9H3zm5 6 2 6h3l-2-5M8 9v6m14-5v4"/>',
  robot:
    '<rect x="3" y="7" width="18" height="13" rx="4"/><path d="M12 7V3m-1 0h2M8 12v3m8-3v3M1 12v3m22-3v3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-10 16-10 16 0z"/>',
  cpu: '<rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3M10 10h4v4h-4z"/>',
  water: '<path d="M12 2C9 7 5 11 5 15a7 7 0 0 0 14 0c0-4-4-8-7-13zM8 15q0 3 3 3"/>',
  io: '<path d="M7 20V4l-4 4m4-4 4 4m6-4v16l-4-4m4 4 4-4"/>',
  bolt: '<path d="M14 2L4 14h7l-1 8 10-13h-7z"/>',
  whip: '<g stroke="#674027" stroke-width="1.4"><path d="M7 16C10 0 23 0 22 8s-13 5-9 0q2.5-3 5 0" stroke-width="3.2"/><path d="M7 16C10 0 23 0 22 8s-13 5-9 0q2.5-3 5 0" stroke="#e49a4d" stroke-width="1.3"/><path fill="#b66a37" d="M6 13l4 2-4 7-4-2z"/><path stroke="#ffca62" d="M6 15l2 1m-4 2 2 1"/></g>',
  food: '<g stroke="#754424" stroke-width="1.4"><path fill="#fff" d="M8 13l-4 3c-4-1-3 4 0 4q3 4 4-1l4-4z"/><path fill="#ef963c" d="M6 13C9-4 25 1 21 11c-2 5-9 4-10 7q-6-1-5-5z"/><path stroke="#ffe0a3" d="M10 9q2-4 6-4"/></g>',
  coffee:
    '<g stroke="#71452b" stroke-width="1.5"><path d="M17 10h3a3 3 0 0 1 0 6h-4" fill="#f5d59b"/><path d="M2 9h16q0 12-8 12T2 9" fill="#fdf5dd"/><ellipse cx="10" cy="9" rx="8" ry="2.1" fill="#a85c2f"/><path d="M7 5c2-2-2-2 0-4m5 4c2-2-2-2 0-4" stroke="#fff1d0" stroke-width="2.2"/></g>',
  tea: '<g stroke="#783f3e" stroke-width="1.4"><path d="M12 9l4-8h3l-4 9" fill="#f37d94"/><path d="M4 8h16l-2 14H6z" fill="#f7c38f"/><path d="M3 6h18v3H3z" fill="#fff4dd"/><g fill="#653633" stroke="none"><circle cx="9" cy="19" r="1.4"/><circle cx="15" cy="19" r="1.4"/><circle cx="12" cy="16" r="1.4"/></g><path d="M7 11v3" stroke="#fff4dd"/></g>',
  leaf: '<path d="M4 19C-1 4 15 7 21 2q2 19-17 17zM2 22 15 10"/>',
};
function icon(name) {
  return '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + svgPaths[name] + '</svg>';
}
function hash(s) {
  let x = 0;
  for (let c of s) x = (Math.imul(x, 31) + c.charCodeAt(0)) >>> 0;
  return x;
}
const places = Object.assign(Object.create(null), {
  像素菜园: ['像素菜园', 0],
  汽水工坊: ['汽水工坊', 1],
  月牙水车: ['月牙水车', 2],
  猫爪书屋: ['猫爪书屋', 4],
  松果学堂: ['松果学堂', 3],
  苹果林: ['苹果林', 5],
  蜂蜜小屋: ['蜂蜜小屋', 6],
  日常工作: ['综合工坊', 8],
});
const defaultProjectName = (p) => places[p]?.[0] || p || '休息区';
function sign(project, count, x, y, hasJobs = false) {
  const label = escapeText(projectName(project));
  return `<button class="sign${project ? '' : ' rest'}" data-zone="${escapeText(project)}"
    style="left:${x}px;top:${y}px;${project ? '' : 'max-width:' + (x * 2 - 8) + 'px'}" title="点击改名 · ${label}"
    aria-label="修改分区名称 · ${label}（${count} 人）"><span>${label}</span><b>${count}</b>${
      hasJobs ? '<em class="job-count">' + icon('robot') + '<span></span></em>' : ''
    }</button>`;
}
// The transparent 1254px sheets have 313.5px cells. A few crowns, boots and
// leaves cross a nominal boundary. Shift the sample without rescaling the art.
// Coordinates are shared with the independent canvas replay.
const atlasX = {
  garden: { 3: -5, 4: 7, 5: 4, 14: -13, 15: -12 },
  plaza: { 9: -18, 10: -13 },
};
function atlasOffset(sheet, index) {
  return [atlasX[sheet]?.[index] || 0, sheet === 'winter' && index < 8 ? 10 : 0];
}
function tilePosition(index, cols = 4, sheet = '') {
  const [dx, dy] = atlasOffset(sheet, index);
  const x = (index % cols) + dx / 313.5;
  const y = Math.floor(index / cols) + dy / 313.5;
  return `${(x * 100) / (cols - 1)}% ${(y * 100) / (cols - 1)}%`;
}
function tile(index, cols = 4, sheet = '') {
  return 'background-position:' + tilePosition(index, cols, sheet);
}
function art(i, x, y, w, extra = '') {
  return (
    '<div class="place ' +
    extra +
    '" style="' +
    tile(i, 3) +
    ';left:' +
    x +
    'px;top:' +
    y +
    'px;width:' +
    w +
    'px"></div>'
  );
}
function prop(i, x, y, w, extra = '') {
  return (
    '<div class="prop p' +
    i +
    ' ' +
    extra +
    '" style="' +
    tile(i) +
    ';left:' +
    x +
    'px;top:' +
    y +
    'px;width:' +
    w +
    'px"></div>'
  );
}
function sprite(m, portrait = false) {
  const n = (Number(m.name.split('-').pop()) || 1) - 1;
  let i =
    m.kind === '计算'
      ? 12 + (n % 2)
      : m.parent
        ? [3, 8, 14, 7, 4, 2, 6, 5, 9, 15][n % 10]
        : m.kind === 'Claude'
          ? [1, 4, 6, 5, 9][n % 5]
          : m.kind === 'Gemini'
            ? 2
            : [0, 7, 8, 15, 9, 0, 14, 2][n % 8];
  if (m.state === 'idle' && !portrait) i = (n + (m.kind === 'Claude' ? 1 : 0)) % 2 ? 11 : 10;
  return `<span class="sprite" data-frame="${i}" style="background-position:var(--outfit,${tilePosition(i)});--winter-pos:${tilePosition(i, 4, 'winter')}"></span>`;
}
function defs() {
  return `<defs>
 <linearGradient id="grass" x2=".25" y2="1"><stop stop-color="#c9e991"/><stop offset=".55" stop-color="#bee58b"/><stop offset="1" stop-color="#acdb7f"/></linearGradient>
 <pattern id="meadow" width="274" height="193" patternUnits="userSpaceOnUse">
 <g fill="#82bb59" opacity=".46"><path d="M18 28q-6-4-5-8 6 1 6 7 1-10 6-10 1 5-4 11zm98 119q-7-2-8-7 6-1 9 6-2-8 2-11 3 4 1 10 3-7 8-6 0 6-8 8zM238 55q-8-5-6-7 5-1 7 6 1-8 6-7 0 5-5 8z"/>
 <ellipse cx="90" cy="45" rx="5" ry="2"/><ellipse cx="200" cy="157" rx="6" ry="2"/></g>
 <g fill="#fffcd8" opacity=".58"><ellipse cx="230" cy="92" rx="4" ry="2"/><ellipse cx="45" cy="148" rx="5" ry="2"/><circle cx="55" cy="139" r="2"/></g></pattern>
 <pattern id="soil" width="55" height="42" patternUnits="userSpaceOnUse"><rect width="55" height="42" fill="#c98f59"/><rect y="10" width="55" height="27" rx="7" fill="#e6af72"/><path d="M24 28q-12-17-2-19l4 4q3-16 8-4l-2 6q15-8 6 4l-9 8" stroke="#548533" stroke-width="1.6" fill="#8ec541"/><path d="M13 33q2-18 21-10 7 4 2 10" fill="#ff963b" stroke="#af6326" stroke-width="1.5"/><ellipse cx="26" cy="34" rx="19" ry="3" fill="#b77e49"/></pattern>
 <pattern x="0" y="0" id="rail" width="47" height="40" patternUnits="userSpaceOnUse"><g stroke="#93613d" stroke-width="1.6" fill="#eaba78"><rect y="18" width="48" height="9"/><path d="M5 34V9l6-4 6 4v25z"/></g><path d="M7 12h7" stroke="#fff0be" stroke-width="3"/></pattern>
 <g id="bush"><ellipse cy="10" rx="28" ry="9" fill="#689941" opacity=".33"/><path d="M-24 10q-14-18 5-22 6-23 25-7 21-7 19 14 12 14-7 17H-19Z" fill="#6eae47" stroke="#568d3a" stroke-width="2"/><path d="M-24 2q-5-12 9-13 4-19 21-6 17-3 15 12Q9-9 3-1q-11-6-27 3" fill="#95c952"/></g>
 <g id="daisy"><path d="M0 0q0 16-8 14m8-3q3-7 9-5" stroke="#659c39" stroke-width="3" fill="none"/><path d="M-4-4a4 4 0 1 1 8 0q9 1 4 7l-4 1q-3 10-9 1-10-5 1-9" fill="currentColor"/><circle r="3" fill="#ffba26"/></g>
 <g id="flowers"><use href="#daisy" x="-12" y="5" color="white"/><use href="#daisy" color="#ffacae"/><use href="#daisy" x="13" y="7" color="#fffbea"/></g>
 </defs>`;
}
function ground(W, H, rows, restTop, single, margin) {
  let seed = 755;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let s =
    defs() +
    ['grass', 'meadow']
      .map(
        (fill) =>
          `<rect x="${-margin}" y="${-margin}" width="${W + 2 * margin}" height="${H + 2 * margin}" fill="url(#${fill})"/>`,
      )
      .join('');
  function path(d, w) {
    s += `<path d="${d}" stroke="#d9c47b" stroke-width="${w + 4}" fill="none"/><path d="${d}" stroke="#f9dfaa" stroke-width="${w}" fill="none"/>`;
  }
  const bridge = W * 0.72;
  let start = -margin;
  for (const { y, cols } of rows) {
    for (let col = 1; col < cols; col++) {
      const x = (W * col) / cols;
      path(`M${x} ${start} Q${x - 35} ${y - 170} ${x} ${y}`, 50);
    }
    start = y;
  }
  if (single) path(`M22 ${-margin} V${restTop - 19}`, 42);
  path(
    `M${W * 0.52} ${restTop - 19} C${W * 0.56} ${restTop + 36} ${bridge} ${restTop} ${bridge} ${H - 75} V${H + margin}`,
    55,
  );
  for (const { y } of rows) {
    const d = `M${-margin} ${y - 9} H0 Q${W * 0.22} ${y + 22} ${W / 2} ${y - 2} T${W} ${y + 8} H${W + margin}`;
    path(d, 38);
    s += `<path d="${d}" stroke="#f9dfaa" stroke-width="39" fill="none"/>`;
    for (let k = 0; k < 24; k++)
      s += `<ellipse cx="${rand() * W}" cy="${y - 10 + rand() * 20}" rx="5" ry="2" fill="#e6c28c"/>`;
  }
  const water = `M${-margin} ${H - 178} H-105 C35 ${H - 178} 40 ${H - 65} ${W * 0.28} ${H - 65} H${bridge} C${W - 40} ${H - 65} ${W - 20} ${H - 164} ${W + 105} ${H - 164} H${W + margin}`;
  for (let [c, w] of [
    ['#8db764', 81],
    ['#d2b47a', 75],
    ['#399cb0', 66],
    ['#61cfd9', 59],
    ['#81e0e5', 47],
  ])
    s += `<path d="${water}" stroke="${c}" stroke-width="${w}" fill="none"/>`;
  s += `<path d="${water}" fill="none" stroke="white" opacity=".68" stroke-linecap="round" stroke-width="3" stroke-dasharray="19 20 7 19 11 26" class="river"/>`;
  s += `<g transform="translate(${bridge} ${H - 75})rotate(-6)" stroke="#99582e" stroke-width="2">`;
  for (let k = 0; k < 9; k++)
    s += `<rect x="-42" y="${-49 + k * 13}" width="84" height="13" rx="3" fill="${k % 2 ? '#eaa456' : '#f6bf77'}"/>`;
  for (let x of [-40, 40])
    s += `<rect x="${x - 4}" y="-67" width="8" height="121" fill="#c38851"/><rect x="${x - 7}" y="-72" width="14" height="26" rx="4" fill="#f7c478"/><rect x="${x - 7}" y="40" width="14" height="26" rx="4" fill="#da9357"/>`;
  s += '</g>';
  for (let k = 0; k < Math.floor((W * H) / 21000); k++)
    s += `<use href="#flowers" transform="translate(${rand() * W} ${rand() * (H - 172)}) scale(${0.44 + rand() * 0.44})"/>`;
  for (let k = 0; k < H / 32; k++)
    s += `<use href="#bush" transform="translate(${k % 2 ? W - rand() * 18 : rand() * 18} ${k * 32}) scale(${0.7 + rand() * 0.8})"/>`;
  for (let k = 0; k < W / 50; k++)
    s += `<use href="#bush" transform="translate(${k * 50} ${rand() * 20 - 9}) scale(1.4)"/>`;
  $('ground').innerHTML = s;
}
// Keep the same plots when a turn ends and its owner takes a break.
let plotOrder = [];
function orderPlots(active) {
  const order = Object.keys(places);
  const rank = (x) => (order.includes(x) ? order.indexOf(x) : 99);
  let waiting = active.slice().sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const count = Math.max(4, waiting.length);
  const retained = plotOrder.slice(0, count);
  const added = waiting.filter((x) => !retained.includes(x));
  for (let i = 0; i < count; i++) {
    if (retained[i] && waiting.includes(retained[i])) continue;
    retained[i] = added.shift() || retained[i] || order.find((x) => !retained.includes(x));
  }
  plotOrder = retained;
  return retained;
}
function mill(x, y, size) {
  return `<svg class="windmill house" viewBox="0 0 150 150" style="left:${x}px;top:${y}px;width:${size}px">
 <g stroke="#744628" stroke-width="2.2" stroke-linejoin="round">
 <path fill="#f7e5be" d="M49 59h52l10 75q-35 11-72 0z"/>
 <path fill="#d9bc94" d="M43 122q31 10 66 1l2 11q-35 11-72 0z"/>
 <path fill="#e18243" d="M36 64L75 14l39 50q-39 13-78 0z"/>
 <path fill="#e89b50" d="M60 137v-19a15 15 0 0 1 30 0v19z"/>
 <path d="M75 104v33m-8-28v26m16-26v26" stroke="#ae6635" stroke-width="2"/>
 <path d="M68 95V85a7 7 0 0 1 14 0v10z" fill="#ffd05d"/>
 <g class="blades">${[45, 135, 225, 315].map((a) => `<g transform="rotate(${a} 75 60)"><path d="M75 60V-7" stroke-width="6"/><path d="M72 45L61 -5h26L79 45Z" fill="#fff4de"/><path d="M64 7h19m-17 12h16M69 31h10M75-4v45" stroke="#d5ac77" stroke-width="1.7"/></g>`).join('')}</g>
 <circle cx="75" cy="60" r="10" fill="#eeac56"/><circle cx="75" cy="60" r="5" fill="#b26935"/>
 </g></svg>`;
}
// Up to four individual robots. A busy plot gets a stable, clickable
// marker so a new PID or a different job count does not move any of the agents.
const jobMarkerId = (project) => 'jobs:' + project;
const naturalOrder = new Intl.Collator('zh-CN', { numeric: true });
const memberOrder = (a, b) =>
  Number(!!a.parent) - Number(!!b.parent) || naturalOrder.compare(a.name, b.name);
function mapMembers(members) {
  const people = [],
    byProject = new Map();
  for (const m of members) {
    if (m.state !== 'job') {
      people.push(m);
      continue;
    }
    if (!byProject.has(m.project)) byProject.set(m.project, []);
    byProject.get(m.project).push(m);
  }
  const actors = people.sort(memberOrder);
  for (const project of [...byProject.keys()].sort()) {
    const jobs = byProject.get(project);
    if (jobs.length <= 4) {
      actors.push(...jobs.sort(memberOrder));
    } else {
      actors.push({
        id: jobMarkerId(project),
        project,
        state: 'job',
        kind: '计算',
        name: '计算-01',
        jobs,
      });
    }
  }
  return { actors, byProject };
}
function planMap(members, viewWidth, viewHeight, single) {
  const groups = new Map(),
    rest = [];
  for (const m of members) {
    if (m.state === 'idle') {
      rest.push(m);
      continue;
    }
    if (!groups.has(m.project)) groups.set(m.project, []);
    groups.get(m.project).push(m);
  }
  const keys = orderPlots([...groups.keys()]);
  const aspect = viewWidth / viewHeight;
  let columns = single ? 1 : 2;
  if (keys.length >= 5 && viewWidth >= 1040 && aspect >= 1.25) columns = 3;
  if (keys.length >= 7 && viewWidth >= 1600 && aspect >= 1.8) columns = 4;
  const size = (project) => groups.get(project)?.length || 0;
  function arrange(plots, cols) {
    const rows = [];
    for (let i = 0; i < plots.length; i += cols) {
      const pair = plots.slice(i, i + cols);
      rows.push({ pair, count: Math.max(...pair.map(size)) });
    }
    return rows;
  }
  const regular = arrange(keys, columns);
  // If one project is packed with real agents, try giving it a full row
  // instead of stretching the empty plot next to it to the same height.
  const busiest = keys.reduce((a, b) => (size(b) > size(a) ? b : a));
  const otherCols = Math.max(3, columns);
  const wide =
    !single && size(busiest) > 12
      ? [
          ...arrange([busiest], 1),
          ...arrange(
            keys.filter((k) => k !== busiest),
            otherCols,
          ),
        ]
      : null;
  // A wider plot can fit more agents per line. Reserve space for the paths,
  // building and nameplates, then find the narrowest world that fits the view.
  // The width limit keeps shallow windows pannable rather than shrinking forever.
  const capacity = (row, width) =>
    Math.max(4, Math.floor((width / row.pair.length - 72 - 127) / 106));
  const rowHeight = (row, width) =>
    Math.max(2, Math.ceil(row.count / capacity(row, width))) * 111 + 82;
  const beds = (width) =>
    single ? 4 : Math.max(columns === 2 ? 9 : columns * 4, Math.floor((width - 365) / 104));
  const restHeight = (width) => Math.max(1, Math.ceil(rest.length / beds(width))) * 104 + 128;
  const plotHeight = (rows, width) => rows.reduce((sum, row) => sum + rowHeight(row, width), 0);
  const rowsAt = (width) =>
    wide && width >= 624 * otherCols && plotHeight(wide, width) < plotHeight(regular, width)
      ? wide
      : regular;
  const heightAt = (width) => 16 + restHeight(width) + plotHeight(rowsAt(width), width);
  let low = columns * 624;
  let W = single ? low : Math.max(low, Math.min(heightAt(low) * aspect, viewWidth / 0.45));
  while (W - low > 1) {
    const mid = (low + W) / 2;
    if (heightAt(mid) * aspect > mid) low = mid;
    else W = mid;
  }
  const rows = rowsAt(W);
  const minHeight = heightAt(W);
  const H = Math.max(minHeight, W / aspect);
  const restH = restHeight(W);
  const restCols = Math.ceil(rest.length / Math.max(1, Math.ceil(rest.length / beds(W))));
  const extra = H - minHeight;
  const venues = [];
  const positions = new Map(),
    roads = [];
  let zones = '',
    y = 16;
  for (const row of rows) {
    const band = rowHeight(row, W) + extra / rows.length;
    const colsInRow = row.pair.length;
    row.pair.forEach((proj, col) => {
      let items = groups.get(proj) || [],
        w = W / colsInRow - 72,
        x = (col * W) / colsInRow + 36,
        h = band - 45;
      let b = places[proj]?.[1] ?? [1, 3, 4, 6, 8][hash(proj) % 5];
      let onLeft = single ? rows.indexOf(row) % 2 === 0 : col === 0;
      let bw = items.length > 6 ? 130 : 156,
        bx = onLeft ? x : x + w - bw,
        by = y + 46 + (h - 55 - bw) * 0.4;
      let tx = onLeft ? x + bw - 3 : x,
        tw = w - bw + 3;
      venues.push({
        empty: !items.length,
        project: proj,
        bx,
        by,
        bw,
        b,
        edge: y + h,
        onLeft,
        field: { x: tx, w: tw, top: y + 55, h: h - 58 },
      });
      let area = '';
      if (b === 0) {
        area += `<g transform="translate(${tx + 1} ${y + 61})"><rect width="${tw - 1}" height="${h - 68}" rx="30" fill="url(#soil)" stroke="#b68148" stroke-width="3"/></g>`;
      } else {
        area += `<rect x="${tx + 5}" y="${y + 55}" width="${tw - 10}" height="${h - 58}" rx="74" fill="#e9faad" opacity=".31"/>`;
      }
      area += '<g transform="translate(' + (bx + 8) + ' ' + (y + h - 31) + ')">';
      const len = bw - 15;
      area +=
        '<rect y="10" width="' +
        len +
        '" height="10" stroke="#99693e" stroke-width="2" fill="#edbd7c"/>';
      for (let j = 0; j < 4; j++)
        area +=
          '<path d="M' +
          Math.round((j * (len - 12)) / 3) +
          ' 27v-24l6-4 6 4v24z" fill="#f6cb8e" stroke="#a16d3e" stroke-width="2"/>';
      area += '</g>';
      zones += `<svg class="patch" width="${W}" height="${y + h + 20}">${area}</svg>`;
      zones += b === 0 ? mill(bx, by, bw) : art(b, bx, by, bw, 'house h' + b);
      zones += art(b === 5 ? 7 : 5, onLeft ? x - 70 : x + w - 10, y - 24, 103, 'tree');
      const agents = items.filter((m) => m.state !== 'job').length;
      zones += sign(proj, agents, x + w / 2, y + 12, agents !== items.length);
      const n = items.length,
        cols = n <= 3 ? Math.max(n, 1) : Math.min(capacity(row, W), Math.ceil(n / 2));
      zones += prop(8, bx - 14, y + h - 69, 72) + prop(3, bx + bw - 41, y + h - 54, 54);
      zones += prop(7, !onLeft ? x - 15 : x + w - 25, y + 1, 53);
      if (n <= 3 && b !== 0) {
        const size = n === 3 ? 68 : 97;
        const left = tx + 5,
          right = tx + tw - size - 2;
        const assets = [
          [0, 1, 3],
          [13, 12, 3],
          [10, 11, 8],
          [4, 5, 6],
          [4, 5, 6],
          [15, 0, 3],
          [0, 1, 15],
          [14, 8, 9],
          [12, 13, 3],
        ][b];
        zones +=
          prop(assets[0], left, y + h - size + 4, size) +
          prop(assets[1], right + 6, y + h - size + 12, size - 10);
        zones +=
          prop(assets[2], right + 15, y + 38, Math.min(75, size - 12)) +
          prop(b === 2 ? 9 : 8, left, y + 39, Math.min(78, size));
        if (n === 0)
          zones += prop(
            b === 2 ? 10 : 0,
            tx + tw / 2 - 66,
            y + h / 2 - 42,
            132,
            'vacancy plot-' + (venues.length - 1),
          );
      }
      if (n === 0 && b === 0) zones += prop(1, tx + tw - 92, y + h - 93, 95);

      if (n > 3) zones += prop([1, 13, 11, 5, 5, 3, 0, 14, 12][b], bx + bw - 46, by + bw - 52, 63);
      const lines = Math.ceil(n / cols);
      items.forEach((m, i) => {
        const line = Math.floor(i / cols),
          size = Math.min(cols, n - line * cols);
        let cx = tx + (((i % cols) + 0.5) * tw) / size,
          cy = y + 52 + ((line + 0.5) * (h - 49)) / lines;
        if (lines === 1) cy += i % 2 ? 8 : -6;
        if (n === 2 && b !== 0) cx += i === 0 ? 23 : -23;
        if (n === 3 && b !== 0) cx += (1 - i) * Math.min(36, tw / 3 - 114);
        positions.set(m.id, [cx, cy, cols >= 4 ? 85 : lines === 1 ? 106 : 95]);
      });
    });
    y += band;
    roads.push({ y: y - 19, cols: colsInRow });
  }
  const top = y;
  zones += prop(11, 22, y + restH - 107, 85) + prop(8, W - 120, y + restH - 88, 93);
  if (rest.length <= 2 && !single)
    zones += prop(14, 230, y + 16, 110) + prop(15, W - 342, y + 14, 101);
  zones +=
    art(7, single ? -17 : 43, y - 20, single ? 128 : 171, 'tree') +
    (single ? '' : art(5, W - 174, y - 1, 143, 'tree')) +
    sign('', rest.length, single ? 64 : 118, y - 4);
  const walks = new Map();
  rest.forEach((m, i) => {
    let row = Math.floor(i / restCols),
      size = Math.min(restCols, rest.length - row * restCols),
      gap = Math.min(143, (W - (single ? 144 : 365)) / size);
    positions.set(m.id, [
      W / 2 + (single ? 46 : 0) + ((i % restCols) - (size - 1) / 2) * gap,
      y + 52 + row * 104,
      83,
    ]);
    // Constrain the entire clickable actor, including the name plate, to its own lane.
    const [cx, cy] = positions.get(m.id);
    const end = W - (single ? 5 : 156);
    const start = single ? 120 : 198;
    const dx = size === 1 ? 124 : Math.max(0, (gap - 99) / 2);
    const extra = Math.max(0, (end - start - gap * size) / 2);
    walks.set(m.id, {
      left: Math.min(125, Math.max(0, cx - start - 49), dx + (i % restCols === 0 ? extra : 0)),
      right: Math.min(
        125,
        Math.max(0, end - cx - 49),
        dx + (i % restCols === size - 1 ? extra : 0),
      ),
      down: Math.max(0, Math.min(24, H - 152 - cy, i + restCols < rest.length ? 3 : 24)),
    });
  });
  return { zones, positions, roads, walks, venues, top, width: W, height: H };
}
