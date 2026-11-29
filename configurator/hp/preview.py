"""Renders what the pad's OLED will show, pixel for pixel.

This mirrors draw_profile() in src/ui.c against the same font, so what you see
in the configurator is what ends up on the glass - including labels that turn
out to be too long for their cell.
"""

from . import font3x5, font5x7
from .images import ICON_H, ICON_W, icon_to_matrix

WIDTH = 128
HEIGHT = 64


class Canvas(object):
    def __init__(self, width=WIDTH, height=HEIGHT):
        self.width = width
        self.height = height
        self.rows = [[False] * width for _ in range(height)]

    def pixel(self, x, y, on=True):
        if 0 <= x < self.width and 0 <= y < self.height:
            self.rows[y][x] = on

    def fill(self, x, y, w, h, on=True):
        for j in range(h):
            for i in range(w):
                self.pixel(x + i, y + j, on)

    def rect(self, x, y, w, h, on=True):
        for i in range(w):
            self.pixel(x + i, y, on)
            self.pixel(x + i, y + h - 1, on)
        for j in range(h):
            self.pixel(x, y + j, on)
            self.pixel(x + w - 1, y + j, on)

    def round_rect(self, x, y, w, h, on=True):
        if w < 3 or h < 3:
            return self.rect(x, y, w, h, on)
        for i in range(1, w - 1):
            self.pixel(x + i, y, on)
            self.pixel(x + i, y + h - 1, on)
        for j in range(1, h - 1):
            self.pixel(x, y + j, on)
            self.pixel(x + w - 1, y + j, on)

    def glyph(self, x, y, index, scale=1, on=True):
        base = index * font5x7.FONT_W
        for col in range(font5x7.FONT_W):
            bits = font5x7.FONT[base + col]
            for row in range(8):
                if not (bits & (1 << row)):
                    continue
                if scale == 1:
                    self.pixel(x + col, y + row, on)
                else:
                    self.fill(x + col * scale, y + row * scale, scale, scale, on)

    def text(self, x, y, text, scale=1, on=True):
        for ch in text:
            self.glyph(x, y, font5x7.glyph_index(ch), scale, on)
            x += font5x7.FONT_ADVANCE * scale
        return x

    def text_clipped(self, x, y, text, max_w, scale=1, on=True):
        advance = font5x7.FONT_ADVANCE * scale
        if font5x7.text_width(text, scale) <= max_w:
            return self.text(x, y, text, scale, on)

        budget = max_w - advance
        start = x
        for ch in text:
            if x - start + advance > budget:
                break
            self.glyph(x, y, font5x7.glyph_index(ch), scale, on)
            x += advance
        self.glyph(x, y, 0xAF, scale, on)      # truncation mark, as in gfx.c
        return x + advance

    def small_text_clipped(self, x, y, text, max_w, on=True):
        """The 3x5 label font, clipped as hp_gfx_small_text_clipped()."""
        adv = font3x5.FONT_ADVANCE
        fits = small_width(text) <= max_w
        keep = len(text) if fits else (max_w + 1) // adv - 1
        start = x
        for ch in text[:keep]:
            base = font3x5.glyph_index(ch) * font3x5.FONT_W
            for col in range(font3x5.FONT_W):
                bits = font3x5.FONT[base + col]
                for row in range(font3x5.FONT_H):
                    if bits & (1 << row):
                        self.pixel(x + col, y + row, on)
            x += adv
        if not fits:
            self.pixel(x, y + 4, on)
            self.pixel(x + 2, y + 4, on)
            x += adv
        return x - start

    def xbm(self, x, y, matrix, on=True):
        for row, line in enumerate(matrix):
            for col, lit in enumerate(line):
                if lit:
                    self.pixel(x + col, y + row, on)


def small_width(text):
    """Ink width in the 3x5 font, as hp_gfx_small_width()."""
    return len(text) * font3x5.FONT_ADVANCE - 1 if text else 0


# The profile screen's grid, as in src/ui.c.
STRIP_Y, STRIP_H = 26, 13          # the name strip: y 26..38
CELL_W = 42                        # cells at x 0, 43, 86


