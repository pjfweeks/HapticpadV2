#!/usr/bin/env python3
"""Checks the parts of the configurator that do not need a pad attached.

    python3 selftest.py

Covers the profile round trip, the icon converter, the OLED preview and the
web server's API, including the token check that keeps other pages on your
machine from driving the pad.  Run it after touching anything under hp/.
"""

import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from hp import font3x5, images, preview, profiles

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))

failures = []


def check(name, condition, detail=""):
    print("%-46s %s" % (name, "ok" if condition else "FAIL"))
    if not condition:
        failures.append("%s %s" % (name, detail))


STARTER = os.path.join(REPO, "sd-card", "profiles")


def test_profile_roundtrip():
    paths = sorted(glob.glob(os.path.join(STARTER, "*.txt")))
    check("starter profiles found (%d)" % len(paths), len(paths) > 0)
    for path in paths:
        name = os.path.basename(path)
        original = profiles.parse(open(path).read(), name)
        reparsed = profiles.parse(profiles.serialize(original), name)

        same = (original.name == reparsed.name
                and original.wheel == reparsed.wheel
                and original.wheel_func == reparsed.wheel_func
                and original.led_primary == reparsed.led_primary
                and all(a.label == b.label and a.icon == b.icon
                        and a.action_text() == b.action_text()
                        for a, b in zip(original.buttons, reparsed.buttons))
                and profiles.serialize(original) == profiles.serialize(reparsed))
        check("profile round trip: %s" % name, same)


def test_starter_set():
    """Everything a starter profile refers to must ship with it."""
    missing = []
    for path in sorted(glob.glob(os.path.join(STARTER, "*.txt"))):
        name = os.path.basename(path)
        for button in profiles.parse(open(path).read(), name).buttons:
            if button.icon and not os.path.exists(os.path.join(STARTER, "icons", button.icon)):
                missing.append("%s: %s" % (name, button.icon))
    check("every icon a starter profile names exists", not missing, "; ".join(missing))

    order = os.path.join(STARTER, "order.cfg")
    if os.path.exists(order):
        names = [l.strip() for l in open(order) if l.strip() and not l.startswith("#")]
        unknown = [n for n in names if not os.path.exists(os.path.join(STARTER, n))]
        check("order.cfg names only real profiles", not unknown, ", ".join(unknown))


def test_led_overrides():
    """A profile may take over any part of the ring, or none of it."""
    blank = profiles.parse("name=Plain\n", "plain.txt")
    check("a profile with no LED keys inherits everything",
          not any(blank.led_overrides().values()))

    # `color` is the key the old firmware and hand-written files use.
    legacy = profiles.parse("name=Old\ncolor=0x00FF00\n", "old.txt")
    check("legacy color= still means the primary colour",
          legacy.led_primary == "0x00FF00" and legacy.led_overrides()["primary"])

    full = profiles.parse(
        "name=Full\nled_mode=bands\nled_primary=#FF0000\n"
        "led_secondary=#0000FF\nled_brightness=200\n", "full.txt")
    check("a profile can take over the whole ring",
          all(full.led_overrides().values()))

    again = profiles.parse(profiles.serialize(full), "full.txt")
    check("LED settings survive a round trip",
          (again.led_mode, again.led_primary, again.led_secondary, again.led_brightness)
          == ("bands", "#FF0000", "#0000FF", "200"),
          repr((again.led_mode, again.led_primary, again.led_secondary, again.led_brightness)))

    partial = profiles.parse("name=Half\nled_mode=solid\n", "half.txt")
    written = profiles.serialize(partial)
    check("an unset LED field is not written out",
          "led_mode=solid" in written and "led_primary" not in written)

    bad = profiles.parse("name=Bad\nled_mode=nonsense\n", "bad.txt")
    check("an unknown LED mode is kept for the firmware to reject",
          bad.led_mode == "nonsense")


