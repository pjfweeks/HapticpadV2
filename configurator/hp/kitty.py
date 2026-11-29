"""Kitty mode: cat.gif on the pad's screen and cat.rtttl through the motor.

Both files live in configurator/hp/webui, served to the browser version too.  They are turned into the
folder the firmware's SHOW command plays (see firmware/src/show.h), written
to /kitty on the card, and started.  The upload is skipped when the card
already has the same animation and tune, so only the first press waits.
"""

import os
import struct
import zlib

from . import gif, song
from .images import ImageError

# In webui/, so the browser version serves the same two files.
HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "webui")
GIF_PATH = os.path.join(HERE, "cat.gif")
TUNE_PATH = os.path.join(HERE, "cat.rtttl")
CARD_DIR = "/kitty"

SCREEN_W, SCREEN_H = 128, 64
MAX_FRAMES = 16          # HP_SHOW_MAX_FRAMES
MAX_NOTES = 1000         # HP_SHOW_MAX_NOTES
SECONDS = 30


class KittyError(Exception):
    pass


def frame_to_xbm(img):
    """Fits an RGBAImage onto the 128x64 screen; lit where the GIF is light.

    Nearest-neighbour, centred, aspect kept: a GIF made for the screen is
    already 128x64 and passes through untouched."""
    scale = min(SCREEN_W / float(img.width), SCREEN_H / float(img.height))
    w, h = max(1, int(img.width * scale)), max(1, int(img.height * scale))
    ox, oy = (SCREEN_W - w) // 2, (SCREEN_H - h) // 2
    out = bytearray(SCREEN_W * SCREEN_H // 8)
    for y in range(h):
        sy = min(img.height - 1, int(y / scale))
        for x in range(w):
            r, g, b, a = img.get(min(img.width - 1, int(x / scale)), sy)
            if a >= 128 and (r * 299 + g * 587 + b * 114) // 1000 >= 128:
                px, py = ox + x, oy + y
                out[py * (SCREEN_W // 8) + (px >> 3)] |= 1 << (px & 7)
    return bytes(out)


def build(gif_bytes, rtttl_text):
    """Returns {card file name: bytes} for the SHOW folder."""
    try:
        frames = gif.decode(gif_bytes)
    except (ImageError, IndexError) as exc:
        raise KittyError("cannot read the GIF: %s" % exc)
    frames = frames[:MAX_FRAMES]

    _, notes = song.parse_rtttl(rtttl_text)
    notes = notes[:MAX_NOTES]
    tune = bytearray(b"HPTU" + struct.pack("<HH", len(notes), 0))
    for hz, ms in notes:
        tune += struct.pack("<HH", int(round(hz)) if hz else 0, min(65535, int(round(ms))))

    files = {"f%d.bin" % i: frame_to_xbm(img) for i, (img, _) in enumerate(frames)}
    files["tune.bin"] = bytes(tune)

    # The checksum covers everything else, so a matching anim.bin on the card
    # means the whole folder is already there.
    crc = 0
    for name in sorted(files):
        crc = zlib.crc32(files[name], crc)
    anim = bytearray(b"HPAN" + struct.pack("<BBHI", 1, len(frames), 0, crc & 0xFFFFFFFF))
    for _, delay in frames:
        anim += struct.pack("<H", max(20, min(65535, delay)))
    files["anim.bin"] = bytes(anim)
    return files


def load_assets():
    try:
        with open(GIF_PATH, "rb") as fh:
            gif_bytes = fh.read()
        with open(TUNE_PATH) as fh:
            rtttl = fh.read()
    except OSError as exc:
        raise KittyError("kitty mode needs cat.gif and cat.rtttl in configurator/hp/webui (%s)" % exc)
    return gif_bytes, rtttl


def upload(client, files):
    """Writes the folder unless the card already has it; True if it wrote."""
    try:
        if client.read_file(CARD_DIR + "/anim.bin") == files["anim.bin"]:
            return False
    except Exception:            # not there yet
        pass
    client.mkdir(CARD_DIR)
    for name in sorted(files):
        if name != "anim.bin":
            client.write_file("%s/%s" % (CARD_DIR, name), files[name])
    # Last, so an interrupted upload never looks complete.
    client.write_file(CARD_DIR + "/anim.bin", files["anim.bin"])
    return True


def start(client, volume):
    files = build(*load_assets())
    wrote = upload(client, files)
    reply = client.expect("SHOW %s %d %d" % (CARD_DIR, max(0, min(100, int(volume))), SECONDS), timeout=8.0)
    return {"uploaded": wrote, "message": reply.message}
