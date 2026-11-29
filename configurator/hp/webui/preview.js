/* preview.js - what the pad's screen will show, pixel for pixel.
 *
 * A port of hp/preview.py, which mirrors draw_profile() in the firmware's
 * src/ui.c with the same font: labels that are too long for their cell are
 * clipped here exactly as on the glass.  The tests require the same pixels
 * as Python for every profile.
 */

import {FONT, FONT_W, FONT_ADVANCE, glyphIndex, textWidth} from "./font5x7.js";
import {SMALL_FONT, SMALL_W, SMALL_H, SMALL_ADVANCE, smallGlyphIndex} from "./font3x5.js";
import {ICON_W, iconToMatrix} from "./icons.js";

export const WIDTH = 128;
export const HEIGHT = 64;

export class Canvas {
  constructor(width = WIDTH, height = HEIGHT) {
    this.width = width;
    this.height = height;
    this.rows = Array.from({length: height}, () => new Array(width).fill(false));
  }

  pixel(x, y, on = true) {
    if (x >= 0 && x < this.width && y >= 0 && y < this.height) this.rows[y][x] = on;
  }

  fill(x, y, w, h, on = true) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.pixel(x + i, y + j, on);
  }

  rect(x, y, w, h, on = true) {
    for (let i = 0; i < w; i++) { this.pixel(x + i, y, on); this.pixel(x + i, y + h - 1, on); }
    for (let j = 0; j < h; j++) { this.pixel(x, y + j, on); this.pixel(x + w - 1, y + j, on); }
  }

  roundRect(x, y, w, h, on = true) {
    if (w < 3 || h < 3) return this.rect(x, y, w, h, on);
    for (let i = 1; i < w - 1; i++) { this.pixel(x + i, y, on); this.pixel(x + i, y + h - 1, on); }
    for (let j = 1; j < h - 1; j++) { this.pixel(x, y + j, on); this.pixel(x + w - 1, y + j, on); }
  }

  glyph(x, y, index, scale = 1, on = true) {
    const base = index * FONT_W;
    for (let col = 0; col < FONT_W; col++) {
      const bits = FONT[base + col];
      for (let row = 0; row < 8; row++) {
        if (!(bits & (1 << row))) continue;
        if (scale === 1) this.pixel(x + col, y + row, on);
        else this.fill(x + col * scale, y + row * scale, scale, scale, on);
      }
    }
  }

  text(x, y, text, scale = 1, on = true) {
    for (const ch of text) {
      this.glyph(x, y, glyphIndex(ch), scale, on);
      x += FONT_ADVANCE * scale;
    }
    return x;
  }

  textClipped(x, y, text, maxW, scale = 1, on = true) {
    const advance = FONT_ADVANCE * scale;
    if (textWidth(text, scale) <= maxW) return this.text(x, y, text, scale, on);
    const budget = maxW - advance;
    const start = x;
    for (const ch of text) {
      if (x - start + advance > budget) break;
      this.glyph(x, y, glyphIndex(ch), scale, on);
      x += advance;
    }
    this.glyph(x, y, 0xAF, scale, on);       // truncation mark, as in gfx.c
    return x + advance;
  }

  /* The 3x5 label font, clipped as hp_gfx_small_text_clipped(). */
  smallTextClipped(x, y, text, maxW, on = true) {
    const chars = [...text];
    const fits = smallWidth(text) <= maxW;
    const keep = fits ? chars.length : Math.floor((maxW + 1) / SMALL_ADVANCE) - 1;
    const start = x;
    for (const ch of chars.slice(0, keep)) {
      const base = smallGlyphIndex(ch) * SMALL_W;
      for (let col = 0; col < SMALL_W; col++) {
        for (let row = 0; row < SMALL_H; row++) if (SMALL_FONT[base + col] & (1 << row)) this.pixel(x + col, y + row, on);
      }
      x += SMALL_ADVANCE;
    }
    if (!fits) { this.pixel(x, y + 4, on); this.pixel(x + 2, y + 4, on); x += SMALL_ADVANCE; }
    return x - start;
  }

  xbm(x, y, matrix, on = true) {
    matrix.forEach((line, row) => line.forEach((lit, col) => { if (lit) this.pixel(x + col, y + row, on); }));
  }

  /* One string of 0 and 1 per row, as webserver.py's matrix_to_rows(). */
  toRows() {
    return this.rows.map((r) => r.map((v) => (v ? "1" : "0")).join(""));
  }
}

/* Ink width in the 3x5 font, as hp_gfx_small_width(). */
export function smallWidth(text) {
  const n = [...text].length;
  return n ? n * SMALL_ADVANCE - 1 : 0;
}

/* The profile screen's grid, as in src/ui.c. */
const STRIP_Y = 26, STRIP_H = 13;        // the name strip: y 26..38
const CELL_W = 42;                       // cells at x 0, 43, 86

/* A 24x24 icon fitted into 16x16, as hp_gfx_icon16() in src/gfx.c does:
 * {rows, w, h}, the drawing's own box, to be centred.  A drawing that fits
 * in 16x16 is kept pixel for pixel; a bigger one is shrunk by 2/3, lit where
 * at least a third of its 1.5 x 1.5 source area is lit. */
