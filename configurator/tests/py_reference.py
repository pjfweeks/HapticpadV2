"""Prints what the Python configurator makes of an input, as JSON, so the
browser version's tests can require the same.  Called by parity.test.mjs:

    python3 py_reference.py <task> [args...]
"""

import base64
import io
import json
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

from hp import backup, font5x7, gif, images, kitty, preview, song  # noqa: E402
from hp import profiles as model  # noqa: E402
from hp.webserver import profile_to_json  # noqa: E402

b64 = lambda data: base64.b64encode(bytes(data)).decode("ascii")


def task_profile(path):
    text = open(path, encoding="utf-8").read()
    p = model.parse(text, os.path.basename(path))
    return {"json": profile_to_json(p), "serialized": model.serialize(p)}


def task_preview(path, icon_dir):
    p = model.parse(open(path, encoding="utf-8").read(), os.path.basename(path))
    icons = {}
    for b in p.buttons:
        if b.icon:
            f = os.path.join(icon_dir, b.icon)
            icons[b.icon] = open(f, "rb").read() if os.path.exists(f) else None
    rows = ["".join("1" if v else "0" for v in r) for r in preview.render_profile(p, icons, 2, 7).rows]
    return {"rows": rows, "icons": {k: (b64(v) if v else None) for k, v in icons.items()}}


def task_icon(path):
    img = images.load_image(path)
    rgba = bytearray()
    for px in img.pixels:
        rgba.extend(px)
    out = {"width": img.width, "height": img.height, "rgba": b64(rgba)}
    for mode in images.MODES:
        data, used = images.to_icon(img, 128, mode)
        out[mode] = {"data": b64(data), "mode": used, "coverage": images.icon_coverage(data)}
    return out


def task_font():
    return {"font": b64(font5x7.FONT)}


def task_kitty():
    files = kitty.build(*kitty.load_assets())
    name, notes = song.parse_rtttl(kitty.load_assets()[1])
    frames = gif.decode(open(kitty.GIF_PATH, "rb").read())
    return {"files": {k: b64(v) for k, v in files.items()},
            "notes": [[hz, ms] for hz, ms in notes],
            "frames": [{"delay": d, "rgba": b64(bytes(c for px in img.pixels for c in px))} for img, d in frames]}


def task_vocabulary():
    # The same reply webserver.py gives for /api/vocabulary.
    return {
        "wheel_modes": model.WHEEL_MODES,
        "wheel_funcs": [{"name": n, "cw": cw, "ccw": ccw, "help": model.WHEEL_FUNC_HELP.get(n, "")}
                        for n, (cw, ccw) in model.WHEEL_FUNCS.items()],
        "led_modes": [{"name": n, "help": model.LED_MODE_HELP.get(n, "")} for n in model.LED_MODES],
        "max_steps": model.MAX_STEPS, "buttons": model.BUTTON_COUNT, "icon_modes": list(images.MODES),
    }


def task_zip_read(path):
    return {k: b64(v) for k, v in backup.read_zip(open(path, "rb").read()).items()}


def task_zip_make():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("config.txt", "boot_chime=6\n" * 20)
        zf.writestr("profiles/a.txt", "name=A\n")
        zf.writestr("profiles/icons/a.bin", bytes(range(72)))
    return {"zip": b64(buf.getvalue())}


if __name__ == "__main__":
    task, args = sys.argv[1], sys.argv[2:]
    print(json.dumps(globals()["task_" + task](*args)))
