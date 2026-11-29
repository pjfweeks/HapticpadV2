/* song.js - RTTTL ringtones, as hp/song.py reads them.
 *
 * name:d=4,o=5,b=120:8c6,8p,4e.6,a#5 - d, o and b are the default duration,
 * octave and tempo; each note is [duration]letter[#][.][octave][.], p a rest.
 * Returns notes as [hz or null for a rest, ms].
 */

const PITCH = {c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11};
const NOTE = /^(\d{0,2})([a-gp])(#?)(\.?)(\d?)(\.?)$/;

export class SongError extends Error {}

/* Python's int() on a default value: digits with optional sign and spaces. */
function pyInt(text) {
  const t = text.trim();
  if (!/^[+-]?\d+$/.test(t)) throw new SongError("bad default");
  return parseInt(t, 10);
}

export function parseRtttl(text) {
  const parts = text.trim().split(":");
  if (parts.length !== 3) throw new SongError("RTTTL needs three ':'-separated sections: name, defaults, notes");
  const [name, defaults, body] = parts.map((p) => p.trim());

  let d = 4, o = 6, b = 63;               // the format's own defaults
  for (const item of defaults.split(",").map((x) => x.trim()).filter(Boolean)) {
    const eq = item.indexOf("=");
    const key = (eq < 0 ? item : item.slice(0, eq)).trim().toLowerCase();
    let value;
    try { value = pyInt(eq < 0 ? "" : item.slice(eq + 1)); } catch (e) { throw new SongError(`bad default '${item}'`); }
    if (key === "d") d = value;
    else if (key === "o") o = value;
    else if (key === "b") b = value;
  }
  if (b <= 0 || d <= 0) throw new SongError("tempo and default duration must be positive");

  const wholeMs = 4 * 60000.0 / b;
  const notes = [];
  for (const token of body.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean)) {
    const m = NOTE.exec(token);
    if (!m) throw new SongError(`cannot read note '${token}'`);
    const [, durS, letter, sharp, dot1, octaveS, dot2] = m;
    const dur = durS ? parseInt(durS, 10) : d;
    if (dur <= 0) throw new SongError(`bad duration in '${token}'`);
    let ms = wholeMs / dur;
    if (dot1 || dot2) ms *= 1.5;
    if (letter === "p") { notes.push([null, ms]); continue; }
    const octave = octaveS ? parseInt(octaveS, 10) : o;
    const midi = 12 * (octave + 1) + PITCH[letter] + (sharp ? 1 : 0);
    notes.push([440.0 * 2 ** ((midi - 69) / 12.0), ms]);
  }
  if (!notes.length) throw new SongError("no notes");
  return {name, notes};
}
