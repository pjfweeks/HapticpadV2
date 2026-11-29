// The browser version must do exactly what the Python configurator does.
// Each test runs both on the same input (py_reference.py prints Python's
// answer) and requires the same result.  Needs python3.  Run:
//   node --test configurator/tests/
import {test} from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync, readdirSync, writeFileSync, mkdtempSync} from "node:fs";
import {join, dirname} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";

import * as profiles from "../hp/webui/profiles.js";
import {toIcon, iconCoverage, MODES} from "../hp/webui/icons.js";
import {renderProfile} from "../hp/webui/preview.js";
import {FONT} from "../hp/webui/font5x7.js";
import * as kitty from "../hp/webui/kitty.js";
import {parseRtttl} from "../hp/webui/song.js";
import {decodeGif} from "../hp/webui/gif.js";
import {writeZip, readZip} from "../hp/webui/backup.js";
import {toBase64, fromBase64} from "../hp/webui/serial.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
const STARTER = join(REPO, "sd-card", "profiles");
const WEBUI = join(HERE, "..", "hp", "webui");

const py = (...args) => JSON.parse(execFileSync("python3", [join(HERE, "py_reference.py"), ...args], {maxBuffer: 64 << 20}).toString());

/* Profiles: the starter set, plus a file written to hit every odd corner. */
const EDGE_CASE = `# a hand-written profile
[section headers are ignored]
name = Odd one
colour=#FF8800
LED=Breath
wheel=4points
hap_str=1.5
wheel_cw=CTRL+RIGHT
btn1_label=Paste,then
btn1_action=CTRL+V,250;TEXT:a,b,c;ENTER , 10;
btn2_icon=copy.bin
btn7_label=ignored: there is no button 7
btn3_action=A;B;C;D;E;F;G;H;I;J
unknown_key = kept verbatim
; a comment
=no key
`;

function profileFiles() {
  const dir = mkdtempSync(join(tmpdir(), "hp-parity-"));
  const edge = join(dir, "edge.txt");
  writeFileSync(edge, EDGE_CASE);
  return [...readdirSync(STARTER).filter((f) => f.endsWith(".txt")).map((f) => join(STARTER, f)), edge];
}

test("profiles parse and save exactly as in Python", () => {
  for (const file of profileFiles()) {
    const want = py("profile", file);
    const p = profiles.parse(readFileSync(file, "utf8"), file.split("/").pop());
    assert.deepEqual(profiles.profileToJson(p), want.json, file);
    assert.equal(profiles.serialize(p), want.serialized, file);
    // ...and survive the page's round trip through JSON.
    assert.equal(profiles.serialize(profiles.profileFromJson(want.json)), want.serialized, file);
  }
});

test("the screen preview has Python's pixels", () => {
  for (const file of profileFiles()) {
    const want = py("preview", file, join(STARTER, "icons"));
    const icons = Object.fromEntries(Object.entries(want.icons).map(([k, v]) => [k, v ? fromBase64(v) : null]));
    const p = profiles.parse(readFileSync(file, "utf8"), file.split("/").pop());
    assert.deepEqual(renderProfile(p, icons, 2, 7).toRows(), want.rows, file);
  }
});

test("icon conversion gives Python's 72 bytes in every mode", () => {
  const dir = join(REPO, "assets", "icons-png");
  const pngs = readdirSync(dir).filter((f) => f.endsWith(".png")).sort().filter((_, i) => i % 15 === 0);
  assert.ok(pngs.length >= 5);
  for (const f of pngs) {
    const want = py("icon", join(dir, f));
    const img = {width: want.width, height: want.height, data: fromBase64(want.rgba)};
    for (const mode of MODES) {
      const got = toIcon(img, 128, mode);
      assert.equal(toBase64(got.data), want[mode].data, `${f} ${mode}`);
      assert.equal(got.mode, want[mode].mode, `${f} ${mode}`);
      assert.equal(iconCoverage(got.data), want[mode].coverage);
    }
  }
});