export function icon16Matrix(data) {
  let m = iconToMatrix(data), n = 24;
  for (let pass = 0; pass < 2; pass++) {
    let x0 = n, y0 = n, x1 = -1, y1 = -1;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (m[y][x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    if (x1 < 0) return {rows: [], w: 0, h: 0};
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (w <= 16 && h <= 16) return {rows: m.slice(y0, y1 + 1).map((r) => r.slice(x0, x1 + 1)), w, h};
    // Half-pixel units: source s spans [2s, 2s+2), target t [3t, 3t+3).
    const small = [];
    for (let ty = 0; ty < 16; ty++) {
      const row = [];
      for (let tx = 0; tx < 16; tx++) {
        let area = 0;
        for (let sy = Math.floor(3 * ty / 2); sy <= Math.floor((3 * ty + 2) / 2); sy++) {
          if (sy >= 24) continue;
          const oy = Math.min(2 * sy + 2, 3 * ty + 3) - Math.max(2 * sy, 3 * ty);
          if (oy <= 0) continue;
          for (let sx = Math.floor(3 * tx / 2); sx <= Math.floor((3 * tx + 2) / 2); sx++) {
            if (sx >= 24) continue;
            const ox = Math.min(2 * sx + 2, 3 * tx + 3) - Math.max(2 * sx, 3 * tx);
            if (ox > 0 && m[sy][sx]) area += ox * oy;
          }
        }
        row.push(area >= 3);
      }
      small.push(row);
    }
    m = small; n = 16;
  }
  return {rows: [], w: 0, h: 0};
}

/* iconData maps an icon file name to its 72 bytes (or null if absent).  The
 * v1 layout, as draw_profile() in src/ui.c: three cells along the top and
 * three along the bottom beside their keys, the name in a strip between
 * two lines across the middle. */
export function renderProfile(profile, iconData = {}, index = null, total = null) {
  const c = new Canvas();
  const counter = index !== null && index !== undefined && total ? `${index + 1}/${total}` : "";
  const cw = textWidth(counter);
  c.fill(0, STRIP_Y, WIDTH, 1);                     // open at both ends
  c.fill(0, STRIP_Y + STRIP_H - 1, WIDTH, 1);
  c.textClipped(3, STRIP_Y + 3, profile.name || "(no name)", WIDTH - cw - 10);
  if (counter) c.text(WIDTH - cw - 3, STRIP_Y + 3, counter);
  for (const col of [1, 2]) {
    const x = col * (CELL_W + 1) - 1;
    for (let y = 0; y < STRIP_Y; y++) c.pixel(x, y);
    for (let y = STRIP_Y + STRIP_H; y < HEIGHT; y++) c.pixel(x, y);
  }

  profile.buttons.forEach((b, i) => {
    const top = i < 3;
    const x = (i % 3) * (CELL_W + 1);
    const y = top ? 0 : STRIP_Y + STRIP_H;
    const h = top ? STRIP_Y : HEIGHT - y;
    const tw = smallWidth(b.label);
    const tx = tw <= CELL_W - 2 ? x + Math.floor((CELL_W - tw) / 2) : x + 1;
    const data = b.icon ? iconData[b.icon] : null;
    if (data) {
      const {rows, w, h: ih} = icon16Matrix(data);
      const iy = top ? 1 : HEIGHT - 16;
      c.xbm(x + Math.floor((CELL_W - 16) / 2) + Math.floor((16 - w) / 2), iy + Math.floor((16 - ih) / 2), rows);
      if (b.label) c.smallTextClipped(tx, top ? 19 : y + 2, b.label, CELL_W - 2);
    } else if (b.label) {
      c.smallTextClipped(tx, y + Math.floor((h - 5) / 2), b.label, CELL_W - 2);
    }
  });
  return c;
}

/* The two screens PREV and NEXT open, for the panel that explains them:
 * draw_profile_list() and draw_menu() in src/ui.c, drawn the same way.
 * Only illustrations, so Python has no copy. */
export function renderProfileList(names, index, active) {
  const c = new Canvas();
  const lineH = 10, mid = 27;
  names.forEach((name, i) => {
    const y = mid + (i - index) * lineH;
    if (y < -lineH || y > HEIGHT) return;
    const selected = i === index;
    if (selected) c.fill(0, y - 2, WIDTH, lineH);
    c.textClipped(4, y, name, 112, 1, !selected);
    if (i === active) c.text(WIDTH - 9, y, "*", 1, !selected);
  });
  return c;
}

/* rows: [[label, value], ...], the first four menu entries on screen. */
export function renderMenu(rows, selected, total, hints) {
  const c = new Canvas();
  hints.forEach((label, col) => {
    if (col) for (let y = 0; y < 8; y++) c.pixel(col * (CELL_W + 1) - 1, y);
    if (!label) return;
    const w = smallWidth(label);
    c.smallTextClipped(col * (CELL_W + 1) + Math.floor((CELL_W - w) / 2), 1, label, CELL_W);
  });
  c.fill(0, 8, WIDTH, 1);
  rows.slice(0, 4).forEach(([label, value], r) => {
    const y = 14 + r * 12;
    const on = r !== selected;
    if (!on) c.fill(0, y - 1, WIDTH, 11);
    c.text(4, y, label, 1, on);
    if (value) c.text(WIDTH - textWidth(value) - 8, y, value, 1, on);
  });
  const track = HEIGHT - 14, knob = Math.floor(track * 4 / total);
  for (let y = 14; y < 14 + track; y++) c.pixel(WIDTH - 1, y);
  c.fill(WIDTH - 2, 14, 2, Math.max(knob, 3));
  return c;
}
