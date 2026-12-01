# Device settings

Device-wide settings live in `/config.txt` in the pad's own flash (see
[storage.md](storage.md)). They are reachable three ways — the on-device menu,
the configurator over USB, and editing the file — and all three go through the
same code, so they cannot drift apart.

The firmware writes the file itself; if there is no `config.txt`, it creates
one with the defaults.

```ini
# HapticPad configuration
# Written by the firmware; safe to edit by hand or from the configurator.

# --- display ---
contrast=223
display_flip=1
screensaver_sec=120

# --- LED ring ---
# led_mode: off solid rainbow breath bands halo reactive profile
led_mode=rainbow
led_brightness=128
led_primary=#00FF00
led_secondary=#0000FF

# --- haptics ---
haptic_strength=1.00
haptic_detents=24
encoder_invert=0
# sound_volume: 0-100, chimes played through the motor (experimental)
sound_volume=0
# boot_chime: 1-10, rise bloom dingdong herald sparkle wake dusk bounce answer shimmer
boot_chime=6

# --- system ---
log_level=info
last_profile=excel.txt
```

| Key | Default | Meaning |
| --- | --- | --- |
| `contrast` | 223 | OLED contrast, 0–255 |
| `display_flip` | 1 | rotate 180°, for a panel mounted upside down (also `flip`); `1`/`0`, `yes`/`no`, `on`/`off` or `true`/`false` |
| `screensaver_sec` | 120 | blank the screen and park the motor after this many seconds, 0–65535; `0` disables it (also `screensaver`) |
| `led_mode` | `rainbow` | `off solid rainbow breath bands halo reactive profile` |
| `led_brightness` | 128 | 0–255 |
| `led_primary` | `#00FF00` | main colour: `#RRGGBB`, `0xRRGGBB` or `r,g,b` |
| `led_secondary` | `#0000FF` | second colour, used by `bands` |
| `haptic_strength` | 1.00 | detent torque multiplier, 0.2–5.0 |
| `haptic_detents` | 24 | detents per revolution, 1–200; used by profiles that do not set their own |
| `encoder_invert` | 0 | flip the wheel's direction |
| `sound_volume` | 0 | experimental: 0–100, the startup chime played through the motor; `0` is silent. 100 is 2.8 V; around 89 (2.5 V) is about as loud as the printed case goes before it starts to rattle |
| `boot_chime` | 6 (wake) | which of the ten startup chimes plays, by number or name: 1 rise, 2 bloom, 3 dingdong, 4 herald, 5 sparkle, 6 wake, 7 dusk, 8 bounce, 9 answer, 10 shimmer |
| `log_level` | `info` | `error warn info debug` on the USB serial port |
| `last_profile` | — | a file name in `/profiles/`, written on every profile change, so the pad starts where you left it |

Values are checked. Numbers are decimal and must be in range: `SET` answers
`ERR bad value for <key>` instead of storing anything else, and a bad line in
`config.txt` is logged and skipped, so that setting keeps its default.

A profile overrides any of the LED and wheel keys for as long as it is active —
see [profile-format.md](profile-format.md#inheritance).

## Changing them

**On the pad.** Press both navigation keys together to open the menu. The
wheel or the navigation keys move and change values. The keys above the
screen are labelled: **key 3** selects an entry or starts and finishes
editing a value, **key 2** goes back, or while editing cancels the change.
A value the active profile has taken over is shown in brackets; editing it
changes the pad-wide value, which is shown while you edit and applies to
profiles that do not set their own. CANCEL puts back only the value being
edited.

**From the configurator.** The **Pad settings** button at the top right.
Every change takes effect immediately, so you can feel it, and is saved on
the pad a moment after you stop changing things.

**From a terminal.**

```bash
screen /dev/cu.usbmodem* 115200
```

```
GET led_brightness
SET led_brightness 200
SET haptic_detents 36
```

`SET` applies at once and is saved to flash about 2 s later; `SAVE` writes it
immediately. The menu saves the same way, a moment after you stop turning a
value, so the flash is not written on every click. `GET <key>` reads one
setting, and `CONFIG` returns the whole `config.txt`.

## On-device controls

- **Macro keys 1–6** run their macros.
- **Either navigation key**, tapped, switches to the next or previous profile.
- **Holding either navigation key** (0.7 s) opens the profile list: every
  profile by name, the highlighted one in the middle. Turn the **wheel** to
  move through it, then press **either navigation key** (or key 1) to switch
  to that profile. The settings menu's **Profiles** entry opens the same list.
- **Both navigation keys together** open and close the settings menu.
- In the settings menu, the **wheel** or the navigation keys move and change
  values. **Key 3** selects, or starts and finishes editing a value
  (EDIT/DONE); **key 2** goes back, or cancels an edit (BACK/CANCEL). The
  screen labels both keys.
- The menu's **Firmware update** entry reboots into the USB bootloader — no
  BOOTSEL button.
