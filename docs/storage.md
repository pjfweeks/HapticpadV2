# Files and storage

The pad keeps its profiles, icons and settings in its own flash memory, in a
15 MB filesystem after the firmware. It needs no SD card: a new pad starts
with the starter profiles built into the firmware, and from then on the
configurator reads and writes the files over USB.

This needs the **16 MB** Waveshare RP2040-Plus. On the 4 MB version the pad
says *Needs the 16 MB board* and does not use its flash, because writing past
the end of a smaller chip would land on the firmware itself.

## Layout

```
/config.txt              device settings, written by the firmware
/profiles/*.txt          one file per profile, up to 32 (.ini also works)
/profiles/order.cfg      the order profiles are listed and cycled in, written by the configurator
/profiles/icons/*.bin    24x24 monochrome icons, 72 bytes each
/icons/*.bin             also searched, for v1 compatibility
/kitty/                  Kitty mode's animation and tune, written by the configurator
```

- `config.txt` — every device-wide setting, documented in
  [configuration.md](configuration.md). Delete it and the firmware writes a
  fresh one with the defaults.
- `profiles/` — see [profile-format.md](profile-format.md). The file name is
  the identifier; the `name=` line is what the screen shows.
- `profiles/icons/` — 72-byte monochrome bitmaps. The configurator adds
  Pixelarticons here as `px-<name>.bin` when a key first uses one, and
  converts any image you drop onto a key; `assets/icons-png/` in this
  repository holds 190+ ready to convert.

File names are matched without regard to capitals, as they were on the FAT
card, so a profile that names `Copy.bin` finds `copy.bin`.

## The first boot

When the firmware finds its flash blank — a new pad, or the first boot after
upgrading from the SD-card firmware — it fills it before reading anything:

- **with an SD card fitted**, it copies every file from the card;
- **without one**, or if the card gives it no files, it unpacks the starter set: the repository's
  [`sd-card/`](../sd-card/) folder, built into the firmware.

The card is not changed either way. `INFO`'s `first_boot` field says which
happened.

## Backing up

In the configurator, **Pad settings → Tools → Back up the pad** saves every
file as one zip, and **Restore from a backup…** puts a zip back. A restore
makes the pad match the backup exactly: files not in it are removed, and the
pad picks up the restored settings and profiles straight away.

Take a backup before erasing the whole chip. A normal firmware update leaves
the files alone, but a whole-chip erase (`picotool erase`, `flash_nuke.uf2`)
wipes them with everything else.

## The optional SD card

The SD reader still works, as a way to move files to and from a computer
without the configurator. Nothing reads or writes the card except these
serial commands (see [serial-protocol.md](serial-protocol.md)):

- `EXPORT` copies every file from flash onto the card, replacing files of the
  same name and leaving the rest.
- `IMPORT` copies every file from the card into flash the same way, then
  reloads settings and profiles.
- `READ sd:<path>` and `LIST sd:<dir>` look at the card without copying.

The card is looked for at power-on and on `RESCAN`, so after inserting or
removing it, send `RESCAN` (or restart the pad) before `IMPORT` or `EXPORT`.
If any file cannot be copied, for example because the card was pulled out,
the command answers `ERR` with how many files were copied and how many
failed. FAT32 and exFAT cards both work.

So to edit the files by hand: `EXPORT`, take the card out, edit the text files
on a computer, put the card back, `RESCAN` and `IMPORT`.

## Starting again

`FACTORY YES` over the serial port erases the filesystem and unpacks the
starter set, as on a first boot without a card.

## What the firmware writes

- `config.txt` — on `SAVE`, on **Save now** in the on-device menu, a moment after
  you stop changing a value in the on-device menu, and about 2 s after a
  `SET` or `PROFILE` over USB.
- `last_profile=` inside `config.txt` — on every profile change, so the pad
  starts on whichever profile was last active.

Each write pauses the motor loop for about 50 ms while a flash sector is
erased; `STATUS`'s `loop_gap_max_us` shows it.