def icon16_matrix(data):
    """A 24x24 icon fitted into 16x16, as hp_gfx_icon16() in src/gfx.c does.

    Returns (rows of booleans, width, height): the drawing's own box, to be
    centred.  A drawing that fits in 16x16 is kept pixel for pixel; a bigger
    one is shrunk by 2/3, lit where at least a third of its 1.5 x 1.5 source
    area is lit, which keeps one-pixel lines."""
    m = icon_to_matrix(data)
    n = 24
    for _ in range(2):
        lit = [(x, y) for y in range(n) for x in range(n) if m[y][x]]
        if not lit:
            return [], 0, 0
        x0, x1 = min(p[0] for p in lit), max(p[0] for p in lit)
        y0, y1 = min(p[1] for p in lit), max(p[1] for p in lit)
        w, h = x1 - x0 + 1, y1 - y0 + 1
        if w <= 16 and h <= 16:
            return [row[x0:x1 + 1] for row in m[y0:y1 + 1]], w, h
        # Half-pixel units: source s spans [2s, 2s+2), target t [3t, 3t+3).
        small = []
        for ty in range(16):
            row = []
            for tx in range(16):
                area = 0
                for sy in range((3 * ty) // 2, (3 * ty + 2) // 2 + 1):
                    if sy >= 24:
                        continue
                    oy = min(2 * sy + 2, 3 * ty + 3) - max(2 * sy, 3 * ty)
                    if oy <= 0:
                        continue
                    for sx in range((3 * tx) // 2, (3 * tx + 2) // 2 + 1):
                        if sx >= 24:
                            continue
                        ox = min(2 * sx + 2, 3 * tx + 3) - max(2 * sx, 3 * tx)
                        if ox > 0 and m[sy][sx]:
                            area += ox * oy
                row.append(area >= 3)
            small.append(row)
        m, n = small, 16
    return [], 0, 0


def render_profile(profile, icon_data=None, index=None, total=None):
    """icon_data maps an icon filename to its 72 raw bytes (or None if absent).

    The v1 layout, as draw_profile() in src/ui.c: three cells along the top
    and three along the bottom beside their keys, the name in a strip
    between two lines across the middle."""
    icon_data = icon_data or {}
    canvas = Canvas()

    counter = "%d/%d" % (index + 1, total) if index is not None and total else ""
    cw = font5x7.text_width(counter)
    canvas.fill(0, STRIP_Y, WIDTH, 1)                  # open at both ends
    canvas.fill(0, STRIP_Y + STRIP_H - 1, WIDTH, 1)
    canvas.text_clipped(3, STRIP_Y + 3, profile.name or "(no name)", WIDTH - cw - 10)
    if counter:
        canvas.text(WIDTH - cw - 3, STRIP_Y + 3, counter)
    for c in (1, 2):
        x = c * (CELL_W + 1) - 1
        for y in range(0, STRIP_Y):
            canvas.pixel(x, y)
        for y in range(STRIP_Y + STRIP_H, HEIGHT):
            canvas.pixel(x, y)

    for i, button in enumerate(profile.buttons):
        top = i < 3
        x = (i % 3) * (CELL_W + 1)
        y = 0 if top else STRIP_Y + STRIP_H
        h = STRIP_Y if top else HEIGHT - y
        tw = small_width(button.label)
        tx = x + (CELL_W - tw) // 2 if tw <= CELL_W - 2 else x + 1

        data = icon_data.get(button.icon) if button.icon else None
        if data:
            rows, w, ih = icon16_matrix(data)
            iy = 1 if top else HEIGHT - 16
            canvas.xbm(x + (CELL_W - 16) // 2 + (16 - w) // 2, iy + (16 - ih) // 2, rows)
            if button.label:
                canvas.small_text_clipped(tx, 19 if top else y + 2, button.label, CELL_W - 2)
        elif button.label:
            canvas.small_text_clipped(tx, y + (h - 5) // 2, button.label, CELL_W - 2)

    return canvas


def to_text(canvas, on="#", off="."):
    return "\n".join("".join(on if v else off for v in row) for row in canvas.rows)


def icon_size():
    return (ICON_W, ICON_H)
