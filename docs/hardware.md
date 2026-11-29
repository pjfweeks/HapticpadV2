# Hardware

The hardware is unchanged from
[the original project by dmcke5](https://github.com/dmcke5/Hapticpad): the same
two PCBs, the same pin assignments, the same printed parts. A v1 pad runs the
v2 firmware without any rewiring. This page collects the build information;
the pin map is in [architecture.md](architecture.md#pin-map).

## Bill of materials

The full BOM with links is in [`hardware/bom/`](../hardware/bom/).

| Qty | Part |
| --- | --- |
| 1 | 128×64 OLED display — Waveshare 2.42" |
| 1 | Magnetic encoder board |
| 1 | 2804 100 kV brushless gimbal motor |
| 6 | Kailh low-profile switches |
| 1 | RP2040-Plus board (Waveshare), **16 MB version** — the 4 MB one is not supported since 2.1.0 (see `firmware/release/README.md`) |
| 1 | TMC6300 motor driver board (SparkFun) |
| 1 | microSD module — optional, for copying files to and from a computer |
| 4 | 6×1 mm magnets |
| 2 | Tactile buttons — **EVQ-Q2B03W** |

Optional, for the LED ring:

| Qty | Part |
| --- | --- |
| 20 | WS2811 LEDs |
| 20 | 0.1 µF (100 nF) 0603 capacitors |

Fasteners:

| Qty | Part |
| --- | --- |
| 9 | M3×5×5 threaded inserts (printed housing only) |
| 3 | M3×6 SHCS |
| 2 | M3×10 SHCS |
| 10 | M2.5×4 SHCS |
| 4 | M3×6 CSK |

## Printing and machining

**Printed version** — print everything in [`hardware/3d/STL's/`](../hardware/3d/):
6× the keycap, 2× the menu button, 2× the PCB spacer. Print **one** of the two
case tops:

- `Macro Pad - Printed Version.STL`: key holes 18 × 17.1 mm, shaped for the
  included `Custom Keycap.STL`.
- `Macro Pad - Printed Version - 18.2mm Keys.STL`: key holes 18.2 × 18.2 mm
  with 1 mm corners, for standard 17.5 × 17.5 mm low-profile (Choc) keycaps.
  Same switch centres; the webs between keys are 1.3 mm and the plate 2.8 mm
  from the case edge. The custom keycap also fits it, with more play. Skip
  the custom keycaps if you use standard ones.

For the bottom cover, `Macropad Bottom Cover - Corner Boss.STL` is the
original with one addition: a 6 mm boss in the middle of the curved corner
around the wheel, 8.3 mm tall, that rests just under the key PCB so that
corner of the cover can't flex. It is 27 mm from the wheel centre on the
diagonal, clear of the encoder; check nothing else (the controller board,
wiring) sits there in your build. Print it outside face down, so the boss
points up.

**Machined version** — print everything in `STL's/` *except* `Custom
Keycap.STL`, both `Macro Pad - Printed Version` case tops and `Menu Button
Printed.STL`,
and have the `.STEP` files in [`hardware/3d/STEP/`](../hardware/3d/) machined.
Do not include the assembly `.STEP` from the top level — it is the complete
model, not a part. Supplying `Macro Pad Housing.pdf` with the housing lets the
shop tap the mounting holes for you.

## Motor assembly

![Motor stack](images/MotorStack.png)

`Encoder Mount.STL` has two small holes meant to be tapped M2 for the encoder.
Without an M2 tap, glue or small self-tapping screws hold it well enough.

The magnet holder should be a snug fit inside the hollow motor shaft. If it is
not, a drop of superglue keeps it from working free over time.

## PCBs

Both boards are two-layer and cheap to have made. Upload
[`hardware/pcb/MacroPad/Gerbers.zip`](../hardware/pcb/) and
`hardware/pcb/MacroPad Controller Board/Gerbers.zip` to any manufacturer; they
need nothing else. The KiCad sources are next to the gerbers.

### Controller board

The main components are labelled, and so are the power and ground pins of the
motor driver and the SD reader — check the orientation of both. The SD reader
is optional (the pad keeps its files in its own flash) and sits flat against
the PCB. The motor driver goes on its pin headers with the
*bottom* of the board face up (the side with the pin labels showing). The Pico
solders directly to the board with its USB port facing outwards.

C1 is specified as a 10000 pF 50 V capacitor. The original build left it
unfitted with no ill effects, but SparkFun recommends it and the pads are
there.

### Main board

If you are fitting the LEDs, do them first. Each LED has a corner with an
arrow-shaped rebate; it points *away* from the pad marked "1". Every `C`
component on this board is a 0.1 µF 0603 capacitor, and the LEDs will not work
without them.

The two profile-switch buttons must be **EVQ-Q2B03W**. They share a footprint
with the EVQ-Q2B02W but are taller, so check what you order.

### Connecting the two boards

All the pads on both PCBs are tiny through-holes — more robust for beginners
than surface pads. The hole is too small to pass the wire through, so treat
them as surface-mount pads.

The controller board has a group of pads labelled **Display**. Solder the cable
that came with your screen straight to them; the labels match the display's.

**Power the display from 3.3 V, not 5 V.** The Waveshare module accepts either,
but its TXS0108E level shifter references its input threshold to VCC. At 5 V
that threshold sits at about the RP2040's 3.3 V output, so clock edges are
missed at random: the screen stays black on some boots, shows only garbled
fragments on others, and gets worse while the motor and LEDs are drawing
current. At 3.3 V the same signals clear the threshold comfortably.

**Mind the display's orientation.** The OLED panel is not centred between the
module's mounting holes, so mounted the wrong way round the case covers part
of it. Fit the module so the whole panel shows through the window, then set
`display_flip` (menu, configurator, or `config.txt`) until the text reads the
right way up. The starter `config.txt` ships with `display_flip=1`; with the
Waveshare 2.42" module in the correct position the right value is `0`. The
buttons need no change: turning the panel and the image 180° together keeps
every label over the same key.

The two boards join with wires, label to label. Messy compared with a ribbon
cable, deliberately, to keep the build approachable.

The three motor wires go to **U**, **V** and **W** on the controller board. The
firmware detects the motor's direction at startup, so any order works — if it
misbehaves, swap two of them. The wheel direction can also be flipped in
software with `encoder_invert`.

The four encoder connections are labelled; the remaining pins on the encoder
board are unused.

**Power the encoder from 3.3 V too.** The controller board's encoder supply
pad (TP24) is wired to VBUS, 5 V. The MT6701 runs on either, but its A and B
outputs swing to its supply, so at 5 V they drive 5 V into GP26 and GP27,
which are 3.3 V pins. Take the encoder's VCC from 3.3 V instead.

If calibration logs `zero angle -12345.000, direction 0`, the motor turned
but the encoder saw nothing. Check, in order: that the magnet is fitted and
centred; that A and B each settle at about 0 V or 3.3 V and change as the
wheel turns; and that neither is shorted to ground. On one build, a break in
the solder mask under the RP2040-Plus's pad 31 (GP26) shorted B to the ground
pour.
