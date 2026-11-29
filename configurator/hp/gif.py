"""A small GIF decoder in plain Python, for animations on the pad's screen.

Pillow is optional for the configurator, so this reads GIFs without it:
global and local colour tables, transparency, interlacing and the three
disposal methods.  Each frame comes back fully composited, the way a
browser would show it, with its delay.
"""

from .images import RGBAImage, ImageError


def _lzw(data, min_size, count):
    """Decodes LZW image data into `count` colour indices."""
    clear = 1 << min_size
    end = clear + 1
    size = min_size + 1
    table = [[i] for i in range(clear)] + [None, None]
    out = []
    prev = None
    acc = bits = 0
    for byte in data:
        acc |= byte << bits
        bits += 8
        while bits >= size:
            code = acc & ((1 << size) - 1)
            acc >>= size
            bits -= size
            if code == clear:
                size = min_size + 1
                table = [[i] for i in range(clear)] + [None, None]
                prev = None
                continue
            if code == end:
                return out[:count]
            if code < len(table) and table[code] is not None:
                entry = table[code]
                if prev is not None:
                    table.append(prev + [entry[0]])
            elif prev is not None and code == len(table):
                entry = prev + [prev[0]]
                table.append(entry)
            else:
                raise ImageError("corrupt GIF image data")
            out.extend(entry)
            prev = entry
            if len(table) == (1 << size) and size < 12:
                size += 1
            if len(out) >= count:
                return out[:count]
    return out[:count]


def _sub_blocks(raw, i):
    """Concatenates data sub-blocks starting at i; returns (data, next i)."""
    chunks = []
    while True:
        if i >= len(raw):
            raise ImageError("GIF ends in the middle of a block")
        n = raw[i]
        i += 1
        if n == 0:
            return b"".join(chunks), i
        chunks.append(raw[i:i + n])
        i += n


def _palette(raw, i, flags):
    n = 2 << (flags & 7)
    table = [tuple(raw[i + 3 * k:i + 3 * k + 3]) for k in range(n)]
    return table, i + 3 * n


def decode(raw):
    """Returns [(RGBAImage, delay_ms), ...] for every frame of a GIF."""
    if raw[:6] not in (b"GIF87a", b"GIF89a"):
        raise ImageError("not a GIF")
    width = raw[6] | raw[7] << 8
    height = raw[8] | raw[9] << 8
    flags = raw[10]
    i = 13
    global_table = None
    if flags & 0x80:
        global_table, i = _palette(raw, i, flags)

    clear_px = (0, 0, 0, 0)
    canvas = [clear_px] * (width * height)
    frames = []
    delay, disposal, transparent = 0, 0, None

    while i < len(raw):
        block = raw[i]
        i += 1
        if block == 0x3B:                                   # trailer
            break
        if block == 0x21:                                   # extension
            label = raw[i]
            data, i = _sub_blocks(raw, i + 1)
            if label == 0xF9 and len(data) >= 4:            # graphic control
                disposal = (data[0] >> 2) & 7
                transparent = data[3] if data[0] & 1 else None
                delay = (data[1] | data[2] << 8) * 10
            continue
        if block != 0x2C:
            raise ImageError("unexpected GIF block 0x%02X" % block)

        x, y, w, h = (raw[i + k] | raw[i + k + 1] << 8 for k in (0, 2, 4, 6))
        fflags = raw[i + 8]
        i += 9
        table = global_table
        if fflags & 0x80:
            table, i = _palette(raw, i, fflags)
        if table is None:
            raise ImageError("GIF frame has no colour table")
        min_size = raw[i]
        data, i = _sub_blocks(raw, i + 1)
        indices = _lzw(data, min_size, w * h)
        indices += [0] * (w * h - len(indices))

        rows = list(range(h))
        if fflags & 0x40:                                   # interlaced
            rows = (list(range(0, h, 8)) + list(range(4, h, 8)) +
                    list(range(2, h, 4)) + list(range(1, h, 2)))

        before = canvas[:] if disposal == 3 else None
        for src_row, dst_row in enumerate(rows):
            cy = y + dst_row
            if not 0 <= cy < height:
                continue
            base = src_row * w
            for col in range(w):
                cx = x + col
                if not 0 <= cx < width:
                    continue
                index = indices[base + col]
                if index == transparent or index >= len(table):
                    continue
                r, g, b = table[index]
                canvas[cy * width + cx] = (r, g, b, 255)

        frames.append((RGBAImage(width, height, canvas[:]), delay or 100))

        if disposal == 2:                                   # back to background
            for cy in range(max(0, y), min(height, y + h)):
                for cx in range(max(0, x), min(width, x + w)):
                    canvas[cy * width + cx] = clear_px
        elif disposal == 3 and before is not None:          # back to previous
            canvas = before
        delay, disposal, transparent = 0, 0, None

    if not frames:
        raise ImageError("GIF has no frames")
    return frames
