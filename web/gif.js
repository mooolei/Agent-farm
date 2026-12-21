'use strict';
// Local GIF89a encoder. Receives only 800x450 RGBA buffers, never a farm snapshot or title.
// One request at a time bounds memory, and terminating the worker cancels even a busy frame.
const W = 800,
  H = 450,
  N = 288;
const histogram = new Uint32Array(32768);
const lut = new Uint8Array(32768);
const key = (r, g, b) => ((r & 248) << 7) | ((g & 248) << 2) | (b >> 3);
const sample = (a) => {
  for (let i = 0; i < a.length; i += 4) histogram[key(a[i], a[i + 1], a[i + 2])]++;
};
function palette() {
  const colors = [];
  for (let i = 0; i < histogram.length; i++)
    if (histogram[i]) {
      colors.push([
        ((i >> 10) << 3) + 4,
        (((i >> 5) & 31) << 3) + 4,
        ((i & 31) << 3) + 4,
        Math.pow(histogram[i], 0.62),
      ]);
    }
  // Median cuts favor frequently occurring colors without losing outlines, signs and rare outfits.
  function part(list) {
    const lo = [256, 256, 256],
      hi = [-1, -1, -1],
      avg = [0, 0, 0];
    let weight = 0;
    for (const c of list) {
      weight += c[3];
      for (let j = 0; j < 3; j++) {
        lo[j] = Math.min(lo[j], c[j]);
        hi[j] = Math.max(hi[j], c[j]);
        avg[j] += c[j] * c[3];
      }
    }
    const spans = hi.map((v, i) => (v - lo[i]) * [1, 1.12, 0.92][i]),
      range = Math.max(...spans);
    return {
      list,
      axis: spans.indexOf(range),
      score: range * range * Math.sqrt(weight),
      weight,
      color: avg.map((n) => Math.round(n / weight)),
    };
  }
  const boxes = [part(colors)];
  while (boxes.length < 255) {
    let i = 0;
    for (let k = 1; k < boxes.length; k++) if (boxes[k].score > boxes[i].score) i = k;
    const { list, axis, weight } = boxes[i];
    if (list.length < 2) break;
    list.sort((a, b) => a[axis] - b[axis]);
    let j = 0,
      sum = 0;
    while (j < list.length - 1 && 2 * sum < weight) {
      sum += list[j++][3];
    }
    boxes[i] = part(list.slice(0, j));
    boxes.push(part(list.slice(j)));
  }
  const table = new Uint8Array(256 * 3);
  for (let p = 0; p < boxes.length; p++) table.set(boxes[p].color, 3 + p * 3);
  for (let i = 0; i < lut.length; i++) {
    const r = ((i >> 10) << 3) + 4,
      g = (((i >> 5) & 31) << 3) + 4,
      b = ((i & 31) << 3) + 4;
    let best = Infinity,
      choice = 1;
    for (let j = 3; j <= boxes.length * 3; j += 3) {
      const dr = r - table[j],
        dg = g - table[j + 1],
        db = b - table[j + 2],
        cost = dr * dr * 3 + dg * dg * 4 + db * db * 2;
      if (cost < best) {
        best = cost;
        choice = j / 3;
      }
    }
    lut[i] = choice;
  }
  return table;
}
const blocks = [],
  dictionary = new Uint16Array(4096 * 256),
  used = new Uint32Array(4096);
