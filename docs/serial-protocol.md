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
moment; a client that ignores them still sees a well-formed exchange.

```
> STATUS
+ foc_hz=6800
+ hid_queue=0
+ dropped=0
OK
```

## Commands

| Command | Effect |
| --- | --- |
| `PING` | identity handshake |
| `INFO` | device, storage and firmware facts |
| `STATUS` | live telemetry: wheel, queues, screen |
| `GET <key>` | read one setting |
| `SET <key> <value>` | change one setting, applied immediately |
| `SAVE` | flush settings to the card now |
| `PROFILES` | list profile files |
| `PROFILE <file>` | make that profile active |
| `RESCAN` | re-read the card and reload the active profile |
| `LIST <dir>` | directory listing |
| `READ <path>` | file contents, base64 |
| `WRITE <path>` | base64 lines follow, terminated by a line containing `.` |
| `DELETE <path>` | remove a file |
| `MKDIR <path>` | create a directory |
| `TEST <action>` | perform one action now, e.g. `TEST CTRL+C` |
| `TUNE [<key> <value>]` | list or change the live haptic constants; not saved |
| `SCOPE <hz>` / `SCOPE DUMP` | capture the FOC loop at 100–4000 Hz, then read it back |
| `LOG <off\|error\|warn\|info\|debug>` | verbosity of the `#` stream |
| `BOOTSEL` | reboot into the USB firmware bootloader |
| `REBOOT` | restart the firmware |

The authoritative list is the comment block at the top of
[`firmware/src/cdc_protocol.h`](../firmware/src/cdc_protocol.h).

## Diagnostics

`STATUS` is the one to reach for first. It reports the FOC loop rate, the HID
queue depth, and how many reports or encoder ticks have been dropped — which
turns "my macro didn't fire" into a number.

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

`LOG debug` raises the verbosity, `LOG off` silences the stream.

## Settings keys

`GET` and `SET` accept the keys in [configuration.md](configuration.md).
