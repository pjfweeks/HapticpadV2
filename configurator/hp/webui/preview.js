/* preview.js - what the pad's screen will show, pixel for pixel.
 *
 * A port of hp/preview.py, which mirrors draw_profile() in the firmware's
 * src/ui.c with the same font: labels that are too long for their cell are
 * clipped here exactly as on the glass.  The tests require the same pixels
 * as Python for every profile.
 */

import {FONT, FONT_W, FONT_ADVANCE, glyphIndex, textWidth} from "./font5x7.js";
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

  xbm(x, y, matrix, on = true) {
    matrix.forEach((line, row) => line.forEach((lit, col) => { if (lit) this.pixel(x + col, y + row, on); }));
  }

  /* One string of 0 and 1 per row, as webserver.py's matrix_to_rows(). */
  toRows() {
    return this.rows.map((r) => r.map((v) => (v ? "1" : "0")).join(""));
  }
}

/* iconData maps an icon file name to its 72 bytes (or null if absent). */
export function renderProfile(profile, iconData = {}, index = null, total = null) {
  const c = new Canvas();

  c.fill(0, 0, WIDTH, 11, true);                          // header bar
  const counter = index !== null && index !== undefined && total ? `${index + 1}/${total}` : "";
  c.textClipped(2, 2, profile.name || "(no name)", counter ? 96 : 124, 1, false);
  if (counter) c.text(WIDTH - textWidth(counter) - 2, 2, counter, 1, false);

  profile.buttons.forEach((b, i) => {
    const col = i % 3, row = Math.floor(i / 3);
    const x = col * 43, y = 13 + row * 26, w = 41, h = 24;
    const data = b.icon ? iconData[b.icon] : null;
    if (data) {
      c.xbm(x + Math.floor((w - ICON_W) / 2), y, iconToMatrix(data));
      if (b.label) {
        c.fill(x, y + 17, w, 7, false);
        const tw = textWidth(b.label);
        const tx = tw < w ? x + Math.floor((w - tw) / 2) : x;
        c.textClipped(tx, y + 17, b.label, w);
      }
    } else {
      c.roundRect(x, y, w, h);
      const tw = textWidth(b.label);
      const tx = tw < w - 4 ? x + Math.floor((w - tw) / 2) : x + 2;
      c.textClipped(tx, y + 9, b.label, w - 4);
    }
  });
  return c;
}
