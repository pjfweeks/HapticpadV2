/* icons.js - images to the pad's 24x24 monochrome icons, and back.
 *
 * The conversion half of hp/images.py.  The browser decodes PNG, JPEG, GIF,
 * BMP and WebP itself (decodeImage), so only the resampling and thresholding
 * are ported, unchanged: the tests require the same 72 bytes as Python.
 *
 * An image here is {width, height, data}: data is RGBA, 4 bytes a pixel, as
 * a canvas's getImageData returns it.
 */

export const ICON_W = 24;
export const ICON_H = 24;
export const ICON_BYTES = ICON_W * ICON_H / 8;

export const MODE_AUTO = "auto";
export const MODE_ALPHA = "alpha";     // the shape is the opaque part
export const MODE_DARK = "dark";       // dark glyph on a light background
export const MODE_LIGHT = "light";     // light glyph on a dark background
export const MODES = [MODE_AUTO, MODE_ALPHA, MODE_DARK, MODE_LIGHT];

/* Any image file the browser can show, to RGBA.  Browser only. */
export async function decodeImage(bytes) {
  const bitmap = await createImageBitmap(new Blob([bytes]), {premultiplyAlpha: "none", colorSpaceConversion: "none"});
  // Read the size first: a closed bitmap reports 0 x 0.
  const {width, height} = bitmap;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0);
  const {data} = ctx.getImageData(0, 0, width, height);
  bitmap.close();
  if (!width || !height) throw new Error("the image is empty");
  return {width, height, data};
}

const idiv = (a, b) => Math.floor(a / b);

/* Area-average downscale to size x size, as [luma, alpha] pairs.  Averaging,
 * not point sampling: icons are usually 128 px or larger, and point sampling
 * turns thin strokes into a dotted mess at 24 px. */
export function resampleGray(img, size = ICON_W) {
  const out = [];
  for (let ty = 0; ty < size; ty++) {
    const y0 = idiv(ty * img.height, size);
    const y1 = Math.max(y0 + 1, idiv((ty + 1) * img.height, size));
    for (let tx = 0; tx < size; tx++) {
      const x0 = idiv(tx * img.width, size);
      const x1 = Math.max(x0 + 1, idiv((tx + 1) * img.width, size));
      let lum = 0, alpha = 0, count = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * img.width + x) * 4;
          const d = img.data;
          lum += idiv(d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114, 1000);
          alpha += d[i + 3];
          count++;
        }
      }
      out.push([idiv(lum, count), idiv(alpha, count)]);
    }
  }
  return out;
}

/* How the artwork encodes its shape.  Most icon sets are a glyph on a fully
 * transparent background: then alpha IS the shape.  Only without meaningful
 * transparency do we compare the border against the middle. */
export function detectMode(samples, size = ICON_W) {
  const transparent = samples.filter(([, a]) => a < 128).length;
  const share = transparent / samples.length;
  if (share > 0.05 && share < 0.98) return MODE_ALPHA;
  const border = [];
  samples.forEach(([lum], i) => {
    const x = i % size, y = idiv(i, size);
    if (x < 2 || y < 2 || x >= size - 2 || y >= size - 2) border.push(lum);
  });
  return border.reduce((a, b) => a + b, 0) / border.length >= 128 ? MODE_DARK : MODE_LIGHT;
}

/* Returns {data: 72 bytes, mode: the mode used}. */
export function toIcon(img, threshold = 128, mode = MODE_AUTO) {
  const samples = resampleGray(img);
  if (mode === MODE_AUTO) mode = detectMode(samples);
  const data = new Uint8Array(ICON_BYTES);
  for (let y = 0; y < ICON_H; y++) {
    for (let x = 0; x < ICON_W; x++) {
      const [lum, alpha] = samples[y * ICON_W + x];
      let on;
      if (mode === MODE_ALPHA) on = alpha >= 128;
      else if (alpha < 128) on = false;
      else if (mode === MODE_DARK) on = lum < threshold;
      else on = lum >= threshold;
      if (on) data[y * 3 + (x >> 3)] |= 1 << (x & 7);
    }
  }
  return {data, mode};
}

/* 72 bytes to rows of booleans. */
export function iconToMatrix(data) {
  const rows = [];
  for (let y = 0; y < ICON_H; y++) {
    const row = [];
    for (let x = 0; x < ICON_W; x++) row.push(!!((data[y * 3 + (x >> 3)] || 0) & (1 << (x & 7))));
    rows.push(row);
  }
  return rows;
}

/* The same as strings of 0 and 1, which the page draws. */
export function iconRows(data) {
  return iconToMatrix(data).map((r) => r.map((v) => (v ? "1" : "0")).join(""));
}

/* Fraction of lit pixels: a blank result is the usual conversion bug. */
export function iconCoverage(data) {
  let lit = 0;
  for (let i = 0; i < Math.min(data.length, ICON_BYTES); i++) {
    for (let b = data[i]; b; b &= b - 1) lit++;
  }
  return lit / (ICON_W * ICON_H);
}