def test_step_parsing():
    cases = [
        ("CTRL+P,500;ENTER", [("CTRL+P", 500), ("ENTER", 0)]),
        ("CTRL+C", [("CTRL+C", 0)]),
        ("TEXT:hello, world", [("TEXT:hello, world", 0)]),
        ("SHIFT+F12,10", [("SHIFT+F12", 10)]),
        ("HOLD:CTRL;A;RELEASE", [("HOLD:CTRL", 0), ("A", 0), ("RELEASE", 0)]),
        # As the firmware reads them since 2.1.1: a comma starts the delay
        # only when a number follows, spaces are trimmed, delays are decimal.
        ("CTRL+,", [("CTRL+,", 0)]),
        ("CTRL+,,100", [("CTRL+,", 100)]),
        (" A , 20 ;;B", [("A", 20), ("B", 0)]),
        ("CTRL+P,010", [("CTRL+P", 10)]),
    ]
    for text, expected in cases:
        steps = profiles.parse_steps(text)
        got = [(s.action, s.delay) for s in steps]
        check("steps: %s" % text, got == expected, "got %r" % (got,))

    # A typed text's wait is a WAIT step of its own in the file: the pad
    # never splits TEXT at a comma, so "TEXT:x,100" types "x,100".
    def pad_split(text):
        """The segments the firmware's parse_steps() reads, as (action, delay)."""
        out = []
        for seg in text.split(";"):
            seg = seg.strip()
            if not seg:
                continue
            delay = 0
            if not seg.upper().startswith("TEXT:"):
                head, sep, tail = seg.rpartition(",")
                if sep and tail.strip().isdigit():
                    seg, delay = head.strip(), int(tail)
            out.append((seg, delay))
        return out

    button = profiles.Button()
    button.steps = [profiles.Step("TEXT:me@x.com, thanks", 100), profiles.Step("ENTER", 0)]
    written = button.action_text()
    check("a wait after typed text is written as a WAIT step",
          written == "TEXT:me@x.com, thanks;WAIT,100;ENTER", "wrote %r" % written)
    check("...which the pad types without the wait",
          pad_split(written) == [("TEXT:me@x.com, thanks", 0), ("WAIT", 100), ("ENTER", 0)],
          "pad reads %r" % (pad_split(written),))
    check("...and reads back as the text's own wait",
          [(s.action, s.delay) for s in profiles.parse_steps(written)] ==
          [("TEXT:me@x.com, thanks", 100), ("ENTER", 0)])

    # The pad skips a step it can't read without counting it, then runs the
    # first eight it accepts: a save keeps every step for it to choose from.
    long_key = "NOPE;A;B;C;D;E;F;G;H"
    button.set_action_text(long_key)
    check("a key with more than %d steps keeps them all" % profiles.MAX_STEPS,
          button.action_text() == long_key, "wrote %r" % button.action_text())


def test_icons():
    sources = sorted(glob.glob(os.path.join(REPO, "assets", "icons-png", "*.png")))
    check("icon sources found (%d)" % len(sources), len(sources) > 0)

    blank = []
    for path in sources:
        data, _mode = images.to_icon(images.load_image(path))
        if len(data) != images.ICON_BYTES:
            blank.append(os.path.basename(path) + " (wrong size)")
        elif images.icon_coverage(data) < 0.01:
            blank.append(os.path.basename(path))
    check("%d icons convert to something visible" % len(sources),
          not blank, "blank: %s" % ", ".join(blank))

    on_card = sorted(glob.glob(os.path.join(REPO, "sd-card", "profiles", "icons", "*.bin")))
    check("starter icons found (%d)" % len(on_card), len(on_card) > 0)
    empty = [os.path.basename(p) for p in on_card
             if len(open(p, "rb").read()) != images.ICON_BYTES
             or images.icon_coverage(open(p, "rb").read()) < 0.01]
    check("%d icons on the card are the right size and not blank" % len(on_card),
          not empty, "bad: %s" % ", ".join(empty))


def test_preview():
    path = os.path.join(REPO, "sd-card", "profiles", "excel.txt")
    check("preview profile present", os.path.exists(path))
    if not os.path.exists(path):
        return
    profile = profiles.parse(open(path).read(), "excel.txt")

    icon_data = {}
    for button in profile.buttons:
        if not button.icon:
            continue
        source = os.path.join(REPO, "sd-card", "profiles", "icons", button.icon)
        if os.path.exists(source):
            icon_data[button.icon] = open(source, "rb").read()

    canvas = preview.render_profile(profile, icon_data, 0, 2)
    lit = sum(sum(1 for v in row if v) for row in canvas.rows)
    check("preview renders %d lit pixels" % lit,
          preview.WIDTH * 8 < lit < preview.WIDTH * preview.HEIGHT)


