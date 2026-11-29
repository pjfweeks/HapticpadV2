# Starter set

These files are built into the firmware: a pad whose flash is blank unpacks
them on its first boot (unless an SD card is fitted, which it copies instead),
and `FACTORY YES` over the serial port puts them back. Change them and rebuild
the firmware to change what a new pad starts with.

```
config.txt              device settings      -> ../docs/configuration.md
profiles/*.txt          one file per profile -> ../docs/profile-format.md
profiles/icons/*.bin    24x24 icons, 72 bytes each
```

They can also go on an SD card, for `IMPORT`: copy everything in this folder
except this `README.md` onto a FAT32 card. See ../docs/storage.md.
