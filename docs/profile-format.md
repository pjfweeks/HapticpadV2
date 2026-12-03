# Profile format

One profile is one plain-text file in `/profiles/` on the pad, `key=value`
per line. A line starting with `#` is a comment; a `#` later in a line is part
of the value, so comments go on their own line. Up to 32 profiles are loaded. The file name is
what you pass to `PROFILE` over USB; the `name=` key is what the screen shows.

```ini
name=Excel

# --- LED ring (every key optional — see "Inheritance" below) ---
# led_mode: off solid rainbow breath bands halo reactive profile
led_mode=solid
led_primary=#00FF00
# led_secondary is used by 'bands'
led_secondary=#0000FF
# led_brightness: 0-255
led_brightness=180

# --- wheel ---
# wheel: off free clicky
wheel=clicky
# wheel_func: a preset, see the table below
wheel_func=scroll_h
wheel_detents=24
wheel_strength=1.5

# --- keys 1-6 ---
# label: up to 11 characters, 10 fit on screen; icon: 24x24 monochrome, in /profiles/icons/
btn1_label=Save
btn1_icon=save.bin
btn1_action=CTRL+P,500;ENTER
```

## Keys

| Key | Values | Notes |
| --- | --- | --- |
| `name` | text | shown on screen, up to 19 characters |
| `led_mode` | `off solid rainbow breath bands halo reactive profile` | also accepted as `led` |
| `led_primary` | `#RRGGBB` or `0xRRGGBB` | also accepted as `color`, `colour`, `led_color`, `led_colour` |
| `led_secondary` | `#RRGGBB` | used by `bands` |
| `led_brightness` | 0–255 | |
| `wheel` | `off free clicky` | also accepted as `wheel_mode` |
| `wheel_func` | preset name or `custom` | see below |
| `wheel_detents` | number of clicks per turn | also accepted as `detents` |
| `wheel_strength` | detent torque, 0.2–5.0, e.g. `1.5`; anything else uses the pad's `haptic_strength` | also accepted as `hap_str`, `haptic_strength` |
| `wheel_cw` / `wheel_ccw` | an action | overrides the preset — this is what `custom` means |
| `btnN_label` | text, N = 1–6 | up to 11 characters; 10 fit on screen, and a longer label shows its first 9 and `..` |
| `btnN_icon` | file name | looked up in `/profiles/icons/`, then `/icons/`, then `/` |
| `btnN_action` | up to 8 steps | `action,delay_ms` separated by `;` |

## Wheel feel modes

| Mode | Feel |
| --- | --- |
| `off` | motor idle, wheel spins freely and sends nothing |
| `free` | free spin, no detents, still reports movement |
| `clicky` | crisp detent at every step |

Older profiles may name `ratchet`, `damped` or `4points`. Those modes were
retired because they buzzed, and they now load as `clicky`, `free` and
`clicky` with four detents (unless the file sets `wheel_detents`).

`wheel_strength` scales the detent torque; `wheel_detents` sets how many
detents fill one revolution.

## Wheel function presets

| Preset | Clockwise | Counter-clockwise |
| --- | --- | --- |
| `scroll` | `SCROLL_UP` | `SCROLL_DOWN` |
| `scroll_h` (`scroll_x`) | `SCROLL_RIGHT` | `SCROLL_LEFT` |
| `zoom` | `CTRL+SCROLL_UP` | `CTRL+SCROLL_DOWN` |
| `volume` | `VOL_UP` | `VOL_DOWN` |
| `page` | `PGDN` | `PGUP` |
| `tabs` | `CTRL+TAB` | `CTRL+SHIFT+TAB` |
| `history` | `ALT+RIGHT` | `ALT+LEFT` |
| `undo_redo` | `CTRL+Y` | `CTRL+Z` |
| `arrow` | `DOWN` | `UP` |
| `timeline` (`arrow_h`) | `RIGHT` | `LEFT` |
| `custom` | whatever `wheel_cw` says | whatever `wheel_ccw` says |

A preset is only a shorthand for a pair of actions, so `wheel_cw=` and a preset
are the same thing to everything downstream.

## Action vocabulary

| Form | Example | Meaning |
| --- | --- | --- |
| combination | `CTRL+SHIFT+F12` | modifiers plus up to three keys; a fourth key is refused, not dropped |
| media | `VOL_UP` `MUTE` `PLAY` `NEXT` | consumer control |
| text | `TEXT:hello world` | types the string, up to 63 printable ASCII characters |
| hold | `HOLD:CTRL` … `RELEASE` | keeps keys down across later steps; whatever is still held when the key's steps end is let go |
| mouse | `MOUSE_LEFT` `SCROLL_UP` | buttons and wheel |
| modified scroll | `CTRL+SCROLL_UP` | how `zoom` is expressed |
| pause | `WAIT` with a delay | a step that only waits |

In a combination a letter is its key in either case: `CTRL+L` and `ctrl+l` are
both Ctrl and L. Shift is added only when `SHIFT` is written. Symbols that
need Shift on a US keyboard, such as `!`, bring it with them. In `TEXT:`
capitals are typed as capitals.

### Steps

`btnN_action` is up to 8 steps separated by `;`, each `action,delay_ms` where
the delay is a pause **after** the action, before the next step. A step the
pad can't read is skipped and doesn't count; the pad runs the first 8 it
accepts and ignores the rest. The configurator keeps every step when it saves.

```ini
btn1_action=CTRL+P,500;ENTER
btn2_action=HOLD:CTRL;C,20;V,20;RELEASE
btn3_action=TEXT:lorenzo@example.com
```

A `TEXT:` step takes no delay and cannot contain `;`: everything after
`TEXT:` up to the next `;` is typed, commas included. Spaces around a step
are dropped, so a `TEXT:` cannot end with a space. To pause after typed
text, follow it with a `WAIT` step, as the configurator does:
`TEXT:lorenzo@example.com;WAIT,100;ENTER`. The `WAIT` is one of the 8 steps. Elsewhere the last comma
starts the delay only when a number follows it, so the comma key works in a
combination: `CTRL+,` is Ctrl and comma, and `CTRL+,,100` is the same with a
100 ms delay.

Delays do not block anything: the display, the LEDs and the wheel keep running
while a macro plays out.

## Profile order

PREV and NEXT step through the profiles alphabetically by file name, unless
`/profiles/order.cfg` lists them: one file name per line, `#` starts a
comment. The files it names come first, in its order; any others follow
alphabetically; names of files that no longer exist are skipped. The
configurator writes it when you reorder profiles. It is `.cfg`, not `.txt`,
because every `.txt` (or `.ini`) file in `/profiles/` is a profile.

```ini
# Profile order, written by the configurator
browser.txt
web-video.txt
excel.txt
```

## Inheritance

The device settings in `/config.txt` are the defaults. A profile overrides
**only the keys it states**, per key. A profile with just `led_primary` keeps
whichever mode you last picked in the menu; one that sets mode, both colours
and brightness takes over the ring completely.

The on-device menu shows a value the active profile has taken over **in
brackets** — `LED mode [solid]`. You can still change the device-wide value
there: while you edit it, the row shows the device-wide value, and the pad
uses it on profiles that leave that key alone.

## Icons

24×24 pixels, monochrome, XBM bit order, exactly 72 bytes. Put them in
`/profiles/icons/`. The configurator offers the Pixelarticons set, which it
writes to the pad as `px-<name>.bin` the first time a key uses one, and
converts any PNG, BMP — and, with Pillow installed, JPEG and GIF — dropped onto
a key. `assets/icons-png/` in this repository holds 190+ ready icons to import.
