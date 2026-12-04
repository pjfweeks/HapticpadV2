# HapticPad Configurator

![HapticPad Configurator](../docs/images/configurator.png)

Configures everything on the pad — profiles, macros, icons, LED and wheel
settings — over the USB cable. The files live in the pad's own flash; the
firmware does the reading and writing on its behalf.

## Running it

The easiest way: open **https://pjfweeks.github.io/HapticpadV2/** in Chrome
or Edge and click **Connect your HapticPad**. Nothing to install; see
[The browser version](#the-browser-version).

No pad yet? Click **Try the demo**, or open
https://pjfweeks.github.io/HapticpadV2/?demo, in any browser: see
[The demo pad](#the-demo-pad).

Or run it locally, for Firefox, Safari or working offline:

```bash
python3 hapticpad.py
```

That is the whole installation. It runs on the Python that ships with macOS
and opens its interface in your browser.

| Option | Effect |
| --- | --- |
| `--no-browser` | start the server without opening a browser |
| `--port N` | listen on a fixed port instead of a free one |

Two optional packages, neither required:

```bash
python3 -m pip install --user -r requirements.txt
```

On Arch, recent Debian/Ubuntu and Fedora, `pip install --user` is refused
("externally-managed-environment"); use the distro package instead, e.g.
`sudo pacman -S python-pillow python-pyserial` on Arch or
`sudo apt install python3-pil python3-serial` on Debian/Ubuntu.

- **pyserial** — needed on Windows. On macOS and Linux the app opens the
  serial device directly.
- **Pillow** — lets the icon importer read JPEG and GIF. PNG and BMP work
  without it, through a decoder built on `zlib`.

## Why it runs in a browser

The first version used tkinter, which looked like the obvious zero-dependency
choice. It is not one on macOS: `/usr/bin/python3` is bound to Tk 8.5.9, a
2010 build Apple has deprecated, and on macOS 11 and later it frequently fails
to paint a window at all — the background appears and no child widget is ever
drawn. There is no other Tk on a stock machine.

Serving the interface to the browser keeps the original promise (nothing to
install) while handing the rendering to something that works. Everything below
the presentation layer is unchanged.

Nothing leaves the machine: the server binds loopback only, and every API call
must carry a token minted at startup and injected into the page. That token is
what stops a web page you happen to have open from driving your keyboard — a
custom header forces a CORS preflight, which the browser will not send
cross-origin.

## Using it

The page is a drawing of your pad. Click a key, the wheel or the light ring,
and the panel beside it shows that part's settings and nothing else. There is
no Save button: every change is written to the pad a moment after you make it,
and the indicator at the top says when it has been. The pad is found and
connected by itself when you plug it in. Hovering over a part of the drawing
outlines it and names it. A tips card under the pad says the same: the first
time, it stays until you dismiss it; after that it shows for 3.5 seconds each
time the configurator opens, while the clickable parts pulse twice, then fades
(**Pad settings → Tools** can bring the lasting version back).

The few things the page remembers between launches (whether you have seen the
tips, the screen colour) are kept in `~/.config/hapticpad/configurator.json`,
or `%APPDATA%\hapticpad\configurator.json` on Windows, rather than in the
browser, because the browser forgets them when the server's port changes.

**Profiles** — the profile's name sits above the pad, with arrows either side
that step through the profiles the way the pad's PREV and NEXT do. The `2 / 6`
counter beside the name opens a list of every profile on the pad, with a
search box, to jump straight to one. Drag a profile in that list to change the
order PREV and NEXT go through them in; it is kept on the pad in `/profiles/order.cfg`.
Choosing a profile also makes it the active one on the pad, so what you edit is
what the pad is doing. It works the other way too: change the profile on the
pad, with its own buttons or menu, and the page switches to it within about a
second, saving any edits to the old one first. Rename a profile by typing over its name above the pad;
the `⋯` menu beside it makes a new one, duplicates or deletes it. The pad holds up to 32.

**New profile** starts from a blank profile, a copy of the current one, or one
of 37 presets (`hp/webui/presets.json`), in tabs: Media, Office, Calls & chat,
Creative, Developer and System. Those that work the same on any computer:
Media, Web video, Presenter, Reading, Data entry, Gmail, Photoshop tools,
Figma tools, Video editing, Lightroom culling, Blender, Terminal & tmux, Vim
and Free keys (F13–F18). Those that come in Mac and Windows/Linux versions:
Browser, Editing, Formatting, Zoom, Teams, Google Meet, Slack, Discord, VS
Code and Screenshots, plus window management for Windows, Mac and GNOME. The
chips filter them by computer; the ones for this computer are on to begin
with. Each preset is
shown as the pad will draw it, and is added as an ordinary profile, its
icons written to the pad as for any library icon.

**PREV and NEXT** — clicking either of the two small buttons above the wheel
explains what they do on the pad: tap for the previous or next profile, hold
for the profile list, both together for the settings menu, with the two
screens they open drawn as the pad draws them.

**Keys** — a key's settings are on two tabs, **Action** and **Icon & label**.
Click a step to type its shortcut, e.g. `ctrl+shift+t`: names the pad knows
are suggested as you type (Tab or Enter takes one), and the shortcut is
checked against the pad's own rules before it is saved, so a typo can't
become a key that does nothing. Or press the red ● beside it and press the
shortcut on your keyboard; typing is the way for combinations your system
keeps for itself, like Alt+Tab or the Windows key. Either way it is shown as
key caps. **+ Add a step** builds a macro of up to eight steps, each with the
wait after it on the same line; five fit before the list scrolls. Media
keys, mouse clicks and typed text are also under **Media, mouse or text…**.
The wheel's own two shortcuts are typed or recorded the same way. **Try it** makes the pad send the key's action right now.

The screen in the drawing is a pixel-accurate preview, rendered by the
firmware's own font and layout code, so a label too long for its cell looks
too long here too.

**Icons** — the [Pixelarticons](https://github.com/halfmage/pixelarticons) set
(MIT licence), drawn on the same 24×24 pixel grid as the pad's icons, so it
converts exactly. Choosing one writes it to the pad as `px-<name>.bin`. Icons
already on the pad are listed first. To use your own image, drop it onto a key
or use the upload tile: the converter works out whether the shape is the
opaque part of the artwork or a dark glyph on a light background, and says so
when the conversion produced nothing.

**Wheel** — what turning does (a preset, or your own two shortcuts), how it
feels (off, smooth or clicky), clicks per turn and click strength. Because the
profile is the active one, the wheel picks up a change as soon as it is saved.

**Light ring** — either the pad's default lighting, or the profile's own
effect, colours and brightness.

**Pad settings** (top right) — five tabs. **Screen**: brightness and sleep,
rotation, the colour of the screen in the drawing (white, blue or yellow, to
match your panel; remembered on this computer only). **Wheel**: the defaults
and direction. **Light**: the default lighting. **Sound**: the volume of the
motor's startup chime, off by default, and which of the ten plays, with a Play
button to hear it. **Tools**: the device log level, live diagnostics (FOC loop rate, wheel position, HID
queue depth, dropped reports, the device log and a box for typing protocol
commands), Back up the pad and Restore from a backup (every file as one zip;
a restore makes the pad match the zip exactly), restart, Kitty mode and
firmware update mode.

**Kitty mode** shows `cat.gif` (128×64) on the pad and plays `cat.rtttl`
through the motor for 30 seconds, or until you press a key or turn the
wheel. Both files live in `hp/webui/`. The first press copies them to the
pad's `/kitty` folder, which takes about a second; after that it starts
straight away unless the files change.

## Testing it without a pad

```bash
python3 selftest.py
```

Checks the profile round trip, the icon converter, the OLED preview and the
web API including the token enforcement. No hardware needed.

The browser version's code has its own tests, run with Node 18 or later:

```bash
node --test tests/*.test.mjs
```

## The browser version

The same page also runs without Python, as plain files in Chrome or Edge: it
then talks to the pad itself over Web Serial, so a new owner installs
nothing. It knows which it is from the token `hapticpad.py` writes into the
page; left as the placeholder, the page loads `hp/webui/local.js`, its own
backend, which answers the same 31 calls as `hp/webserver.py`. The first time,
**Connect your HapticPad** opens the browser's chooser; after that it
connects by itself. Firefox and Safari have no Web Serial, so this Python
version stays for them and for working offline.

To try it, close the Python configurator (one program at a time on the pad),
serve the folder on `localhost` (Web Serial needs a secure page, and
`localhost` is one) and open it:

```bash
python3 -m http.server 8766 --bind 127.0.0.1 -d hp/webui
# then open http://127.0.0.1:8766/ in Chrome or Edge
```

`serial-test.html` in the same folder exercises the serial protocol alone.

### The demo pad

**Try the demo** connects the page to a pretend pad, so anyone can see how
the configurator works before they have one. It needs no Web Serial, so it
works in Firefox and Safari too, and `?demo` on the page's address opens it
straight away. Only the page served as plain files offers it, not
`hapticpad.py`.

The pretend pad is `hp/webui/demo.js`. It answers the pad's serial protocol
from files held in memory, so the rest of the page, `local.js` included, runs
just as it does with a real pad. It starts with the starter set, as a pad does
after `FACTORY YES`: `hp/webui/starter.json` is `sd-card/` packed by
`tests/make_starter.py`, and `selftest.py` fails until it is re-run after a
change to `sd-card/`. Its changes last until the page is reloaded.

It has no motor, screen or keyboard, so Try it shows what a pad would send in
the demo bar instead of typing it. The chime preview, Restart, Kitty mode and
Firmware update mode are not offered, and `IMPORT` and `EXPORT` answer
`no SD card`. Its `TEST` takes any action: the page checks actions before it
sends them, so only the raw command box can send one a pad would refuse.

The published copy at https://pjfweeks.github.io/HapticpadV2/ is deployed by
`.github/workflows/pages.yml` on every push to `main` that changes `hp/webui/`,
and on every release, provided the `github-pages` environment allows `v*` tags
to deploy (by default it allows only `main`; otherwise run
`gh workflow run pages --ref main` after publishing a release). The workflow also writes `latest.json` beside the page,
naming the newest release and its UF2. When a pad with older firmware
connects, the page says so and offers the download, at the top of Pad
settings.

## Two versions, one page

| Use | When |
| --- | --- |
| https://pjfweeks.github.io/HapticpadV2/ | Chrome or Edge, nothing to install: almost everyone |
| `python3 hapticpad.py` | Firefox or Safari, working offline, or developing |

Both serve the same files in `hp/webui/`; only the backend differs: Python
behind HTTP (`hp/webserver.py` and the modules it uses), or JavaScript in the
page (`hp/webui/local.js` and its modules). So a change to how something
*looks* is made once, and a change to what the configurator *does* (how a
profile is read or written, how an icon is converted, the preview, backups,
Kitty mode) is made in both.

`tests/fixtures/expected.json` keeps them in step. It records what the Python
version makes of a fixed set of inputs: the starter profiles plus an awkward
hand-written one (`tests/fixtures/edge.txt`), a few icons, Kitty mode's
files and a backup. `selftest.py` checks the Python version against it, and
`node --test` checks the browser version against the same file, so changing
only one version fails the other's tests. After changing behaviour on purpose
in both:

```bash
python3 tests/make_fixtures.py   # re-record, then read the diff before committing
python3 selftest.py
node --test tests/*.test.mjs
```

`browser.test.mjs` also opens the page in headless Chrome or Chromium
(`$CHROME`, else whichever is installed; skipped without one) to cover what
Node cannot: the page loading as plain files, and the browser's own image
decoding. GitHub Actions runs everything, with Chrome and on the Mac's own
Python, on every push that touches the configurator.

## Talking to the pad without any of this

The protocol is plain text, so a terminal is enough:

```bash
screen /dev/cu.usbmodem* 115200
```

`INFO`, `STATUS`, `PROFILES`, `SET led_brightness 200`, `TEST CTRL+C`. The full
command list is at the top of `../firmware/src/cdc_protocol.h`.

## Layout

| File | Role |
| --- | --- |
| `hapticpad.py` | launcher |
| `hp/webserver.py` | local HTTP server and JSON API |
| `hp/webui/` | the interface: `index.html`, `app.css`, `app.js` |
| `hp/webui/pixelarticons.json` | the Pixelarticons icon paths ([licence](hp/webui/pixelarticons-LICENSE.txt)) |
| `hp/webui/presets.json` | the preset profiles New profile offers |
| `hp/transport.py` | port discovery; pyserial or a raw termios fallback |
| `hp/protocol.py` | the request/response client |
| `hp/profiles.py` | profile files, parsed the way the firmware parses them |
| `hp/images.py` | PNG/BMP decoding and 24×24 monochrome conversion |
| `hp/preview.py` | renders the OLED screen |
| `hp/font5x7.py` | the firmware's font, generated from `src/font5x7.h` |
| `hp/font3x5.py` | the small key-label font, as `src/font3x5.h` |
| `selftest.py` | offline checks |
| `hp/webui/local.js` | the browser version's backend: `webserver.py`'s calls, in the page |
| `hp/webui/serial.js` | the serial protocol over Web Serial (`transport.py` and `protocol.py`) |
| `hp/webui/profiles.js`, `icons.js`, `preview.js`, `font5x7.js`, `font3x5.js` | ports of `profiles.py`, `images.py`, `preview.py`, `font5x7.py`, `font3x5.py` |
| `hp/webui/gif.js`, `song.js`, `kitty.js`, `backup.js` | ports of `gif.py`, `song.py`, `kitty.py`, `backup.py` |
| `hp/webui/cat.gif`, `cat.rtttl` | Kitty mode's animation and tune, served to both versions |
| `hp/webui/serial-test.html` | a page that exercises `serial.js` against a pad |
| `hp/webui/demo.js`, `starter.json` | the demo pad, and the starter set it starts with (`tests/make_starter.py` makes it) |
| `tests/` | Node tests for the browser version |
| `tests/fixtures/` | recorded results both versions are tested against; `tests/make_fixtures.py` re-records them |
