"""Packs the starter set, sd-card/, into hp/webui/starter.json for the
page's demo pad (hp/webui/demo.js).  The firmware packs the same folder
into itself (firmware/cmake/embed_starter.cmake), so the demo pad starts
with the files a pad has after FACTORY YES.

Run it after changing anything in sd-card/:

    python3 tests/make_starter.py

selftest.py fails while starter.json and sd-card/ differ.
"""

import base64
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
CONFIGURATOR = os.path.dirname(HERE)
REPO = os.path.dirname(CONFIGURATOR)
STARTER_DIR = os.path.join(REPO, "sd-card")
OUT = os.path.join(CONFIGURATOR, "hp", "webui", "starter.json")


def starter_files():
    """{"/path/on/the/pad": bytes} for every file in sd-card/."""
    files = {}
    for root, dirs, names in os.walk(STARTER_DIR):
        dirs.sort()
        for name in sorted(names):
            full = os.path.join(root, name)
            rel = os.path.relpath(full, STARTER_DIR).replace(os.sep, "/")
            with open(full, "rb") as f:
                files["/" + rel] = f.read()
    return files


def starter_json():
    """The text of starter.json: one file a line, so a diff shows which changed."""
    files = starter_files()
    lines = ['  %s: %s' % (json.dumps(path), json.dumps(base64.b64encode(data).decode("ascii")))
             for path, data in sorted(files.items())]
    return ('{"about": "sd-card/ for the demo pad; made by configurator/tests/make_starter.py",\n'
            ' "files": {\n' + ",\n".join(lines) + "\n }}\n")


def main():
    text = starter_json()
    with open(OUT, "w", encoding="ascii", newline="\n") as f:
        f.write(text)
    print("wrote %s: %d files, %d bytes" % (os.path.relpath(OUT, REPO), len(starter_files()), len(text)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
