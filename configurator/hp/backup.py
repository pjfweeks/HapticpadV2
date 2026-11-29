"""Back up every file on the pad to a zip, and restore one.

The pad keeps its profiles, icons and settings in its own flash, so a
backup is the way to keep a copy or move a setup to another pad.  A restore
makes the pad match the zip exactly: every file in it is written, every
file not in it is removed, then the pad reloads its settings and profiles.
"""

import io
import time
import zipfile

PATH_MAX = 63            # the firmware's HP_PATH_LEN, less its terminator
MAX_FILE = 4096          # the firmware's WRITE buffer
MAX_FILES = 512


class BackupError(Exception):
    pass


def pad_files(client, path="/"):
    """[(path on the pad, size), ...] for every file, depth first."""
    out = []
    for name, size, kind in client.listdir(path):
        full = path.rstrip("/") + "/" + name
        if kind.lower().startswith("d"):
            out.extend(pad_files(client, full))
        else:
            out.append((full, int(size)))
    return out


def make_zip(client):
    """Returns (zip bytes, file count)."""
    buf = io.BytesIO()
    files = pad_files(client)
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for path, _ in files:
            zf.writestr(path.lstrip("/"), client.read_file(path))
    return buf.getvalue(), len(files)


def filename():
    return time.strftime("hapticpad-backup-%Y-%m-%d.zip")


def read_zip(data):
    """Checks a backup and returns {path on the pad: bytes}.

    Refuses anything the pad could not hold or that points outside it, so
    a bad zip changes nothing."""
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise BackupError("that is not a zip file")
    files = {}
    for info in zf.infolist():
        if info.is_dir():
            continue
        name = info.filename.replace("\\", "/")
        parts = [p for p in name.split("/") if p]
        if not parts or any(p in (".", "..") for p in parts) or name.startswith("/"):
            raise BackupError("unsafe path in the backup: %s" % info.filename)
        if parts[0] == "__MACOSX" or parts[-1].startswith("._") or parts[-1] == ".DS_Store":
            continue                                    # macOS's zip debris
        path = "/" + "/".join(parts)
        if len(path) > PATH_MAX:
            raise BackupError("path too long for the pad: %s" % path)
        if info.file_size > MAX_FILE:
            raise BackupError("%s is %d bytes; the pad takes files up to %d" % (path, info.file_size, MAX_FILE))
        files[path] = zf.read(info)
    if not files:
        raise BackupError("the backup has no files")
    if len(files) > MAX_FILES:
        raise BackupError("the backup has %d files; more than a pad holds" % len(files))
    if "/config.txt" not in files:
        raise BackupError("no config.txt: this does not look like a HapticPad backup")
    return files


def restore(client, data):
    """Makes the pad match the backup.  Returns (written, removed)."""
    files = read_zip(data)

    dirs = sorted({p.rsplit("/", 1)[0] for p in files if p.count("/") > 1}, key=len)
    for d in dirs:
        parts = d.strip("/").split("/")
        for i in range(1, len(parts) + 1):
            client.mkdir("/" + "/".join(parts[:i]))

    for path in sorted(files):
        client.write_file(path, files[path])

    # The pad matches names regardless of case, so compare them that way.
    keep = {p.lower() for p in files}
    removed = 0
    for path, _ in pad_files(client):
        if path.lower() not in keep:
            client.delete(path)
            removed += 1

    client.expect("RELOAD", timeout=10.0)
    return len(files), removed
