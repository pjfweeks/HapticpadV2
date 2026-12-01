# USB serial protocol

The pad exposes a USB CDC serial port alongside its HID interfaces. The
configurator speaks this protocol, and so can you:

```bash
screen /dev/cu.usbmodem* 115200
```

It is deliberately line-based ASCII rather than a binary framing, which makes
both the firmware and the configurator far easier to debug. Binary payloads —
icons, profile files — travel as base64 so the transport stays text.

## Shape of an exchange

Every command answers with zero or more `+` data lines, then exactly one
terminator: `OK` (optionally with text) or `ERR <reason>`.

Lines beginning with `#` are asynchronous log output and can appear at any
moment; a client that ignores them still sees a well-formed exchange. Data
lines are `+name<TAB>value` (shown here with spaces):

```
> STATUS
+angle        0.2577
+foc_hz       10882
+hid_queued   0
+hid_dropped  0
...
OK
```

`WRITE` is the one command with two answers: `OK` when it is ready for the
data, then `OK <bytes>` or `ERR` after the closing `.`. Paths are one word:
a path with a space, or one longer than 63 characters (not counting an `sd:`
prefix), is refused. A line longer than 511 characters is refused too: as a
command it gets `ERR`, and inside a `WRITE` it fails the upload.

## Commands

| Command | Effect |
| --- | --- |
| `PING` | identity handshake |
| `INFO` | device, storage and firmware facts |
| `STATUS` | live telemetry: wheel, queues, screen |
| `GET <key>` | read one setting: `+key<TAB>value` |
| `SET <key> <value>` | change one setting, applied at once and saved about 2 s later |
| `CONFIG` | the whole `config.txt` as the pad would write it, base64 |
| `SAVE` | write settings to flash now |
| `PROFILES` | list profile files |
| `PROFILE <file>` | make that profile active |
| `PROFILE` | the active profile as parsed, with the values in effect |
| `RESCAN` | re-mount the files and reload the active profile |
| `LIST <dir>` | directory listing; `sd:<dir>` lists the SD card instead |
| `READ <path>` | file contents, base64; `sd:<path>` reads the SD card instead |
| `WRITE <path>` | base64 lines follow, terminated by a line containing `.`; up to 4096 bytes. Bad data is discarded up to the `.` and answered with one `ERR` |
| `DELETE <path>` | remove a file |
| `MKDIR <path>` | create a directory |
| `IMPORT` | copy every file from the SD card into flash, then reload settings and profiles; `ERR` with the counts if any file could not be copied |
| `EXPORT` | copy every file from flash onto the SD card; `ERR` with the counts if any file could not be copied |
| `FACTORY YES` | erase flash back to the built-in starter set, then reload |
| `RELOAD` | read settings and profiles from flash again, as at boot |
| `TEST <action>` | perform one action now, e.g. `TEST CTRL+C`; `ERR busy` while a long `TEXT:` from a previous `TEST` or the wheel is still being typed (send it again shortly) |
| `TUNE [<key> <value>]` | list or change the live haptic constants; not saved |
| `SCOPE [<hz>]` / `SCOPE DUMP` | capture the FOC loop at 100–4000 Hz (default 1000), then read it back |
| `TONE <hz> [<volts> [<ms>]]` / `TONE OFF` | experimental: play a tone through the motor |
| `TONE CHIME <name> [<volume>]` | experimental: preview a startup chime (`boot`, `boot1`–`boot10`), volume 1–100 |
| `SHOW <dir> [<volume> [<seconds>]]` / `SHOW OFF` | full-screen animation and tune from a folder on the pad |
| `LOG <off\|error\|warn\|info\|debug>` | verbosity of the `#` stream |
| `BOOTSEL` | reboot into the USB firmware bootloader |
| `REBOOT` | restart the firmware |

The authoritative list is the comment block at the top of
[`firmware/src/cdc_protocol.h`](../firmware/src/cdc_protocol.h).

## Diagnostics

`STATUS` is the one to reach for first. It reports the FOC loop rate, the HID
queue depth, and how many reports or encoder ticks have been dropped — which
turns "my macro didn't fire" into a number.

`loop_gap_max_us` is the longest gap between two motor-loop passes since the
previous `STATUS`. Idle it is about 0.1 ms. A flash write parks the motor
loop while a sector is erased, so a save shows up as one gap of 40–55 ms on
the prototype's chip, however many files it writes.

### Tuning the wheel's feel

`TUNE` lists the clicky-detent constants and `TUNE <key> <value>` changes one
on the running device, so the feel can be dialled in without rebuilding.
Changes last until the next reboot; to keep a value, change its default in
`g_tune` in `firmware/src/haptics.cpp`.

