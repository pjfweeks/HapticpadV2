# Changelog

## 2.2.0

A configurator-only release: the pad's firmware stays at 2.1.1.

### Added

- **A demo pad in the web configurator.** **Try the demo**, or `?demo` on
  the page's address, connects the page to a pretend pad with the starter
  profiles, so the configurator can be tried without a HapticPad, in any
  browser. Everything can be changed; nothing reaches a real pad, and the
  changes last until the page is reloaded. Try it shows what a pad would
  send instead of typing it. Connecting a real pad ends the demo.

## 2.1.2

A configurator-only release: the pad's firmware stays at 2.1.1.

### Fixed

- **A wait after typed text is no longer typed.** The pad never splits a
  `TEXT:` step at a comma, so a text step's wait was saved as part of the
  text: "type my email, then Enter" typed `me@x.com,100`. Adding a step
  after typed text gave it a 100 ms wait, so this happened in ordinary use.
  A typed text's wait is now saved as a `WAIT` step of its own
  (`TEXT:me@x.com;WAIT,100;ENTER`) and read back as the text's wait. Adding
  a step after typed text no longer gives it one, and a wait set by hand
  counts as one of the key's 8 steps, as it does on the pad.

- **A semicolon can't be put into typed text.** The pad reads `;` as the
  start of the next step, so text with one was split in two. The Types box
  now refuses it, and text over 63 characters, and keeps what it had.

- **Try it runs a key as the pad does.** It sent every step: ones past the
  pad's eight, and ones the pad can't read and skips, such as an empty
  `TEXT:`. It now sends only the first eight steps the pad accepts, and
  says what it left out.

- **Steps past the eighth are kept.** Both configurators stopped reading a
  key at 8 steps, counting ones the pad skips, so saving a hand-written key
  could drop steps the pad runs. Every step is now kept for the pad to
  choose from, and the key's panel says when the pad runs only the first 8
  or skips steps it can't read.

- **The configurator reads `wheel_func=arrow_h` and `scroll_x`.** The pad
  accepts them as other names for `timeline` and `scroll_h`; the
  configurator showed such a profile's wheel as doing nothing. It now reads
  them as those presets, and `selftest.py` checks its presets against the
  firmware's table.

- **The configurator refuses an unfinished shortcut.** `CTRL+` was accepted
  and saved, and the pad (since 2.1.1) drops the step.

- **A step's wait can be set before the next step's action.** Leaving a
  new, still-empty step removed it, and the wait box with it, so the only
  way to set a wait was to fill in the following step first. An empty step
  now stays until its x is clicked; it is not written to the pad.

- **The configurator's clicks-per-turn sliders cover 1–200,** as the pad
  does. They stopped at 2–100, so a pad or profile set to 150 showed 100,
  and touching the slider wrote 100.

- **Labels stop at 10 characters in the configurator.** The pad's key cell
  fits 10; an 11th made the pad show 9 and two dots.

- **Try lets go of a HOLD.** Trying a key whose `HOLD` has no `RELEASE` left
  the key held on the computer; Try now lets go at the end, as the pad does
  when the key is pressed.

## 2.1.1

### Added

- **`GET <key>`** reads one setting (`+key<TAB>value`). It was documented
  but missing. `CONFIG`, which returns the whole `config.txt`, is now
  documented.

- **Profiles can be put in any order.** Drag them in the configurator's
  profile list. The order is kept on the pad in `/profiles/order.cfg`, which PREV and NEXT
  follow; profiles it doesn't list come after, alphabetically.

- **Shortcuts can be typed.** Clicking a key's step, or one of the wheel's
  own shortcuts, opens a box to type it in, with the pad's key names
  suggested as you type and the result checked against the pad's own rules
  before it is saved. Recording from the keyboard moves to a ● button
  beside it. Typing reaches combinations the system keeps for itself, like
  Alt+Tab, which a browser never sees.

- **25 more presets, in tabs.** Gmail, Video editing, Lightroom culling,
  Blender, Terminal & tmux and Vim for any computer; Zoom, Teams, Google
  Meet, Slack, Discord, VS Code, Formatting and Screenshots for Mac and for
  Windows/Linux; window management for Windows, Mac and GNOME. New profile
  sorts the 37 into Media, Office, Calls & chat, Creative, Developer and
  System, and filters them by Mac, Windows and Linux.