def test_small_font():
    """The firmware's 3x5 label font is the one the preview draws."""
    import re
    header = open(os.path.join(REPO, "firmware", "src", "font3x5.h")).read()
    table = header[header.index("hp_font3x5["):]
    data = bytes(int(v, 16) for v in re.findall(r"0x([0-9a-f]{2})", table[:table.index("};")]))
    latin1 = re.search(r'HP_FONT3X5_LATIN1 "([^"]*)"', header).group(1)
    check("3x5 font matches firmware/src/font3x5.h",
          data == font3x5.FONT and latin1 == font3x5.LATIN1)


def test_chime_command():
    from hp.protocol import chime_command, BOOT_CHIMES
    check("ten startup chimes, wake sixth", len(BOOT_CHIMES) == 10 and BOOT_CHIMES[5] == "wake")
    check("chime preview command", chime_command("Wake", 89) == "TONE CHIME wake 89")
    for bad in (("nyan", 50), ("next", 50), ("wake", 0), ("wake", 101), ("wake", "loud")):
        try:
            chime_command(*bad)
            check("chime %r rejected" % (bad,), False)
        except ValueError:
            pass
    check("bad chime requests rejected", True)


def test_active_file():
    from hp.webserver import active_file

    class Fake(object):
        def __init__(self, rows): self.rows = rows
        def profiles(self): return self.rows

    check("active profile found for the page to follow",
          active_file(Fake([(0, "a.txt", False), (1, "b.txt", True)])) == "b.txt")
    check("no active profile reported as None", active_file(Fake([(0, "a.txt", False)])) is None)


def test_kitty():
    import struct
    from hp import gif, kitty
    check("kitty assets present", os.path.exists(kitty.GIF_PATH))
    if not os.path.exists(kitty.GIF_PATH):
        return
    frames = gif.decode(open(kitty.GIF_PATH, "rb").read())
    check("cat.gif decodes", len(frames) >= 1 and all(d > 0 for _, d in frames))
    files = kitty.build(*kitty.load_assets())
    n = files["anim.bin"][5]
    check("kitty frames are full screens", n == min(len(frames), kitty.MAX_FRAMES)
          and all(len(files["f%d.bin" % i]) == 1024 for i in range(n)))
    count = struct.unpack("<H", files["tune.bin"][4:6])[0]
    check("kitty tune fits the firmware", files["tune.bin"][:4] == b"HPTU"
          and 0 < count <= kitty.MAX_NOTES and len(files["tune.bin"]) == 8 + 4 * count)
    check("kitty build is repeatable", kitty.build(*kitty.load_assets())["anim.bin"] == files["anim.bin"])


def test_backup_zip():
    import io, zipfile
    from hp import backup

    def make(entries):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            for name, data in entries:
                zf.writestr(name, data)
        return buf.getvalue()

    good = make([("config.txt", b"x=1\n"), ("profiles/a.txt", b"name=A\n"),
                 ("profiles/icons/a.bin", b"\0" * 72), ("__MACOSX/._a.txt", b"junk")])
    files = backup.read_zip(good)
    check("backup paths map onto the pad",
          sorted(files) == ["/config.txt", "/profiles/a.txt", "/profiles/icons/a.bin"])
    for label, entries in (("a path escaping the pad", [("config.txt", b""), ("../x.txt", b"")]),
                           ("a file too big for the pad", [("config.txt", b""), ("big.bin", b"\0" * 5000)]),
                           ("a zip with no config.txt", [("profiles/a.txt", b"")])):
        try:
            backup.read_zip(make(entries))
            check("backup refuses " + label, False)
        except backup.BackupError:
            check("backup refuses " + label, True)
    try:
        backup.read_zip(b"not a zip")
        check("backup refuses a non-zip", False)
    except backup.BackupError:
        check("backup refuses a non-zip", True)


def test_fixtures():
    """The Python version against tests/fixtures/expected.json, which the
    browser version's tests read too: if either changes on its own, one of
    them fails."""
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "tests"))
    import make_fixtures
    with open(make_fixtures.EXPECTED, encoding="utf-8") as fh:
        expected = json.load(fh)
    actual = json.loads(json.dumps(make_fixtures.build()))
    hint = "if this change is intended, update the browser version too, then run python3 tests/make_fixtures.py"
    for section in sorted(expected):
        if section.startswith("_"):
            continue
        ok = actual.get(section) == expected[section]
        if not ok and isinstance(expected[section], dict):
            differ = sorted(k for k in set(expected[section]) | set(actual.get(section, {}))
                            if expected[section].get(k) != actual.get(section, {}).get(k))
            hint_here = "%s differ: %s; %s" % (section, ", ".join(differ[:5]), hint)
        else:
            hint_here = hint
        check("fixtures: %s as recorded" % section, ok, hint_here)


