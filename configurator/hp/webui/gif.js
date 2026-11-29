/* gif.js - GIF frames, as hp/gif.py decodes them.
 *
 * Global and local colour tables, transparency, interlacing and the three
 * disposal methods; each frame comes back fully composited with its delay.
 * Ported rather than left to the browser so it gives the Python version's
 * exact pixels, and runs in the Node tests.  An image is {width, height,
 * data} with RGBA data.
 */

export class GifError extends Error {}

function lzw(data, minSize, count) {
  const clear = 1 << minSize, end = clear + 1;
  let size = minSize + 1;
  const fresh = () => { const t = []; for (let i = 0; i < clear; i++) t.push([i]); t.push(null, null); return t; };
  let table = fresh();
  const out = [];
  let prev = null, acc = 0, bits = 0;
  for (const byte of data) {
    acc |= byte << bits;
    bits += 8;
    while (bits >= size) {
      const code = acc & ((1 << size) - 1);
      acc >>>= size;
      bits -= size;
      if (code === clear) { size = minSize + 1; table = fresh(); prev = null; continue; }
      if (code === end) return out.slice(0, count);
      let entry;
      if (code < table.length && table[code] !== null) {
        entry = table[code];
        if (prev !== null) table.push(prev.concat([entry[0]]));
      } else if (prev !== null && code === table.length) {
        entry = prev.concat([prev[0]]);
        table.push(entry);
      } else {
        throw new GifError("corrupt GIF image data");
      }
      for (const v of entry) out.push(v);
      prev = entry;
      if (table.length === (1 << size) && size < 12) size++;
      if (out.length >= count) return out.slice(0, count);
    }
  }
  return out.slice(0, count);
}

function subBlocks(raw, i) {
  const chunks = [];
  for (;;) {
    if (i >= raw.length) throw new GifError("GIF ends in the middle of a block");
    const n = raw[i++];
    if (n === 0) break;
    chunks.push(raw.subarray(i, i + n));
    i += n;
  }
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const data = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { data.set(c, o); o += c.length; }
  return [data, i];
}

function palette(raw, i, flags) {
  const n = 2 << (flags & 7);
  const table = [];
  for (let k = 0; k < n; k++) table.push([raw[i + 3 * k], raw[i + 3 * k + 1], raw[i + 3 * k + 2]]);
  return [table, i + 3 * n];
}

/* Returns [{image, delay}, ...] for every frame. */
export function decodeGif(raw) {
  const sig = String.fromCharCode(...raw.subarray(0, 6));
  if (sig !== "GIF87a" && sig !== "GIF89a") throw new GifError("not a GIF");
  const width = raw[6] | (raw[7] << 8), height = raw[8] | (raw[9] << 8);
  const flags = raw[10];
  let i = 13, globalTable = null;
  if (flags & 0x80) [globalTable, i] = palette(raw, i, flags);

  let canvas = new Uint8Array(width * height * 4);          // all clear: (0,0,0,0)
  const frames = [];
  let delay = 0, disposal = 0, transparent = null;

  while (i < raw.length) {
    const block = raw[i++];
    if (block === 0x3B) break;                              // trailer
    if (block === 0x21) {                                   // extension
      const label = raw[i];
      let data;
      [data, i] = subBlocks(raw, i + 1);
      if (label === 0xF9 && data.length >= 4) {             // graphic control
        disposal = (data[0] >> 2) & 7;
        transparent = data[0] & 1 ? data[3] : null;
        delay = (data[1] | (data[2] << 8)) * 10;
      }
      continue;
    }
    if (block !== 0x2C) throw new GifError(`unexpected GIF block 0x${block.toString(16).toUpperCase().padStart(2, "0")}`);

    const word = (k) => raw[i + k] | (raw[i + k + 1] << 8);
    const x = word(0), y = word(2), w = word(4), h = word(6);
    const fflags = raw[i + 8];
    i += 9;
    let table = globalTable;
    if (fflags & 0x80) [table, i] = palette(raw, i, fflags);
    if (!table) throw new GifError("GIF frame has no colour table");
    const minSize = raw[i];
    let data;
    [data, i] = subBlocks(raw, i + 1);
    const indices = lzw(data, minSize, w * h);
    while (indices.length < w * h) indices.push(0);

    let rows = Array.from({length: h}, (_, r) => r);
    if (fflags & 0x40) {                                    // interlaced
      rows = [];
      for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let r = start; r < h; r += step) rows.push(r);
    }

    const before = disposal === 3 ? canvas.slice() : null;
    rows.forEach((dstRow, srcRow) => {
      const cy = y + dstRow;
      if (cy < 0 || cy >= height) return;
      for (let col = 0; col < w; col++) {
        const cx = x + col;
        if (cx < 0 || cx >= width) continue;
        const index = indices[srcRow * w + col];
        if (index === transparent || index >= table.length) continue;
        const [r, g, b] = table[index];
        canvas.set([r, g, b, 255], (cy * width + cx) * 4);
      }
    });

    frames.push({image: {width, height, data: canvas.slice()}, delay: delay || 100});

    if (disposal === 2) {                                   // back to background
      for (let cy = Math.max(0, y); cy < Math.min(height, y + h); cy++) {
        for (let cx = Math.max(0, x); cx < Math.min(width, x + w); cx++) canvas.fill(0, (cy * width + cx) * 4, (cy * width + cx) * 4 + 4);
      }
    } else if (disposal === 3 && before) {                  // back to previous
      canvas = before;
    }
    delay = 0; disposal = 0; transparent = null;
  }
  if (!frames.length) throw new GifError("GIF has no frames");
  return frames;
}
