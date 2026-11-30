"""Records what the Python configurator makes of a fixed set of inputs, in
tests/fixtures/expected.json.  Both versions are tested against that file:
selftest.py checks the Python version, the Node tests the browser version.

Run it after changing behaviour on purpose, in both versions:

    python3 tests/make_fixtures.py

then look over the diff of expected.json before committing it.  If only one
version was changed, the other one's tests fail until it is brought in step.
"""

import base64
import hashlib
import io
import json
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
CONFIGURATOR = os.path.dirname(HERE)
REPO = os.path.dirname(CONFIGURATOR)
sys.path.insert(0, CONFIGURATOR)

from hp import backup, font3x5, font5x7, images, kitty, preview, song  # noqa: E402
from hp import profiles as model  # noqa: E402
from hp.webserver import order_file_text, profile_to_json  # noqa: E402

FIXTURES = os.path.join(HERE, "fixtures")
STARTER = os.path.join(REPO, "sd-card", "profiles")
ICONS_PNG = os.path.join(REPO, "assets", "icons-png")
EXPECTED = os.path.join(FIXTURES, "expected.json")

# A few real icons (transparent backgrounds) and two made-up opaque ones, so
# every branch of the conversion is covered: alpha, dark on light and light
# on dark, and resampling down from 48 px.
PNG_ICONS = ["ad.png", "bullet-list.png", "copy.png", "flag.png", "lock-open.png"]


# Includes names the order file must leave out: a path and an empty one.
ORDER_INPUT = ["web-video.txt", "browser.txt", "sub/evil.txt", "", "Älter.txt"]


def b64(data):
    return base64.b64encode(bytes(data)).decode("ascii")


def sha256(data):
    return hashlib.sha256(bytes(data)).hexdigest()


def profile_inputs():
    """[(name, path)]: the starter set and the hand-written edge case."""
    names = sorted(f for f in os.listdir(STARTER) if f.endswith(".txt"))
    return [(n, os.path.join(STARTER, n)) for n in names] + [("edge.txt", os.path.join(FIXTURES, "edge.txt"))]


def made_up_image(dark_on_light):
    """48x48, opaque: a ring and a bar, dark on white or light on black."""
    w = h = 48
    pixels = []
    for y in range(h):
        for x in range(w):
            d2 = (x - 24) ** 2 + (y - 22) ** 2
            shape = 100 <= d2 <= 220 or (30 <= y <= 40 and 10 <= x <= 38)
            ink, paper = ((20, 30, 40), (240, 235, 230)) if dark_on_light else ((230, 240, 250), (10, 12, 14))
            r, g, b = ink if shape else paper
            pixels.append((r, g, b, 255))
    return images.RGBAImage(w, h, pixels)


def icon_entry(img):
    rgba = bytearray()
    for px in img.pixels:
        rgba.extend(px)
    modes = {}
    for mode in images.MODES:
        data, used = images.to_icon(img, 128, mode)
        modes[mode] = {"data": b64(data), "mode": used, "coverage": images.icon_coverage(data)}
    return {"width": img.width, "height": img.height, "rgba": b64(rgba), "modes": modes}


def build():
    out = {"_comment": "Made by tests/make_fixtures.py from the Python configurator; see its docstring."}

    icon_dir = os.path.join(STARTER, "icons")
    out["profiles"] = {}
    for name, path in profile_inputs():
        text = open(path, encoding="utf-8").read()
        p = model.parse(text, name)
        icons = {}
        for b in p.buttons:
            if b.icon:
                f = os.path.join(icon_dir, b.icon)
                icons[b.icon] = open(f, "rb").read() if os.path.exists(f) else None
        canvas = preview.render_profile(p, icons, 2, 7)
        out["profiles"][name] = {
            "input": os.path.relpath(path, CONFIGURATOR).replace(os.sep, "/"),
            "json": profile_to_json(p),
            "serialized": model.serialize(p),
            "preview": ["".join("1" if v else "0" for v in row) for row in canvas.rows],
        }

    out["icons"] = {}
    for name in PNG_ICONS:
        entry = icon_entry(images.load_image(os.path.join(ICONS_PNG, name)))
        entry["png"] = "../assets/icons-png/" + name
        out["icons"][name] = entry
    out["icons"]["made-up dark on light"] = icon_entry(made_up_image(True))
    out["icons"]["made-up light on dark"] = icon_entry(made_up_image(False))

    out["vocabulary"] = {
        "wheel_modes": model.WHEEL_MODES,
        "wheel_funcs": [{"name": n, "cw": cw, "ccw": ccw, "help": model.WHEEL_FUNC_HELP.get(n, "")}
                        for n, (cw, ccw) in model.WHEEL_FUNCS.items()],
        "led_modes": [{"name": n, "help": model.LED_MODE_HELP.get(n, "")} for n in model.LED_MODES],
        "max_steps": model.MAX_STEPS, "buttons": model.BUTTON_COUNT, "icon_modes": list(images.MODES),
    }

    out["font_sha256"] = sha256(font5x7.FONT)
    out["small_font_sha256"] = sha256(font3x5.FONT)
    out["order_file"] = {"files": ORDER_INPUT, "text": order_file_text(ORDER_INPUT).decode("utf-8")}

    gif_bytes, rtttl = kitty.load_assets()
    _, notes = song.parse_rtttl(rtttl)
    files = kitty.build(gif_bytes, rtttl)
    out["kitty"] = {
        # Frequencies to 6 places: JavaScript and Python may differ in the
        # last digit of 2 ** x.  The files, which carry whole hertz, are exact.
        "notes": [[round(hz, 6) if hz else None, round(ms, 6)] for hz, ms in notes],
        "files_sha256": {k: sha256(v) for k, v in sorted(files.items())},
    }

    with open(os.path.join(FIXTURES, "backup.zip"), "rb") as fh:
        restored = backup.read_zip(fh.read())
    out["backup"] = {"files_sha256": {k: sha256(v) for k, v in sorted(restored.items())}}
    return out


def make_backup_zip():
    """A small backup as the Python configurator writes them (deflated)."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("config.txt", "boot_chime=6\nsound_volume=40\n" * 10)
        zf.writestr("profiles/a.txt", "name=A\nbtn1_label=Copy\nbtn1_action=CTRL+C\n")
        zf.writestr("profiles/icons/a.bin", bytes(range(72)))
        zf.writestr("__MACOSX/._a.txt", "macOS debris, skipped")
    return buf.getvalue()


if __name__ == "__main__":
    zpath = os.path.join(FIXTURES, "backup.zip")
    if not os.path.exists(zpath):
        with open(zpath, "wb") as fh:
            fh.write(make_backup_zip())
    with open(EXPECTED, "w", encoding="utf-8") as fh:
        json.dump(build(), fh, indent=1, sort_keys=True, ensure_ascii=False)
        fh.write("\n")
    print("wrote", os.path.relpath(EXPECTED, CONFIGURATOR))
