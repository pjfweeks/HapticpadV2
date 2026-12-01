# Starter set

These files are built into the firmware: a pad whose flash is blank unpacks
them on its first boot (if an SD card with files on it is fitted, it copies
the card instead),
and `FACTORY YES` over the serial port puts them back. Change them and rebuild
the firmware to change what a new pad starts with.

```
config.txt              device settings      -> ../docs/configuration.md
profiles/*.txt          one file per profile -> ../docs/profile-format.md
profiles/icons/*.bin    24x24 icons, 72 bytes each
```

They can also go on an SD card, for `IMPORT`: copy everything in this folder
except this `README.md` onto a FAT32 or exFAT card. See ../docs/storage.md.