function push(...bytes) {
  blocks.push(Uint8Array.from(bytes));
}
const word = (n) => [n & 255, (n >> 8) & 255];
function start() {
  push(71, 73, 70, 56, 57, 97, ...word(W), ...word(H), 247, 0, 0);
  blocks.push(palette());
  // Infinite loop, one global color table, index 0 reserved for pixels kept from the previous frame.
  push(33, 255, 11, 78, 69, 84, 83, 67, 65, 80, 69, 50, 46, 48, 3, 1, 0, 0, 0);
}
function compress(pixels) {
  // GIF codes are written least-significant bit first. The decoder's dictionary lags one code.
  const dst = new Uint8Array(pixels.length * 2 + 64);
  let bytes = 1,
    marker = 0,
    packed = 0,
    bits = 0,
    width = 9,
    next = 258;
  const write = (b) => {
    dst[bytes++] = b;
    if (bytes - marker === 256) {
      dst[marker] = 255;
      marker = bytes++;
    }
  };
  const emit = (code) => {
    packed |= code << bits;
    bits += width;
    while (bits >= 8) {
      write(packed & 255);
      packed >>>= 8;
      bits -= 8;
    }
    if (next === 1 << width && width < 12) width++;
  };
  const clear = () => {
    for (let j = 258; j < next; j++) dictionary[used[j]] = 0;
    width = 9;
    next = 258;
  };
  emit(256);
  let head = pixels[0];
  for (let pos = 1; pos < pixels.length; pos++) {
    const byte = pixels[pos],
      idx = (head << 8) | byte,
      code = dictionary[idx];
    if (code) {
      head = code;
      continue;
    }
    emit(head);
    if (next < 4096) {
      used[next] = idx;
      dictionary[idx] = next++;
    } else {
      emit(256);
      clear();
    }
    head = byte;
  }
  emit(head);
  emit(257);
  if (bits) write(packed);
  if (bytes > marker + 1) {
    dst[marker] = bytes - marker - 1;
    dst[bytes++] = 0;
  } else dst[marker] = 0;
  clear();
  blocks.push(dst.slice(0, bytes));
}
const prev = new Uint8Array(W * H),
  delta = new Uint8Array(W * H),
  crop = new Uint8Array(W * H);
function frame(pixels, i) {
  let x0 = W,
    y0 = H,
    x1 = -1,
    y1 = -1;
  for (let n = 0, j = 0; n < prev.length; n++, j += 4) {
    const color = lut[key(pixels[j], pixels[j + 1], pixels[j + 2])];
    if (color === prev[n]) {
      delta[n] = 0;
      continue;
    }
    delta[n] = prev[n] = color;
    const x = n % W,
      y = (n / W) | 0;
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  if (x1 < 0) x0 = x1 = y0 = y1 = 0;
  const w = x1 - x0 + 1,
    h = y1 - y0 + 1;
  let off = 0;
  for (let y = y0; y <= y1; y++) {
    const j = y * W + x0;
    crop.set(delta.subarray(j, j + w), off);
    off += w;
  }
  const duration = Math.round(((i + 1) * 3000) / N) - Math.round((i * 3000) / N);
  push(33, 249, 4, 5, ...word(duration), 0, 0);
  push(44, ...word(x0), ...word(y0), ...word(w), ...word(h), 0, 8);
  compress(crop.subarray(0, w * h));
}
let samples = null,
  index = 0,
  current = 0;
function advance() {
  if (current >= N) {
    push(59);
    const gif = new Blob(blocks, { type: 'image/gif' });
    blocks.length = 0;
    postMessage({ type: 'done', gif });
    return;
  }
  postMessage({
    type: 'pixels',
    slot: index < samples.length ? samples[index] : current,
    completed: current,
  });
}
self.onmessage = ({ data }) => {
  try {
    if (!samples) {
      if (
        !Array.isArray(data.samples) ||
        !data.samples.length ||
        data.samples.length > 24 ||
        data.samples.some((s) => !Number.isInteger(s) || s < 0 || s >= N)
      )
        throw Error();
      samples = data.samples;
    } else {
      if (!(data.buffer instanceof ArrayBuffer) || data.buffer.byteLength !== W * H * 4)
        throw Error();
      const bytes = new Uint8Array(data.buffer);
      if (index < samples.length) {
        sample(bytes);
        index++;
        if (index === samples.length) start();
      } else frame(bytes, current++);
    }
    advance();
  } catch {
    postMessage({ type: 'failure' });
  }
};
