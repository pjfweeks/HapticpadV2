# Prebuilt firmware

`hapticpad-2.1.1.uf2` is the build that was tested on hardware. It needs the
**16 MB** Waveshare RP2040-Plus: the pad keeps its files in that flash (see
[../../docs/storage.md](../../docs/storage.md)).

**Flashing:** hold BOOTSEL while plugging the pad in, then drag the file onto
the `RPI-RP2` drive that appears. After this first flash you never need BOOTSEL
again — the pad's menu has a **Firmware update** entry, and so does the
configurator. Your profiles and settings survive firmware updates; take a
backup in the configurator before erasing the whole chip.

```
SHA-256  660aa5f4292191ddf9824800312299d7f20ab38678516d1c642f4eacfc0e142f
size     472576 bytes
built    Pico SDK 2.1.1, arm-none-eabi-gcc 14.2, PICO_BOARD waveshare_rp2040_plus_16mb
```

A build you make yourself will not match this checksum byte for byte — the
absolute source paths are embedded in the image — but it is the same firmware.

**On the 4 MB RP2040-Plus** this firmware will not use the flash, and the
screen says *Needs the 16 MB board*. The last firmware that keeps everything
on the SD card, and so runs on the 4 MB board, is commit `1389866`; build it
from there (`git checkout 1389866`, then see [../README.md](../README.md)).