def test_webserver():
    """Starts the real server and exercises the endpoints that need no pad.

    This replaced a Tk contrast check: the interface moved to the browser
    because macOS's Tk 8.5.9 could not paint a window at all.
    """
    import base64
    import json
    import re
    import tempfile
    import threading
    import urllib.error
    import urllib.request

    from hp import webserver

    server = webserver.Server(("127.0.0.1", 0), tempfile.mkdtemp(prefix="hapticpad-test-"))
    base = "http://127.0.0.1:%d" % server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    def request(path, payload=None, token=None):
        req = urllib.request.Request(base + path)
        if token:
            req.add_header("X-HapticPad-Token", token)
        if payload is not None:
            req.add_header("Content-Type", "application/json")
            req.data = json.dumps(payload).encode()
        try:
            with urllib.request.urlopen(req, timeout=10) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as exc:
            return exc.code, exc.read()

    try:
        status, body = request("/")
        page = body.decode()
        check("web UI is served", status == 200 and "<title>HapticPad v" in page)

        match = re.search(r'window\.HP_TOKEN = "([^"]+)"', page)
        token = match.group(1) if match else ""
        check("a real token is injected", bool(token) and token != "__TOKEN__")

        check("stylesheet and script are served",
              request("/app.css")[0] == 200 and request("/app.js")[0] == 200)

        status, body = request("/pixelarticons.json")
        library = json.loads(body) if status == 200 else {}
        check("the icon library is served", len(library) > 500 and "save" in library,
              "%d icons" % len(library))

        # The token is what stops a random web page from driving the pad.
        check("API refuses a missing token", request("/api/ports")[0] == 403)
        check("API refuses a wrong token", request("/api/ports", token="wrong")[0] == 403)
        check("API accepts the real token", request("/api/ports", token=token)[0] == 200)

        # Interface preferences survive a restart on a new port: they live in a
        # file, written here to a throwaway directory.
        saved_appdata = os.environ.get("APPDATA")
        os.environ["APPDATA"] = tempfile.mkdtemp(prefix="hapticpad-prefs-")
        try:
            request("/api/prefs", {"tipsDismissed": "1", "screenColour": "blue", "bogus": "x"}, token)
            status, body = request("/api/prefs", token=token)
            prefs = json.loads(body).get("prefs", {})
            check("interface preferences are kept",
                  status == 200 and prefs == {"tipsDismissed": "1", "screenColour": "blue"}, str(prefs))
            request("/api/prefs", {"tipsDismissed": None}, token)
            prefs = json.loads(request("/api/prefs", token=token)[1]).get("prefs", {})
            check("a preference can be cleared", prefs == {"screenColour": "blue"}, str(prefs))
        finally:
            if saved_appdata is None:
                os.environ.pop("APPDATA", None)
            else:
                os.environ["APPDATA"] = saved_appdata

        status, body = request("/api/vocabulary", token=token)
        vocabulary = json.loads(body)
        check("vocabulary matches the firmware",
              vocabulary["buttons"] == profiles.BUTTON_COUNT
              and vocabulary["max_steps"] == profiles.MAX_STEPS)

        path = os.path.join(REPO, "sd-card", "profiles", "excel.txt")
        parsed = profiles.parse(open(path).read(), "excel.txt")
        status, body = request("/api/preview",
                               {"profile": webserver.profile_to_json(parsed),
                                "index": 0, "total": 1}, token)
        rows = json.loads(body).get("rows", [])
        lit = sum(row.count("1") for row in rows)
        check("preview renders over the API", status == 200 and len(rows) == 64 and lit > 500,
              "rows=%d lit=%d" % (len(rows), lit))

        sources = sorted(glob.glob(os.path.join(REPO, "assets", "icons-png", "*.png")))
        check("an icon to convert over the API", bool(sources))
        if sources:
            with open(sources[0], "rb") as handle:
                encoded = base64.b64encode(handle.read()).decode()
            status, body = request("/api/icon/convert",
                                   {"image": encoded, "mode": "auto", "threshold": 128}, token)
            converted = json.loads(body)
            check("icon converts over the API",
                  status == 200 and len(base64.b64decode(converted["data"])) == images.ICON_BYTES
                  and converted["coverage"] > 0.01)

        status, body = request("/api/profiles", token=token)
        check("a device call with no pad fails cleanly",
              status == 400 and "not connected" in json.loads(body)["error"])
    finally:
        server.shutdown()
        server.server_close()


