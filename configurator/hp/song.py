"""Play tunes through the pad's motor, one TONE command per note.

Tunes are RTTTL, the old mobile-ringtone format, so any ringtone can be
pasted in as a single line:

    name:d=4,o=5,b=120:8c6,8p,4e.6,a#5

d, o and b are the default duration, octave and tempo (beats per minute).
Each note is [duration]letter[#][.][octave][.]: duration 1 2 4 8 16 32,
letter a-g or p for a rest, '#' for sharp and '.' for one and a half times
as long.

The host does the timing, scheduling every note against a monotonic clock
so a slow reply never makes the tune drift.  The firmware plays 20-2000 Hz;
notes outside that are skipped as rests, and above 2 V each note is limited
to 1 s, so longer ones are cut short.
"""

import re
import time

# Semitones above C, for note letters.
_PITCH = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}

_NOTE = re.compile(r"^(\d{0,2})([a-gp])(#?)(\.?)(\d?)(\.?)$")


class SongError(ValueError):
    pass


def parse_rtttl(text):
    """Returns (name, [(hz or None for a rest, ms), ...])."""
    parts = text.strip().split(":")
    if len(parts) != 3:
        raise SongError("RTTTL needs three ':'-separated sections: name, defaults, notes")
    name, defaults, body = (p.strip() for p in parts)

    d, o, b = 4, 6, 63          # the format's own defaults
    for item in filter(None, (x.strip() for x in defaults.split(","))):
        key, _, value = item.partition("=")
        try:
            value = int(value)
        except ValueError:
            raise SongError("bad default %r" % item)
        if key.strip().lower() == "d":
            d = value
        elif key.strip().lower() == "o":
            o = value
        elif key.strip().lower() == "b":
            b = value
    if b <= 0 or d <= 0:
        raise SongError("tempo and default duration must be positive")

    whole_ms = 4 * 60000.0 / b
    notes = []
    for token in filter(None, (x.strip().lower() for x in body.split(","))):
        m = _NOTE.match(token)
        if not m:
            raise SongError("cannot read note %r" % token)
        dur_s, letter, sharp, dot1, octave_s, dot2 = m.groups()
        dur = int(dur_s) if dur_s else d
        if dur <= 0:
            raise SongError("bad duration in %r" % token)
        ms = whole_ms / dur
        if dot1 or dot2:
            ms *= 1.5
        if letter == "p":
            notes.append((None, ms))
            continue
        octave = int(octave_s) if octave_s else o
        midi = 12 * (octave + 1) + _PITCH[letter] + (1 if sharp else 0)
        notes.append((440.0 * 2 ** ((midi - 69) / 12.0), ms))
    if not notes:
        raise SongError("no notes")
    return name, notes


def duration_ms(notes):
    return sum(ms for _, ms in notes)


def play(client, notes, volts=2.5, articulation=0.9, on_note=None):
    """Plays parsed notes on a PadClient.  Blocks for the length of the tune.

    articulation is the fraction of each slot that sounds, so repeated notes
    stay distinct.  on_note(index, hz, ms) is called as each note starts.
    """
    if not 0.0 < volts <= 2.8:
        raise SongError("volts must be above 0 and at most 2.8")
    cap_ms = 1000 if volts > 2.0 else 5000

    start = time.monotonic()
    t = 0.0
    try:
        for i, (hz, ms) in enumerate(notes):
            delay = start + t / 1000.0 - time.monotonic()
            if delay > 0:
                time.sleep(delay)
            if on_note:
                on_note(i, hz, ms)
            if hz is not None and 20.0 <= hz <= 2000.0:
                sound = int(min(ms * articulation, cap_ms))
                if sound > 0:
                    client.command("TONE %.2f %.2f %d" % (hz, volts, sound))
            t += ms
        delay = start + t / 1000.0 - time.monotonic()
        if delay > 0:
            time.sleep(delay)
    finally:
        client.command("TONE OFF")


# An original tune for testing the player.  Paste your own RTTTL in its place.
DEMO = ("Pixel Parade:d=8,o=5,b=150:"
        "c,e,g,c6,4b,g,4a,f,a,c6,4d6,c6,"
        "b,g,e,g,4f,d,4e,c,e,g,4c6,p,"
        "a,c6,e6,c6,4d6,b,4c6,a,f,a,4g,e,"
        "f,a,g,b,4c6,g,e,g,2c6")


if __name__ == "__main__":
    import argparse
    from .protocol import PadClient

    ap = argparse.ArgumentParser(description="Play an RTTTL tune through the pad's motor.")
    ap.add_argument("rtttl", nargs="?", help="an RTTTL string, or @file to read one (default: a demo)")
    ap.add_argument("--port", default="/dev/ttyACM0")
    ap.add_argument("--volts", type=float, default=2.5)
    args = ap.parse_args()

    text = args.rtttl or DEMO
    if text.startswith("@"):
        with open(text[1:]) as f:
            text = f.read()
    title, tune = parse_rtttl(text)
    print("%s: %d notes, %.1f s" % (title, len(tune), duration_ms(tune) / 1000.0), flush=True)
    pad = PadClient(args.port)
    try:
        pad.command("LOG off")
        play(pad, tune, volts=args.volts)
    finally:
        pad.close()