| Key | Default | Meaning |
| --- | --- | --- |
| `peak` | 2.0 | V, how hard each click pushes over its edge |
| `stiffness` | 36 | V/rad, the most pull allowed at a detent's centre |
| `damping` | 0 | V per rad/s; see the note below before raising it |
| `deadband` | 1.0 | rad/s of speed ignored by `damping` |
| `lpf_tf` | 0.003 | s, low-pass on the shaft velocity |
| `vel_window` | 0.002 | s, minimum interval the velocity is measured over |
| `slope_max` | 120 | V/rad, most peak × strength × detents; above it the peak is lowered, so dense detents don't buzz |

`STATUS` samples at 100 Hz, which is too slow to see an oscillation in the
wheel. `SCOPE <hz>` arms a one-shot capture of 512 loop samples; once it has
had time to fill (512 ÷ rate seconds), `SCOPE DUMP` returns them as base64
lines (`+` prefixed, like `READ`), followed by `OK <bytes>`. Each sample is
8 bytes, little-endian: the encoder count (int32, 4096 per turn), the shaft
velocity in centi-rad/s (int16) and the commanded q-axis voltage in mV
(int16).

A capture is how the detent buzz was found: at 12 or 24 detents the wheel
rings at about 60 Hz, and the filtered velocity lags the true velocity by
about 4 ms, a quarter cycle. Damping that late acts as a second spring
instead of removing energy, so a non-zero `damping` can make the wheel buzz.
The motor's own back-EMF damps it without that delay.

### Tones (experimental)

`TONE <hz> [<volts> [<ms>]]` adds a sine to the motor's q-axis voltage, so the
motor vibrates at that frequency and the case makes it audible. The defaults
are 1 V and 300 ms; the limits are 20–2000 Hz and at most 2.8 V peak, which is as far as the 5 V driver
can go before it flattens the sine and the tone turns raspy. Tones
up to 2 V can last 5000 ms; louder ones are limited to 1000 ms.
A new `TONE` replaces the one playing, and `TONE OFF` stops it early. For
example, `TONE 220 2.5 500` plays A3 for half a second.

The case is the loudspeaker, so it has to be screwed down: with the bottom
cover loose, the prototype rattled on most notes and only sounded loud from
about F#3 to D#4. Screwed down, every note from C2 to B6 was clearly audible
at 2.5 V, with a slight rattle in a few spots. Above about 2.5 V the rattle
grows.

`TONE CHIME <name>` plays a chime at a given volume, default 50, whatever
`sound_volume` is set to. `boot` is the one `boot_chime` selects; `boot1` to
`boot10` (or their names, `rise` to `shimmer`) are the ten startup chimes,
about a second each. The firmware plays the selected one by itself at boot
once `sound_volume` is above 0.

The tone is a torque, so the wheel buzzes under a finger and clicky detents
feel gritty while it plays. It is added before SimpleFOC's voltage limit, so
it can never drive more current than a hard detent does; while a detent is
pushing back, the tone is quietened to keep the sum in that clean range. The duration limit
means a tone can't be left playing by mistake; long loud tones still warm
the motor. Nothing plays while the motor is parked.

### Files: flash and the SD card

The pad's files live in its own flash; the SD card is optional. `IMPORT`
and `EXPORT` copy every file between the two and answer `OK <n> files`. A
file already at the destination is replaced and a file only at the
destination is left alone, so an import adds to what flash holds rather
than replacing it. `FACTORY YES` (the `YES` is required) erases flash and
unpacks the starter set built into the firmware, the repo's `sd-card/`
folder. Import and factory reload settings and profiles straight away.

On a first boot, when the pad finds its flash blank, it imports from the
card if one is fitted and unpacks the starter set if not. `INFO`'s
`first_boot` says which happened this boot: `card`, `starter`, or
`existing` for flash that already had files.

`READ sd:/config.txt` and `LIST sd:/profiles` read the card directly,
without copying anything, to check what is on it.

### Animations

`SHOW <dir> [<volume> [<seconds>]]` loops a full-screen animation from a
folder on the pad, with a tune through the motor, for `seconds` (default
30, up to 600) or until any key is pressed or the wheel is turned. That key
press does nothing else. `volume` is 0–100 like `sound_volume` (default
50; 0 plays it silently), and `SHOW OFF` stops it early.

The folder holds `anim.bin` (a header with the frame count and a delay per
frame), `f0.bin`, `f1.bin`, … (one 128×64 frame each, 1024 bytes, the same
bit order as the icons) and optionally `tune.bin` (a frequency and length
per note). The layout is in `firmware/src/show.h`; up to 16 frames and 1000
notes. The configurator's Kitty mode builds one from `cat.gif` and
`cat.rtttl` (see `configurator/hp/kitty.py`).

`LOG debug` raises the verbosity, `LOG off` silences the stream.

## Settings keys

`GET` and `SET` accept the keys in [configuration.md](configuration.md).
