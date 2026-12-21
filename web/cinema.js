globalThis.cinema = (() => {
  'use strict';
  const film = globalThis.FarmFilm,
    dialog = $('cinema');
  let scene = null,
    paint = null,
    exportPaint = null,
    current = 0,
    playing = false,
    raf,
    then,
    offset = 0,
    previous;
  let ticket = 0,
    controller,
    worker,
    url,
    busy = false;
  const enabled = () =>
    !!(
      film &&
      profile.reels &&
      !town.demo() &&
      new URLSearchParams(location.search).get('town') !== 'demo'
    );
  const shortcut = () =>
    enabled()
      ? `<button data-cinema="open"><i aria-hidden="true" class="film-icon" style="${tile(15)}"></i>放映机</button>`
      : '';
  const settings = () =>
    enabled() ? `<div class="film-settings">${shortcut()}<span>回放与记录设置</span></div>` : '';
  function render(i) {
    if (!paint || !scene) return;
    current = clamp(i, 0, 287);
    const f = scene.frames[current];
    paint(scene.day, current, f);
    $('filmSeek').value = current;
    const stamp = film.time(current) + (f ? '' : ' · 未观测');
    $('filmTime').textContent = stamp;
    $('filmSeek').setAttribute('aria-valuetext', stamp);
    $('filmBack').disabled = !scene.frames.slice(0, current).some(Boolean);
    $('filmNext').disabled = !scene.frames.slice(current + 1).some(Boolean);
  }
  function pause() {
    playing = false;
    cancelAnimationFrame(raf);
    $('filmPlay').textContent = current === 287 ? '重播' : '播放';
  }
  function advance(t) {
    if (!playing) return;
    if (document.hidden || !dialog.open) return pause();
    offset += Math.max(0, t - then) * Number($('filmSpeed').value);
    then = t;
    const target = Math.floor((offset * 288) / 30000);
    if (target !== current) render(target);
    if (target >= 288) return pause();
    raf = requestAnimationFrame(advance);
  }
  function play() {
    if (playing || document.hidden) return pause();
    if (current >= 287) render(0);
    offset = (current * 30000) / 288;
    playing = true;
    then = performance.now();
    $('filmPlay').textContent = '暂停';
    raf = requestAnimationFrame(advance);
  }
  function seek(slot) {
    pause();
    render(slot);
    if (current === 287) $('filmPlay').textContent = '重播';
    else $('filmPlay').textContent = '播放';
  }
  function jump(d) {
    for (let i = current + d; i >= 0 && i < 288; i += d) if (scene.frames[i]) return seek(i);
  }
  function notice(s = '') {
    $('filmNotice').textContent = s;
  }
  function tick() {
    if (dialog.open && (!enabled() || changingOwner || !online)) close();
  }
  function tools(locked) {
    $('filmRecord').disabled = locked || !scene;
    $('filmDate').disabled = locked || !scene;
    $('filmRefresh').disabled = locked;
  }
  function endExport() {
    if (worker) worker.terminate();
    worker = null;
    if (url) URL.revokeObjectURL(url);
    url = null;
    $('filmPreview').removeAttribute('src');
    $('filmPreview').hidden = true;
    $('filmSave').removeAttribute('href');
    $('filmSave').removeAttribute('download');
    $('filmEncoding').hidden = $('filmResult').hidden = true;
    $('filmTools').hidden = !scene;
    tools(busy);
  }
  function close() {
    ++ticket;
    controller?.abort();
    controller = null;
    busy = false;
    pause();
    scene = paint = exportPaint = null;
    endExport();
    $('filmScreen').width = 800;
    $('filmBins').width = 864;
    $('filmRecord').checked = false;
    $('filmDate').replaceChildren();
    $('filmRange').textContent = $('filmTime').textContent = '';
    notice();
    if (dialog.open) dialog.close();
    document.body.classList.remove('screening');
    $('filmPlay').textContent = '播放';
    if (!changingOwner && previous?.isConnected) previous.focus({ preventScroll: true });
    previous = null;
  }
  async function read(day, record, signal) {
    const cfg = {
      redirect: 'error',
      cache: 'no-store',
      signal,
      headers: { 'X-Farm-Key': profile.reels },
    };
    if (record !== undefined) {
      cfg.method = 'POST';
      cfg.headers['Content-Type'] = 'application/json';
      cfg.body = JSON.stringify({ op: 'record', on: record, revision: scene.revision });
    }
    const r = await fetch('/api/reels' + (day ? '/' + day : ''), cfg);
    if (r.status === 403) throw Error('identity');
    if (r.status === 429) throw Error('slow');
    if (!r.ok) throw Error('unavailable');
    return film.day(await r.json());
  }
  function timeline() {
    const ctx = $('filmBins').getContext('2d');
    ctx.clearRect(0, 0, 864, 18);
    scene.frames.forEach((frame, i) => {
      ctx.fillStyle = frame ? (frame.counts[1] ? '#e79738' : '#64b979') : '#b7c3bd';
      ctx.fillRect(i * 3, 0, 3, 18);
    });
    for (const i of [72, 144, 216]) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(3 * i, 0, 1.5, 18);
    }
    const n = scene.frames.filter(Boolean).length;
    $('filmRange').textContent = `有记录 ${n} / 288 格`;
    $('filmRecord').checked = scene.on;
    $('filmRefresh').textContent = scene.day === scene.days[0] ? '刷新' : '回今天';
    $('filmDate').replaceChildren(
      ...scene.days.map((d, i) => new Option((!i ? '今天 · ' : '') + d, d, false, d === scene.day)),
    );
    $('filmExport').disabled = $('filmPlay').disabled = $('filmSeek').disabled = !n;
    $('filmTools').hidden = false;
    $('filmEmpty').hidden = true;
    notice(
      !n
        ? '整天未观测，没有可导出的画面。'
        : scene.problem
          ? '部分记录未写入。可用画面已保留。'
          : !scene.on
            ? '已暂停记录，旧画面仍可回放。'
            : '',
    );
  }
  async function refresh(day = '', record = undefined) {
    if (busy || !dialog.open) return;
    const id = ++ticket;
    busy = true;
    pause();
    endExport();
    tools(true);
    notice();
    const currentDay = scene?.day,
      prior = current,
      hadFrames = scene?.frames.some(Boolean);
    $('filmEmpty').hidden = false;
    $('filmEmpty').textContent = '正在装入胶片…';
    $('filmTools').hidden = true;
    controller = new AbortController();
    const local = controller,
      timeout = setTimeout(() => local.abort(), 8000);
    try {
      const [result, images] = await Promise.all([
        read(day, record, local.signal),
        paint ? null : film.load(),
      ]);
      if (id !== ticket || !dialog.open) return;
      if (images) {
        paint = film.painter($('filmScreen').getContext('2d'), images);
        const canvas = document.createElement('canvas');
        canvas.width = 800;
        canvas.height = 450;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const draw = film.painter(ctx, images);
        exportPaint = (day, i, f) => {
          draw(day, i, f);
          return ctx.getImageData(0, 0, 800, 450).data.buffer;
        };
      }
      scene = result;
      if (
        record !== undefined &&
        currentDay &&
        currentDay !== result.day &&
        result.days.includes(currentDay)
      ) {
        const priorDay = await read(currentDay, undefined, local.signal);
        if (id !== ticket || !dialog.open) return;
        scene = priorDay;
      }
      timeline();
      const first = scene.frames.findIndex(Boolean);
      seek(hadFrames && currentDay === scene.day ? prior : Math.max(0, first));
      if (record !== undefined)
        notice(scene.on ? '记录已开启，将从下一次观测开始。' : '记录已关闭，旧画面按期清理。');
    } catch (e) {
      if (id !== ticket) return;
      if (e.message === 'identity') {
        close();
        toast('服务身份有变化，请刷新后再试');
        return;
      }
      scene = null;
      $('filmRange').textContent = '';
      $('filmEmpty').hidden = false;
      $('filmEmpty').textContent =
        e.message === 'slow' ? '操作较快，请稍后刷新' : '暂时无法读取胶片，点击刷新重试';
      if (record !== undefined) notice('记录设置尚未确认，请刷新查看。');
    } finally {
      clearTimeout(timeout);
      if (id === ticket) {
        busy = false;
        tools(false);
      }
    }
  }
  function chooseSamples(data) {
    const active = data.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
    const slots = new Set([0, 71, 72, 144, 227, 228, 287]);
    for (let i = 0; i < 16; i++) slots.add(active[Math.floor((i * (active.length - 1)) / 15)]);
    return [...slots];
  }
  function encode() {
    if (!scene || worker || busy || !scene.frames.some(Boolean)) return;
    pause();
    endExport();
    tools(true);
    notice();
    const frames = scene.frames.map(film.clean),
      day = scene.day;
    if (!film.date(day)) return failure();
    function failure() {
      endExport();
      notice('无法编码，请重试或换用支持 Web Worker 的桌面浏览器。');
    }
    $('filmEncoding').hidden = false;
    $('filmTools').hidden = true;
    const progress = $('filmEncoding').querySelector('progress');
    progress.value = 0;
    $('filmProgress').textContent = '准备颜色…';
    $('filmCancel').focus({ preventScroll: true });
    try {
      const task = (worker = new Worker('gif.js'));
      task.onerror = (e) => {
        e.preventDefault();
        if (worker === task) failure();
      };
      task.onmessage = ({ data }) => {
        if (!dialog.open || task !== worker) return;
        try {
          if (data.type === 'pixels') {
            const i = data.slot;
            const buffer = exportPaint(day, i, frames[i]);
            progress.value = data.completed;
            if (data.completed)
              $('filmProgress').textContent =
                `本地编码 ${Math.floor((100 * data.completed) / 288)}%`;
            task.postMessage({ buffer }, [buffer]);
          } else if (
            data.type === 'done' &&
            data.gif instanceof Blob &&
            data.gif.type === 'image/gif'
          ) {
            task.terminate();
            worker = null;
            url = URL.createObjectURL(data.gif);
            $('filmPreview').src = url;
            $('filmPreview').hidden = false;
            $('filmEncoding').hidden = true;
            $('filmResult').hidden = false;
            $('filmResult').querySelector('span').textContent =
              `800 × 450 · 30 秒 · ${(data.gif.size / 1048576).toFixed(2)} MiB`;
            $('filmSave').href = url;
            $('filmSave').download = `farm-${day}.gif`;
            $('filmSave').focus({ preventScroll: true });
          } else failure();
        } catch {
          failure();
        }
      };
      task.postMessage({ samples: chooseSamples(frames) });
    } catch {
      failure();
    }
  }
  function open() {
    if (!enabled() || !online || dialog.open) return;
    if ($('modal').open) $('modal').close();
    if (mode) toggleMode(mode);
    previous = document.activeElement?.offsetWidth ? document.activeElement : $('farmToggle');
    addon('garden', 'menu', false);
    document.body.classList.add('screening');
    dialog.showModal();
    refresh();
  }
  function init() {
    if (!film || !profile.reels) return;
    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-cinema=open]')) open();
    });
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (worker) cancel();
      else if (url) endExport();
      else close();
    });
    $('filmClose').onclick = close;
    $('filmDate').onchange = (e) => refresh(e.target.value);
    $('filmRecord').onchange = (e) => refresh('', e.target.checked);
    $('filmRefresh').onclick = () => refresh();
    $('filmSeek').oninput = (e) => seek(Number(e.target.value));
    $('filmPlay').onclick = play;
    $('filmNext').onclick = () => jump(1);
    $('filmBack').onclick = () => jump(-1);
    $('filmExport').onclick = encode;
    const cancel = () => {
      endExport();
      notice('已取消，未生成文件。');
      $('filmExport').focus();
    };
    $('filmCancel').onclick = cancel;
    $('filmReturn').onclick = () => {
      endExport();
      $('filmExport').focus();
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && dialog.open) pause();
    });
  }
  return { init, open, close, tick, enabled, settings, shortcut };
})();