def test_wheel_presets_match_firmware():
    """Every wheel_func the pad knows is one the configurator knows, with the
    same two actions, and the other way round."""
    import re
    src = open(os.path.join(REPO, "firmware", "src", "profile.c")).read()
    table = src[src.index("static bool wheel_preset("):]
    table = table[:table.index("};")]
    pad = {m.group(1): (m.group(2), m.group(3))
           for m in re.finditer(r'\{\s*"(\w+)",\s*"([^"]*)",\s*"([^"]*)"\s*\}', table)}
    check("wheel presets: read from profile.c", len(pad) >= 10, "found %d" % len(pad))
    ours = dict((k, v) for k, v in profiles.WHEEL_FUNCS.items() if k != "custom")
    for name, alias_of in profiles.WHEEL_FUNC_ALIASES.items():
        ours[name] = ours[alias_of]
    check("wheel presets: same names as the pad", set(pad) == set(ours),
          "pad only %s, configurator only %s" % (sorted(set(pad) - set(ours)), sorted(set(ours) - set(pad))))
    differ = [n for n in pad if n in ours and pad[n] != ours[n]]
    check("wheel presets: same actions as the pad", not differ, "%s" % differ)
    p = profiles.parse("wheel_func=ARROW_H\n")
    check("wheel presets: arrow_h reads as timeline", p.wheel_func == "timeline", p.wheel_func)


def test_versions_agree():
    """The firmware, the Python package and the page all name one version:
    the page's is typed into index.html, and was once missed."""
    import re
    import hp
    board = open(os.path.join(REPO, "firmware", "src", "board.h")).read()
    fw = re.search(r'#define\s+HP_FW_VERSION\s+"([^"]+)"', board)
    fw = fw.group(1) if fw else None
    page = open(os.path.join(REPO, "configurator", "hp", "webui", "index.html")).read()
    shown = set(re.findall(r"HapticPad v(\d+\.\d+\.\d+)</title>", page) +
                re.findall(r'brand-version">v(\d+\.\d+\.\d+)<', page))
    # A configurator-only release (2.1.2, or 2.2.0, for the 2.1.1 firmware)
    # moves ahead of the firmware, never behind it.  Page and pad agree on
    # the protocol through PING's proto=, not through these numbers.
    split = lambda v: tuple(int(x) for x in v.split("."))
    check("version: hp.__version__ is the firmware's, or later",
          fw is not None and split(hp.__version__) >= split(fw),
          "%s vs firmware %s" % (hp.__version__, fw))
    check("version: index.html matches hp.__version__", shown == {hp.__version__},
          "page shows %s" % sorted(shown))
    demo = open(os.path.join(REPO, "configurator", "hp", "webui", "demo.js")).read()
    pretends = re.search(r'DEMO_FIRMWARE\s*=\s*"([^"]+)"', demo)
    check("version: the demo pad pretends to be the firmware in board.h",
          pretends is not None and pretends.group(1) == fw,
          "demo.js says %s, board.h %s" % (pretends and pretends.group(1), fw))


def test_demo_starter():
    """The page's demo pad starts with sd-card/, packed into starter.json."""
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "tests"))
    import make_starter
    with open(make_starter.OUT, encoding="ascii") as f:
        current = f.read()
    check("demo pad: starter.json is sd-card/ as it is now",
          current == make_starter.starter_json(),
          "run python3 tests/make_starter.py")


def main():
    test_profile_roundtrip()
    test_starter_set()
    test_led_overrides()
    test_step_parsing()
    test_wheel_presets_match_firmware()
    test_versions_agree()
    test_demo_starter()
    test_icons()
    test_preview()
    test_small_font()
    test_chime_command()
    test_active_file()
    test_kitty()
    test_backup_zip()
    test_fixtures()
    test_webserver()

    print()
    if failures:
        print("%d check(s) failed:" % len(failures))
        for line in failures:
            print("  " + line)
        return 1
    print("all checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
