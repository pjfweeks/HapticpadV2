/* kitty.js - Kitty mode: cat.gif on the pad's screen, cat.rtttl through the
 * motor.  The port of hp/kitty.py: the same files for the firmware's SHOW
 * command (firmware/src/show.h), byte for byte, written to /kitty unless
 * the pad already has them.
 */

import {decodeGif} from "./gif.js";
import {parseRtttl} from "./song.js";
import {crc32} from "./backup.js";

export const CARD_DIR = "/kitty";
export const SCREEN_W = 128, SCREEN_H = 64;
export const MAX_FRAMES = 16;       // HP_SHOW_MAX_FRAMES
export const MAX_NOTES = 1000;      // HP_SHOW_MAX_NOTES
export const SECONDS = 30;

export class KittyError extends Error {}

/* Python's round(): halves go to the even neighbour. */
export function pyRound(x) {
  const f = Math.floor(x), diff = x - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/* Fits a frame onto the 128x64 screen, lit where the GIF is light. */
export function frameToXbm(img) {
  const scale = Math.min(SCREEN_W / img.width, SCREEN_H / img.height);
  const w = Math.max(1, Math.trunc(img.width * scale)), h = Math.max(1, Math.trunc(img.height * scale));
  const ox = Math.floor((SCREEN_W - w) / 2), oy = Math.floor((SCREEN_H - h) / 2);
  const out = new Uint8Array(SCREEN_W * SCREEN_H / 8);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(img.height - 1, Math.trunc(y / scale));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(img.width - 1, Math.trunc(x / scale));
      const i = (sy * img.width + sx) * 4, d = img.data;
      if (d[i + 3] >= 128 && Math.floor((d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000) >= 128) {
        const px = ox + x, py = oy + y;
        out[py * (SCREEN_W / 8) + (px >> 3)] |= 1 << (px & 7);
      }
    }
  }
  return out;
}

const le16 = (v) => [v & 255, (v >> 8) & 255];

/* Returns {name on the pad: Uint8Array} for the SHOW folder. */
export function build(gifBytes, rtttlText) {
  let frames;
  try { frames = decodeGif(gifBytes); } catch (err) { throw new KittyError(`cannot read the GIF: ${err.message}`); }
  frames = frames.slice(0, MAX_FRAMES);

  const notes = parseRtttl(rtttlText).notes.slice(0, MAX_NOTES);
  const tune = [72, 80, 84, 85, ...le16(notes.length), 0, 0];          // "HPTU", count, reserved
  for (const [hz, ms] of notes) tune.push(...le16(hz ? pyRound(hz) : 0), ...le16(Math.min(65535, pyRound(ms))));

  const files = {};
  frames.forEach((f, i) => { files[`f${i}.bin`] = frameToXbm(f.image); });
  files["tune.bin"] = new Uint8Array(tune);

  // The checksum covers everything else, so a matching anim.bin on the pad
  // means the whole folder is already there.  Sorted as Python sorts.
  let crc = 0;
  for (const name of Object.keys(files).sort()) crc = crc32(files[name], crc);
  const anim = [72, 80, 65, 78, 1, frames.length, 0, 0, crc & 255, (crc >>> 8) & 255, (crc >>> 16) & 255, (crc >>> 24) & 255];
  for (const f of frames) anim.push(...le16(Math.max(20, Math.min(65535, f.delay))));
  files["anim.bin"] = new Uint8Array(anim);
  return files;
}

const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/* Writes the folder unless the pad already has it; true if it wrote. */
export async function upload(link, files) {
  try {
    if (same(await link.readFile(`${CARD_DIR}/anim.bin`), files["anim.bin"])) return false;
  } catch (err) { /* not there yet */ }
  await link.mkdir(CARD_DIR);
  for (const name of Object.keys(files).sort()) {
    if (name !== "anim.bin") await link.writeFile(`${CARD_DIR}/${name}`, files[name]);
  }
  // Last, so an interrupted upload never looks complete.
  await link.writeFile(`${CARD_DIR}/anim.bin`, files["anim.bin"]);
  return true;
}

/* Fetches the two files from beside the page. */
export async function loadAssets(base = "./") {
  const get = async (name) => {
    const r = await fetch(base + name);
    if (!r.ok) throw new KittyError(`kitty mode needs ${name} beside the page`);
    return r;
  };
  const gif = new Uint8Array(await (await get("cat.gif")).arrayBuffer());
  const rtttl = await (await get("cat.rtttl")).text();
  return [gif, rtttl];
}

export async function start(link, volume) {
  const files = build(...(await loadAssets()));
  const uploaded = await upload(link, files);
  const v = Math.max(0, Math.min(100, Math.trunc(volume)));
  const reply = await link.expect(`SHOW ${CARD_DIR} ${v} ${SECONDS}`, 8000);
  return {uploaded, message: reply.message};
}