test("the vocabulary (wheel functions, LED modes, limits) matches the Python version's", async () => {
  const {LocalBackend} = await import("../hp/webui/local.js");
  assert.deepEqual(await new LocalBackend().api("/api/vocabulary"), py("vocabulary"));
});

test("the font matches the Python copy", () => {
  assert.equal(toBase64(FONT), py("font").font);
});

test("Kitty mode builds the same files, byte for byte", () => {
  const want = py("kitty");
  const gifBytes = new Uint8Array(readFileSync(join(WEBUI, "cat.gif")));
  const rtttl = readFileSync(join(WEBUI, "cat.rtttl"), "utf8");
  const frames = decodeGif(gifBytes);
  assert.deepEqual(frames.map((f) => [f.image.data.length, f.delay]), want.frames.map((f) => [fromBase64(f.rgba).length, f.delay]));
  frames.forEach((f, i) => assert.equal(toBase64(f.image.data), want.frames[i].rgba, `frame ${i}`));
  // Frequencies to within a billionth: JavaScript engines and Python may
  // differ in the last digit of 2 ** x.  The pad gets whole hertz, and the
  // files below, which carry them, must match byte for byte.
  const notes = parseRtttl(rtttl).notes;
  assert.equal(notes.length, want.notes.length);
  notes.forEach(([hz, ms], i) => {
    const [wantHz, wantMs] = want.notes[i];
    assert.ok(hz === wantHz || Math.abs(hz - wantHz) <= 1e-9 * wantHz, `note ${i}: ${hz} vs ${wantHz}`);
    assert.ok(Math.abs(ms - wantMs) <= 1e-9 * wantMs, `note ${i} length`);
  });
  const files = kitty.build(gifBytes, rtttl);
  assert.deepEqual(Object.keys(files).sort(), Object.keys(want.files).sort());
  for (const [name, data] of Object.entries(files)) assert.equal(toBase64(data), want.files[name], name);
});

test("kitty's rounding is Python's", () => {
  assert.deepEqual([0.5, 1.5, 2.5, 2.4999, 2.5001, 107.5].map(kitty.pyRound), [0, 2, 2, 2, 3, 108]);
});

test("a backup made here restores in Python, and one made in Python here", async () => {
  const files = [["config.txt", new TextEncoder().encode("boot_chime=6\n".repeat(30))],
    ["profiles/a.txt", new TextEncoder().encode("name=A\n")], ["profiles/icons/a.bin", new Uint8Array(72).map((_, i) => i)]];
  const zip = await writeZip(files);
  const path = join(mkdtempSync(join(tmpdir(), "hp-zip-")), "b.zip");
  writeFileSync(path, zip);
  const fromPython = py("zip_read", path);
  assert.deepEqual(Object.keys(fromPython).sort(), ["/config.txt", "/profiles/a.txt", "/profiles/icons/a.bin"]);
  for (const [name, data] of files) assert.equal(fromPython["/" + name], toBase64(data));

  const theirs = fromBase64(py("zip_make").zip);
  const read = await readZip(theirs);
  assert.equal(new TextDecoder().decode(read["/config.txt"]), "boot_chime=6\n".repeat(20));
  assert.deepEqual([...read["/profiles/icons/a.bin"]], [...Array(72).keys()]);
});

test("a bad backup is refused before anything is written", async () => {
  const bad = async (entries) => readZip(await writeZip(entries.map(([n, d]) => [n, new TextEncoder().encode(d)])));
  await assert.rejects(bad([["config.txt", ""], ["../x.txt", ""]]), /unsafe path/);
  await assert.rejects(bad([["config.txt", ""], ["big.bin", "x".repeat(5000)]]), /up to 4096/);
  await assert.rejects(bad([["profiles/a.txt", ""]]), /no config.txt/);
  await assert.rejects(readZip(new TextEncoder().encode("not a zip")), /not a zip/);
  const skipped = await bad([["config.txt", "x"], ["__MACOSX/._a.txt", "junk"]]);
  assert.deepEqual(Object.keys(skipped), ["/config.txt"]);
});