- **Preset profiles in the configurator.** New profile (in the `⋯` menu by
  the profile's name) starts from a blank profile, a copy, or one of twelve
  presets, each shown as the pad will draw it: Media, Web video, Presenter,
  Reading, Data entry, Photoshop tools, Figma tools and Free keys (F13–F18)
  work the same on any computer; Browser and Editing come in Mac and Windows
  versions. They live in `configurator/hp/webui/presets.json`.

- **The profile list is back, as in v1.** Hold NEXT or PREV to open a list
  of every profile by name; the wheel scrolls it, the highlighted one held
  in the middle, and NEXT or PREV switches to it. The settings menu's
  Profiles entry opens the same list, which now shows names, not files.

- **The configurator's serial protocol in the browser.** First step towards
  a configurator that runs from a web page in Chrome or Edge with nothing to
  install. `configurator/hp/webui/serial.js` speaks the pad's protocol over
  Web Serial, the same calls as `hp/protocol.py`, and reconnects on its own
  on a later visit; `serial-test.html` exercises it against a pad, and
  `configurator/tests/` tests it under Node with a simulated pad.
- **The whole configurator in the browser.** Served as plain files, the
  page now runs its own backend (`hp/webui/local.js`), the same 31 calls as
  the Python server, over Web Serial: profiles, icons, the screen preview,
  settings, chimes, Kitty mode, backup and restore. The first visit asks to
  pick the pad once (**Connect your HapticPad**); later visits connect by
  themselves. Served by `hapticpad.py` it behaves exactly as before. Tests
  under Node require the browser modules to give the Python version's
  results on the same inputs. Kitty mode's `cat.gif` and `cat.rtttl` moved
  into `hp/webui/` so both versions serve them.
- **One set of recorded results keeps both configurators in step.**
  `configurator/tests/fixtures/expected.json` records what the Python
  version makes of the starter profiles, an awkward hand-written profile,
  a few icons, Kitty mode and a backup. `selftest.py` checks the Python
  version against it and the Node tests check the browser version, so a
  change to only one fails the other's tests; `tests/make_fixtures.py`
  re-records it after an intended change. The Node tests no longer need
  Python.
- **The configurator is published at https://pjfweeks.github.io/HapticpadV2/.**
  Open it in Chrome or Edge, click Connect, done. GitHub Pages serves the
  page files from `configurator/hp/webui`, re-published on every change and
  every release. A pad with firmware older than the newest release gets a
  notice and a download link in Pad settings.
- **The browser version's tests run on GitHub.** The configurator workflow
  gains a job that runs `configurator/tests/` with Node 22, Python and
  Chrome, including a new test that opens the page in headless Chrome:
  the page loading as plain files, and imported images converting to
  Python's icons through the browser's own decoder.

### Changed

- **The configurator's profile controls sit by the name.** The dropdown in
  the top bar is gone: arrows either side of the profile's name step through
  profiles, the `2 / 6` counter beside it opens the searchable list, and the
  `⋯` menu adds New profile to Duplicate and Delete. Clicking PREV or NEXT in
  the drawing now explains what they do on the pad (tap, hold, both
  together), with the profile list and settings menu drawn as the pad draws
  them. Pad settings is split into Screen, Wheel, Light, Sound and Tools
  tabs, Tools taking over from Advanced. The side panel is wider, so the
  wheel's and the light ring's choices sit three to a row and the wheel's
  settings fit without scrolling.

- **The settings menu labels its keys.** A row along the top names what the
  keys above the screen do: key 3 is SELECT, or EDIT on a value and DONE
  while editing; key 2 is BACK, or CANCEL while editing, which puts the
  value back as it was. Key 1 no longer selects.

- **The v1 screen layout.** Three cells along the top and three along the
  bottom, each beside its key and divided by lines, with the profile name
  and the 2/6 counter in a strip between two lines across the middle; the
  header bar is gone. Icons are drawn at 16x16 next to their key, with the
  label between icon and strip in small 3x5 capitals (ten characters fit).
  An icon that fits in 16x16, as most do, is drawn pixel for pixel, a bigger
  one is shrunk by 2/3. Icon files are unchanged. The configurator's screen preview draws the same, in both
  versions.

- **Menu values match what they change.** Detents moves by one over
  1–200, as `SET` and the configurator allow, instead of by two over
  2–100. A value the profile overrides (now also Haptic and Detents) shows
  in brackets, and while it is edited the screen shows the pad-wide value
  being changed.

### Fixed

- **The wheel counts each click as it lands.** A turn was counted one
  click's width from wherever the last count happened, not where the clicks
  are, so the number in the menu (or a scroll) could change as soon as the
  wheel started moving, or a second after it had settled into the next
  click. Counts now follow the clicks themselves: one as the wheel drops
  into each click, in either direction.

- **Many clicks per turn no longer buzz.** At high counts each click was so
  steep that the wheel buzzed under a resting finger (at 100 per turn it
  rocked across 13 encoder steps at about 61 Hz). The click force is now
  lowered just enough above 60 clicks per turn: 1.2 V instead of 2.0 V at
  100, 0.6 V at 200. Below 60 nothing changes. The limit is `slope_max` in
  `TUNE`.

- **The pad's default clicks per turn is used.** A profile that doesn't set
  its own count got 24, not the Pad settings value. It now follows Pad
  settings, as the configurator already showed.

- **No pop-up after picking from the profile list.** Choosing a profile from
  the list (hold NEXT or PREV) no longer shows its name in a box over the
  screen: the name is already in the strip.

- **The boot chime starts as the splash screen ends.** The splash lasted a
  fixed 3 s, while the chime waited for the motor to align, which takes
  longer, so it came a while after the profile appeared. The splash now
  stays until the motor is ready (at least 3 s, at most 10 s) and the chime
  starts the moment it goes.

- **Shortcuts with letters no longer add Shift.** A letter in a key
  combination was read as a character to type, so a capital, as the
  configurator records them and the starter profiles and presets write
  them, added Shift: `CTRL+L` sent Ctrl+Shift+L, and `K` sent Shift+K. A
  letter now names its key in either case; Shift is only sent when `SHIFT`
  is written. Typed text (`TEXT:`) still types capitals.

- **A long `TEXT:` from TEST or the wheel no longer types forever.** Text
  longer than about 48 characters, sent by the configurator's test button,
  `TEST` or a wheel action, typed its first character over and over until
  the pad was unplugged. It now types once. The wheel no longer types such a
  text twice, and a `TEST` sent while one is still typing answers
  `ERR busy`.

- **HOLD holds.** The first key after `HOLD:CTRL` let go of Ctrl, so
  `HOLD:CTRL;C;V;RELEASE` typed "cv". Held keys and modifiers now stay down
  through every step until `RELEASE`, and whatever is still held when the
  key's last step is done is let go, so a missing `RELEASE` cannot leave Ctrl
  stuck. Switching profile stops a key that is still running and lets go of
  its held keys.

- **EXPORT and IMPORT report files they could not copy.** With the card
  pulled out, `EXPORT` answered `OK 0 files`, which looks like a finished
  backup. Both now answer `ERR` with the number copied and failed.

- **SET checks its values.** `contrast 256` wrapped to 0,
  `screensaver_sec 70000` to 4464, unreadable values silently became the
  default, and `haptic_strength nan` reached the motor. Values are now
  parsed strictly and range-checked; `SET` answers `ERR bad value for <key>`
  and a bad `config.txt` line is logged and skipped. `boot_chime` also takes
  a chime's name. A profile's `wheel_strength` is checked the same way
  (0.2–5.0); `inf` there made the motor command NaN, and an out-of-range
  value now leaves the pad-wide strength.

- **A bad upload gets one answer.** `WRITE` with bad base64 or more than
  4096 bytes ran the rest of the upload as commands, one `ERR` per line, and
  could deadlock a client. It now discards the data up to the `.` and
  answers once. A line longer than 511 characters was cut short and still
  stored, answered `OK`; it now fails the upload, and as a command it is
  answered `ERR` instead of being run cut short.

- **Paths are never silently changed.** `WRITE /a b.txt` wrote `/a`,
  `DELETE /my file.txt` would delete `/my`, and long names were cut short.
  A path with a space or longer than 63 characters is now refused.

- **Key combinations the pad cannot send are refused.** `A+B+C+D` sent
  A+B+C and `CTRL+` sent Ctrl alone; both are now errors. `TEST` and
  `PROFILE` name `MOUSE_BACK`, `MOUSE_FWD`, F13–F24 and punctuation keys
  instead of printing nothing or a hex code.

- **The settings menu's CANCEL undoes only the value being edited.** It put
  back every setting, undoing a `SET` or profile switch made over USB
  meanwhile, so the pad could start on a different profile from the one on
  screen.

- **The comma key works in combinations.** The last comma of a step was
  always read as the start of its delay, so `CTRL+,` (VS Code's settings,
  Cmd+, on a Mac), as the configurator records it, lost its comma. A comma
  now starts the delay only when a number follows it, as the configurator
  already read it. Spaces around a step and its delay are dropped, and a
  delay is read as a decimal number (`010` was 8).

- **The configurator's Try waits for long text.** Trying a key whose long
  `TEXT:` is followed by another step stopped with `ERR busy`; it now waits
  for the text to be typed, as the pad does.

- **The menu no longer cuts a long screensaver time.** A time over 15
  minutes set with `SET` dropped to 15 minutes on the first wheel click.

- **The default profile's cut icon.** `excel.txt` named `cut.bin`, which
  the starter set did not include.

## 2.1.0

Profiles and settings move from the SD card into the board's own flash,
which needs the **16 MB** RP2040-Plus. The card is optional; with one
fitted, the first boot copies it into flash.

### Added

- **Pixelarticons in the configurator.** About 700 free icons (MIT) drawn on
  the pad's own 24×24 grid, searchable and paged in the icon picker, and
  written to the card as `px-<name>.bin` the first time a key uses one. Your
  own images can be dropped straight onto a key.

- **Linux toolchain setup.** `firmware/tools/setup_linux.sh` does what
  `setup_macos.sh` does on x86_64 and aarch64 Linux, without root: system
  CMake/Ninja if present (else a venv, sidestepping PEP 668), the Linux ARM
  toolchain, and the Pico SDK. It also patches SDK 2.1.1's `pioasm`, which
  does not compile on GCC 15+ without `<cstdint>`.
- **`TUNE` and `SCOPE` serial commands.** `TUNE` changes the clicky-detent
  constants on the running device; `SCOPE` captures the FOC loop at up to
  4 kHz. See the serial protocol's "Tuning the wheel's feel".
- **Experimental `TONE` serial command.** Plays a sine through the motor's
  q axis, 20–2000 Hz at up to 2.8 V (1 s) or 2 V (5 s), as a test of whether
  the wheel can beep. See the serial protocol's "Tones (experimental)".
- **Experimental motor chimes.** With `sound_volume` above 0 the pad plays a
  startup chime when the motor is ready, one of ten chosen with
  `boot_chime`. Off by default. The configurator's Pad settings has a
  Sounds section for the volume and the startup chime, with a Play button
  to preview it.
- **Tunes through the motor.** `configurator/hp/song.py` plays RTTTL
  ringtones on the pad, one `TONE` per note:
  `python3 -m hp.song "name:d=8,o=5,b=150:c,e,g,2c6"`.
- **Kitty mode.** A button under the configurator's Advanced settings
  shows `cat.gif` on the pad's screen and plays `cat.rtttl` through the
  motor for 30 s, or until a key is pressed or the wheel turned. Built on a
  new `SHOW` serial command that loops an animation and tune from a folder
  on the card, and a plain-Python GIF decoder (`hp/gif.py`).
- **Printed case top for standard keycaps.** `Macro Pad - Printed Version -
  18.2mm Keys.STL` widens the six key holes from 18 × 17.1 mm (shaped for the
  included custom keycap) to 18.2 × 18.2 mm with 1 mm corners, so standard
  17.5 mm low-profile keycaps move freely. The switch centres are unchanged.
- **Bottom cover with a corner support.** `Macropad Bottom Cover - Corner
  Boss.STL` adds a boss under the curved corner, where the cover had no
  support and flexed; it stops 0.1 mm short of the key PCB.

### Changed

- **Profiles and settings live in flash.** A littlefs filesystem in the
  RP2040-Plus's own flash, 1 MB to 16 MB, replaces the SD card as the pad's
  storage; the 16 MB board is now required, and the build targets it. The
  card is optional: when fitted it is detected, for import and export in a
  later step. The pad checks the chip's size at start-up and will not use a
  smaller one, where a write would wrap round onto the firmware. Saves
  pause the motor loop for about 50 ms. `INFO` reports `storage`,
  `flash_free` and `flash_total`; `sd`, `sd_free` and `sd_total` now
  describe the optional card.
- **Back up and restore in the configurator.** Pad settings → Advanced has
  Back up the pad (every file as one zip) and Restore from a backup, which
  makes the pad match the zip exactly and reloads it without a restart
  (new `RELOAD` command). With no profiles, the pad's screen now says why:
  the 4 MB board, missing storage, or simply no profiles yet.
- **Docs for flash storage.** `docs/sd-card.md` is now `docs/storage.md`;
  the hardware list asks for the 16 MB RP2040-Plus and marks the SD reader
  optional, and the v1 migration guide explains checking the board.
- **Import, export and a built-in starter set.** A first boot on blank flash
  copies everything from the SD card if one is fitted, or unpacks the
  starter set (the repo's `sd-card/` folder, built into the firmware) if
  not. `IMPORT` and `EXPORT` copy every file between the card and flash,
  `FACTORY YES` goes back to the starter set, and `READ`/`LIST` take
  `sd:` paths to look at the card directly. FatFs now uses code page 437,
  which keeps 59 KB of Japanese conversion tables out of the firmware.
- **`STATUS` reports the longest motor-loop gap** (`loop_gap_max_us`, since
  the previous `STATUS`). Measured on the prototype: 0.1 ms idle, and
  40–55 ms for any flash write, from one settings save to a 49-file import.
- **The motor loop runs from RAM, at about 11 kHz.** SimpleFOC, the loop and
  the float routines it uses are placed in RAM by
  `firmware/memmap_hapticpad.ld`. From flash the loop ran at 6.4 to 8.7 kHz,
  depending on where the linker put things.
- **A simpler configurator.** The page is now a drawing of the pad: click a
  key, the wheel or the light ring and the side panel shows only that part's
  settings. Shortcuts are recorded by pressing them instead of typed; macros
  are built step by step; changes save themselves; the pad connects by itself;
  choosing a profile makes it active on the pad, and changing it on the pad
  switches the page to it within a second. Profiles are picked from a
  searchable menu. Device settings moved to a side drawer, and the monitor to
  **Advanced** inside it. The server's API is unchanged apart from a new
  `/api/prefs`, which keeps the page's few preferences in
  `~/.config/hapticpad/configurator.json` (the browser loses them when the
  port changes).

### Removed

- **The `ratchet`, `damped` and `4points` wheel modes.** Their damping read
  the same lagging velocity estimate as the old clicky damping, and they
  buzzed, `damped` worst of all, on quick changes of direction. Profiles that
  still name them load as `clicky`, `free`, and `clicky` with four detents
  (unless the file sets `wheel_detents`); the configurator reads them the same
  way. The starter `excel.txt` now says `wheel=clicky` with
  `wheel_detents=4`.

### Fixed

- **Display chip select released early.** The driver waited a fixed 3 µs
  after the TX FIFO drained before moving CS or DC, which only covers the last
  byte at 8 MHz, and the end-of-frame release did not wait at all, so the last
  byte of each frame could be cut off. Both now wait one byte time at the
  configured clock, which is a new setting, `HP_DISP_SPI_HZ` in `board.h`
  (default 8 MHz, unchanged).
- **"Add files to /profiles" was clipped.** At 132 px it was wider than the
  128 px panel; it now reads "Add files: /profiles".
- **Documented the display's 3.3 V supply.** A 5 V supply makes the module's
  level shifter miss clock edges, giving a black or garbled screen.
- **Clicky detents could lock into a buzz.** A slow pass through a detent
  could start a sustained ~60 Hz oscillation. The damping term read a velocity
  filtered so heavily that it lagged a quarter cycle, so it fed the
  oscillation instead of stopping it. Clicky mode now relies on the motor's
  back-EMF for damping. The detent shape keeps the same click at every detent
  count without exceeding a set stiffness at the centre, and the default click
  is softer (2.0 V peak, was 3.0 V).
- **Boot splash mirrored with `display_flip=0`.** The splash is drawn before
  the settings load, and when the setting changes the orientation, the
  panel's COM scan direction applies to what is already on screen while its
  segment remap only affects later writes. The frame is now redrawn whenever
  the orientation changes, and the splash waits for the settings: the panel
  stays dark until its first frame, about 0.2 s after power-on, so it never
  shows the splash in the wrong orientation or power-on noise.
- **Splash shown for 3 s** (was 0.9 s).
- **Documented powering the encoder from 3.3 V.** The board feeds it 5 V from
  VBUS, which its outputs then drive into the RP2040's 3.3 V pins. Also added
  how to diagnose a failed calibration.

## 2.0.0

A complete firmware rewrite, from an Arduino sketch to C/C++ on the Raspberry
Pi Pico SDK, plus a new desktop configurator. The hardware is unchanged: the
same PCBs, the same pins, no rewiring.

### Fixed — the reasons for the rewrite

- **Macros that never reached the host.** `sendKeystroke()` ran on both cores
  (core 1 for buttons, core 0 for the wheel) and TinyUSB is not reentrant, so
  concurrent HID reports were corrupted or lost. Both cores were also
  allocating Arduino `String` objects on the same heap, and nothing checked
  that the endpoint was ready before sending. Core 0 is now the only writer of
  HID reports, and every report goes through one queue.
- **The wheel's zoom function.** `HID_KEY_CONTROL_LEFT` (0xE0) was written
  into the report's *modifier* byte, which is a bitmask — the host saw
  RightShift + RightAlt + RightGUI instead of Ctrl.
- **Blocking everywhere.** Macros used `delay()`, so `CTRL+P, wait 500 ms,
  ENTER` froze the display, the LEDs and the button scan for half a second.
  Macro delays now live in the HID queue instead.
- **Empty icons.** Every `.bin` on the original SD card was 72 bytes of zeros:
  the old converter thresholded white-on-transparent artwork by brightness and
  produced nothing. The new converter detects which part of the image is the
  glyph, previews the result, and reports a conversion that came out blank.

### Changed — performance

| Job | v1 | v2 |
| --- | --- | --- |
| Display | software SPI, ~30 ms/frame of blocked CPU | PIO + DMA, ~1 ms, CPU free |
| LED ring | FastLED bit-bang, interrupts disabled | PIO + DMA |
| Encoder | 2 GPIO interrupts, up to 80 k/s | PIO quadrature decoder, zero interrupts |
| FOC loop | claimed 20–30 kHz, unreachable on an M0+ without an FPU | measured 6.8 kHz live, ~81 kHz with the motor parked |

The display pins (GP28 clock, GP22 data) are not a legal hardware-SPI pair on
the RP2040 — which is why v1 had to bit-bang them. PIO drives the same pins.

### Added

- **Up to 8 macro steps** per button, up from 3.
- **Richer actions**: media keys, `TEXT:` strings, `HOLD:`/`RELEASE` for held
  modifiers, mouse buttons, scrolling, and modified scrolling (`CTRL+SCROLL_UP`).
- **Wheel feel modes**: `off free clicky ratchet damped 4points`, with
  per-profile `wheel_detents` and `wheel_strength`.
- **Wheel function presets**: `scroll scroll_h zoom volume page tabs history
  undo_redo arrow arrow_h timeline custom`, or raw `wheel_cw` / `wheel_ccw`.
- **LED modes**: `off solid rainbow breath bands halo reactive profile`, with
  per-profile overrides that are per key, not all-or-nothing.
- **On-device settings menu** — LED, wheel force and detents, contrast, screen
  rotation, screensaver timeout, and a **Firmware update** entry that reboots
  into the bootloader, so BOOTSEL is needed only for the first flash.
- **Screensaver** after a configurable timeout; it parks the motor.
- **USB serial protocol** (`INFO`, `STATUS`, `SET`, `PROFILES`, `READ`,
  `WRITE`, `TEST`, `BOOTSEL`…) — plain text, usable from a terminal.
- **Desktop configurator**: profile and macro editing with a pixel-accurate
  preview of the pad's screen, an icon importer, device settings applied live,
  and a telemetry monitor. Runs in the browser off a loopback server with a
  per-session token; nothing to install on a stock macOS.
- **Plain-text configuration** (`config.txt`, `profiles/*.txt`) replacing the
  XML file, with the old spellings still accepted.
- **Diagnostics**: `STATUS` reports the FOC loop rate, HID queue depth and the
  count of dropped reports and encoder ticks.

### Compatibility

Profiles from v1 load unchanged. `color` and `led_color` are read as
`led_primary`, `led` as `led_mode`, `hap_str` as `wheel_strength`; the
configurator rewrites them to the canonical names when it next saves.
Icons are searched in `/profiles/icons/` and also in `/icons/`.

## 1.0.0

The original project by dmcke5: Arduino firmware, XML configuration on the SD
card, three macro steps per button, three wheel modes.
