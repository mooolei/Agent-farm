// The only source of exported pixels. No DOM screenshots, profile data or local preferences.
globalThis.FarmFilm = (() => {
  const width = 800,
    height = 450,
    slots = 288;
  const assets = ['places', 'props', 'workers', 'breeze', 'garden', 'winter', 'plaza'];
  const color = ['#29733f', '#c35c20', '#59717e', '#147581'];
  const skyLabels = ['天气未知', '晴天', '起风', '积云', '阵雨', '矿灯亮', '仓库满'];
  const digits = (x) => String(x).padStart(2, '0');
  const time = (i) => digits(Math.floor(i / 12)) + ':' + digits((i % 12) * 5);
  const date = (s) =>
    typeof s === 'string' &&
    /^20[0-9]{2}-(0[1-9]|1[012])-(0[1-9]|[12][0-9]|3[01])$/.test(s) &&
    !isNaN(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s;
  const integer = (x, b) => Number.isInteger(x) && x >= 0 && x <= b;
  const tuple = (obj, ...bounds) =>
    Array.isArray(obj) &&
    obj.length === bounds.length &&
    obj.every((x, i) => integer(x, bounds[i]));
  // Only numbers in fixed positions can pass, and every array is copied away from the API object.
  function clean(source) {
    if (!source || typeof source !== 'object') return null;
    const { sky, counts, jobs, actors, home, beds } = source;
    if (
      !integer(sky, 6) ||
      !tuple(counts, 99999, 99999, 99999, 99999) ||
      !tuple(jobs, 99999, 99999, 99999, 99999) ||
      !tuple(home, 2, 3, 4, 4, 4, 4) ||
      !tuple(beds, 12, 12, 12) ||
      !Array.isArray(actors) ||
      actors.length > 48 ||
      !actors.every((a) => tuple(a, 4095, 15, 2, 3, 4) && a[0])
    )
      return null;
    return {
      sky,
      counts: [...counts],
      jobs: [...jobs],
      home: [...home],
      beds: [...beds],
      actors: actors.map((a) => [...a]),
    };
  }
  function day(data) {
    if (
      !date(data.day) ||
      !Array.isArray(data.days) ||
      data.days.length !== 7 ||
      !data.days.every(date) ||
      !data.days.includes(data.day) ||
      data.slots !== slots ||
      !Number.isSafeInteger(data.revision) ||
      typeof data.on !== 'boolean'
    )
      throw Error('format');
    return {
      day: data.day,
      days: [...data.days],
      on: data.on,
      revision: data.revision,
      problem: data.problem === true,
      frames: Array.from({ length: slots }, (_, i) => clean(data.frames?.[i])),
    };
  }
  async function load() {
    const sheet = {};
    await Promise.all(
      assets.map(async (name) => {
        const img = new Image();
        img.src = name + '.png';
        await img.decode();
        sheet[name] = img;
      }),
    );
    return sheet;
  }
  // Fixed scene units keep a clear border around every crop and anonymous label.
  function painter(ctx, sheets) {
    const tiles = new Map();
    const piece = (name, i, x, y, w, alpha = 1) => {
      const source = sheets[name],
        cols = name === 'places' ? 3 : 4,
        side = source.naturalWidth / cols;
      const ref = name + i + '-' + w;
      let tile = tiles.get(ref);
      if (!tile) {
        tile = document.createElement('canvas');
        tile.width = tile.height = w;
        const g = tile.getContext('2d');
        g.imageSmoothingQuality = 'high';
        // Match the live farm's atlas samples. The older worker art needs a larger gutter.
        const [dx, dy] = atlasOffset(name, i);
        const inset = name === 'workers' ? 0.035 : 0.008;
        const unit = side * (1 - 2 * inset),
          size = w * (1 - 2 * inset);
        g.drawImage(
          source,
          ((i % cols) + inset) * side + dx,
          (Math.floor(i / cols) + inset) * side + dy,
          unit,
          unit,
          w * inset,
          w * inset,
          size,
          size,
        );
        tiles.set(ref, tile);
      }
      ctx.globalAlpha = alpha;
      ctx.drawImage(tile, Math.round(x - w / 2), Math.round(y - w / 2));
      ctx.globalAlpha = 1;
    };
    function box(x, y, w, h, r, c) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.fill();
    }
    function dot(x, y, rx, ry, c) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    function label(t, x, y, size, c = '#fff', align = 'center') {
      ctx.font = 'bold ' + size + 'px "Noto Sans CJK SC","Microsoft YaHei",sans-serif';
      ctx.fillStyle = c;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      ctx.fillText(t, x, y);
    }
    function track(d, width, c) {
      ctx.strokeStyle = c;
      ctx.lineWidth = width;
      ctx.stroke(new Path2D(d));
    }
    function background(f, i, night) {
      const dusk = (i >= 204 && i < 228) || (i >= 72 && i < 84);
      box(0, 0, 800, 450, 0, night ? '#466b57' : dusk ? '#d7dc84' : '#bde589');
      for (let j = 1; j <= 100; j++) {
        let x = (j * 347) % 823,
          y = (j * 51 + j * j * 7) % 450;
        dot(x, y, 3, 1, night ? '#558372' : '#a2cf70');
      }
      const roads = 'M400 0 V462 M-30 208 Q180 222 400 209 T840 210';
      track(roads, 32, night ? '#6e7958' : '#d9bc75');
      track(roads, 29, night ? '#9e946a' : '#ffe2a7');
      const stream = 'M-30 416 Q130 408 385 409 T840 412';
      track(stream, 56, night ? '#556b50' : '#c3ad63');
      track(stream, 50, '#368f9c');
      track(stream, 44, night ? '#388593' : '#64d4dd');
      track(stream, 33, night ? '#4597a3' : '#88e3e5');
      ctx.setLineDash([11, 16, 21, 13]);
      track(stream, 2, '#ddfeff');
      ctx.setLineDash([]);
      for (let k = 0; k < 4; k++) {
        const x = k % 2 ? 416 : 4,
          y = k < 2 ? 49 : 229;
        box(x + 9, y + 8, 358, 134, 23, night ? '#527c64' : '#cdeb95');
        for (let j = 0; j < 6; j++)
          dot(x + 38 + j * 49, y + 133 - (j % 2) * 4, 4, 2, night ? '#4e7456' : '#b2db79');
      }
      for (const [index, x, y, w] of [
        [7, 6, 201, 75],
        [5, 788, 205, 70],
        [5, 27, 351, 69],
        [7, 766, 353, 76],
        [5, 237, 365, 43],
        [5, 465, 359, 48],
      ])
        piece('places', index, x, y, w);
      for (const [index, x, y, w] of [
        [3, 278, 192, 38],
        [8, 473, 197, 44],
        [2, 124, 188, 76],
        [2, 626, 187, 79],
        [8, 76, 369, 43],
        [3, 643, 365, 45],
        [7, 364, 194, 48],
        [7, 435, 224, 43],
        [8, 550, 369, 44],
        [3, 171, 369, 46],
        [14, 692, 368, 49],
      ])
        piece('props', index, x, y, w);
      piece('plaza', 4, 399, 404, 98);
      for (const [k, x, y, w] of [
        [0, 63, 124, 110],
        [1, 741, 122, 110],
        [4, 63, 301, 104],
        [2, 741, 300, 110],
      ]) {
        if (k === 4 && f?.home[0]) piece('garden', f.home[0] + 3, x, y, w);
        else piece('places', k, x, y, w);
        if (night) {
          const glow = ctx.createRadialGradient(x, y + 19, 1, x, y + 19, 36);
          glow.addColorStop(0, '#fff2a0aa');
          glow.addColorStop(1, '#ffa43800');
          dot(x, y + 19, 36, 36, glow);
        }
      }
      if (!f) return;
      f.beds.forEach((n, j) => {
        if (!n) return;
        const [type, index] =
          n === 4 ? ['props', 0] : n === 12 ? ['props', 15] : ['garden', (n - 1) % 4];
        piece(type, index, 287 + j * 36, 369, 40);
      });
      if (f.home[1]) piece('garden', 7 + f.home[1], 111, 364, 51);
      for (let k = 0; k < 4; k++) {
        const id = f.home[k + 2];
        if (!id) continue;
        const [x, y] = [
          [441, 429],
          [696, 185],
          [68, 187],
          [506, 360],
        ][k];
        piece(id === 1 || id === 4 ? 'garden' : 'props', [0, 7, 3, 14, 6][id], x, y, 40);
      }
      if (f.sky === 4) {
        for (let j = 0; j < 63; j++) {
          const x = (j * 457 + i * 7) % 837,
            y = (j * 97 + i * 31) % 447;
          track(`M${x} ${y}l-4 8`, 1.5, '#dbf9ffb3');
        }
      }
      if (f.sky === 2) piece('breeze', 6, 127 + (i % 6) * 65, 219, 41);
      if (f.sky === 5) piece('breeze', 9, 596, 372, 51);
      if (f.sky === 6) piece('breeze', 7, 557, 368, 50);
      if (f.sky === 1 && !night) piece('breeze', 4, 300 + (i % 10) * 9, 211, 34);
    }
    function plot(f, k, i) {
      const x = k % 2 ? 430 : 118,
        y = k < 2 ? 54 : 232;
      const folks = f.actors
        .filter((a) => a[3] === k)
        .sort((a, b) => (a[2] === 1 ? -1 : 0) - (b[2] === 1 ? -1 : 0) || a[0] - b[0]);
      const entries = folks.slice(0, f.jobs[k] ? 7 : 8);
      const n = entries.length + (f.jobs[k] ? 1 : 0);
      box(x + 88, y, 79, 22, 11, '#335f40');
      label(digits(k + 1) + ' 号地', x + 127, y + 10, 14);
      if (folks.length > entries.length) {
        box(x + 174, y, 44, 22, 11, '#456c48');
        label('+' + (folks.length - entries.length), x + 196, y + 10, 14);
      }
      if (!n) {
        piece('props', k % 2 ? 10 : 0, x + 129, y + 77, 86, 0.94);
        return;
      }
      const dense = n > 4,
        cols = dense ? Math.ceil(n / 2) : n,
        sz = dense ? 45 : Math.min(79, Math.floor(256 / cols));
      for (let j = 0; j < n; j++) {
        const row = Math.floor(j / cols),
          w = Math.min(90, 256 / cols);
        const count = Math.min(cols, n - row * cols);
        const ax = Math.round(x + 128 + ((j % cols) - (count - 1) / 2) * w),
          ay = y + (dense ? 43 + row * 53 : 71);
        const work = j === entries.length,
          [id, body, kind, , suit] = work ? [0, 12 + (i % 2), 3, 0, 0] : entries[j];
        const jump = kind === 0 && (i + id) % 6 < 3 ? 2 : 0;
        dot(ax, ay + sz * 0.36, sz * 0.34, sz * 0.082, '#37613d47');
        piece(suit === 4 ? 'winter' : 'workers', body, ax, ay - jump, sz);
        if (suit && suit < 4)
          piece(
            'garden',
            10 + suit,
            ax + (kind === 2 && suit !== 1 ? (body === 10 ? 0.09 : -0.08) * sz : 0),
            ay - jump + (suit === 1 ? 0.13 : kind === 2 ? -0.31 : -0.3) * sz,
            Math.round(sz * (suit === 1 ? 0.32 : 0.52)),
          );
        if (kind === 1) {
          dot(ax + sz * 0.31, ay - sz * 0.21, 9, 9, '#f4772e');
          label('!', ax + sz * 0.31, ay - sz * 0.21 - 1, 14);
        }
        const text = work ? '×' + f.jobs[k] : 'A' + digits(id);
        const cw = Math.max(35, text.length * 8 + 9),
          cy = Math.round(ay + sz * 0.38);
        box(ax - cw / 2, cy, cw, dense ? 14 : 18, 8, color[kind]);
        label(text, ax, cy + (dense ? 6.3 : 8.5), dense ? 10 : 12);
      }
    }
    return function paint(day, i, input) {
      if (!date(day) || !integer(i, 287)) throw Error('invalid film');
      const f = clean(input),
        night = i < 72 || i >= 228;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      background(f, i, night);
      if (f) for (let k = 0; k < 4; k++) plot(f, k, i);
      else {
        box(0, 0, 800, 450, 0, '#142e42a8');
        box(267, 161, 266, 112, 20, '#183a48dc');
        piece('breeze', 5, 332, 216, 75);
        label('未观测', 443, 205, 26);
        label('这一格没有记录', 443, 240, 16, '#c6e9df');
      }
      box(0, 0, 800, 45, 0, '#1d3d36');
      label(day, 16, 22, 18, '#f4fcdb', 'left');
      label(time(i), 169, 22, 20, '#ffe299');
      if (f) {
        piece('breeze', [5, night ? 13 : 12, 6, 5, 14, 9, 7][f.sky], 236, 22, 40);
        label(skyLabels[f.sky], 264, 22, 15, '#fff8d1', 'left');
        const names = ['工作', '待回复', '休息', '计算'];
        f.counts.forEach((n, k) => {
          const cx = 337 + k * 115;
          dot(cx, 22, 5, 5, ['#a8e875', '#ffc365', '#c4dee6', '#6cdbe6'][k]);
          label(names[k] + ' ' + n, cx + 11, 22, n < 1000 ? 16 : 14, '#fff', 'left');
        });
        if (!f.counts.some(Boolean)) {
          box(313, 192, 174, 33, 16, '#264e3bd9');
          label('院子里静悄悄', 400, 208, 17);
        }
      }
      box(598, 405, 190, 34, 17, '#173d36eb');
      label('匿名回放 · A 为临时编号', 693, 421, 14, '#fffae0');
      ctx.restore();
    };
  }
  return { painter, load, day, width, height, slots, time, date, clean };
})();
