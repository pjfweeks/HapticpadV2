// The browser version against tests/fixtures/expected.json: what the Python
// version makes of the same inputs, recorded by make_fixtures.py and checked
// against the Python version by selftest.py.  Both read one file, so neither
// can change on its own.  After an intended change, update both versions and
// run `python3 tests/make_fixtures.py`.  Run:
//   node --test configurator/tests/*.test.mjs
import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync, existsSync} from "node:fs";
import {join, dirname} from "node:path";
import {fileURLToPath} from "node:url";

import * as profiles from "../hp/webui/profiles.js";
import {toIcon, iconCoverage, MODES} from "../hp/webui/icons.js";
import {renderProfile} from "../hp/webui/preview.js";
import {FONT} from "../hp/webui/font5x7.js";
import {SMALL_FONT} from "../hp/webui/font3x5.js";
import * as kitty from "../hp/webui/kitty.js";
import {parseRtttl} from "../hp/webui/song.js";
import {writeZip, readZip} from "../hp/webui/backup.js";
import {LocalBackend} from "../hp/webui/local.js";
import {toBase64, fromBase64} from "../hp/webui/serial.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIGURATOR = join(HERE, "..");
const REPO = join(CONFIGURATOR, "..");
const WEBUI = join(CONFIGURATOR, "hp", "webui");
const EXPECTED = JSON.parse(readFileSync(join(HERE, "fixtures", "expected.json"), "utf8"));
const HINT = "if this change is intended, update the Python version too, then run python3 tests/make_fixtures.py";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

test("profiles parse, save and preview as recorded", () => {
  const iconDir = join(REPO, "sd-card", "profiles", "icons");
  for (const [name, want] of Object.entries(EXPECTED.profiles)) {
    const p = profiles.parse(readFileSync(join(CONFIGURATOR, want.input), "utf8"), name);
    assert.deepEqual(profiles.profileToJson(p), want.json, `${name}: ${HINT}`);
    assert.equal(profiles.serialize(p), want.serialized, `${name}: ${HINT}`);
    // ...and the page's round trip through JSON changes nothing.
    assert.equal(profiles.serialize(profiles.profileFromJson(want.json)), want.serialized, name);

    const icons = {};
    for (const b of p.buttons) {
      if (!b.icon) continue;
      const f = join(iconDir, b.icon);
      icons[b.icon] = existsSync(f) ? new Uint8Array(readFileSync(f)) : null;
    }
    assert.deepEqual(renderProfile(p, icons, 2, 7).toRows(), want.preview, `${name} preview: ${HINT}`);
  }
});

test("icons convert as recorded, in every mode", () => {
  for (const [name, want] of Object.entries(EXPECTED.icons)) {
    const img = {width: want.width, height: want.height, data: fromBase64(want.rgba)};
    for (const mode of MODES) {
      const got = toIcon(img, 128, mode);
      assert.equal(toBase64(got.data), want.modes[mode].data, `${name} ${mode}: ${HINT}`);
      assert.equal(got.mode, want.modes[mode].mode, `${name} ${mode}`);
      assert.equal(iconCoverage(got.data), want.modes[mode].coverage, `${name} ${mode}`);
    }
  }
});

test("the vocabulary is as recorded", async () => {
  assert.deepEqual(await new LocalBackend().api("/api/vocabulary"), EXPECTED.vocabulary, HINT);
});

test("the profile order file is as recorded", async () => {
  const {orderFileText} = await import("../hp/webui/local.js");
  assert.equal(orderFileText(EXPECTED.order_file.files), EXPECTED.order_file.text, HINT);
});

test("the font is as recorded", () => {
  assert.equal(sha256(FONT), EXPECTED.font_sha256, HINT);
  assert.equal(sha256(SMALL_FONT), EXPECTED.small_font_sha256, HINT);
});

test("Kitty mode's tune and files are as recorded", () => {
  const gifBytes = new Uint8Array(readFileSync(join(WEBUI, "cat.gif")));
  const rtttl = readFileSync(join(WEBUI, "cat.rtttl"), "utf8");
  // Frequencies to 6 places: engines may differ in the last digit of
  // 2 ** x.  The files, which carry whole hertz, must match exactly.
  const notes = parseRtttl(rtttl).notes;
  assert.equal(notes.length, EXPECTED.kitty.notes.length);
  notes.forEach(([hz, ms], i) => {
    const [wantHz, wantMs] = EXPECTED.kitty.notes[i];
    assert.ok(hz === wantHz || Math.abs(hz - wantHz) < 2e-6, `note ${i}: ${hz} vs ${wantHz}`);
    assert.ok(Math.abs(ms - wantMs) < 2e-6, `note ${i} length`);
  });
  const files = kitty.build(gifBytes, rtttl);
  assert.deepEqual(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, sha256(v)]).sort()),
    EXPECTED.kitty.files_sha256, HINT);
});

test("kitty's rounding is Python's", () => {
  assert.deepEqual([0.5, 1.5, 2.5, 2.4999, 2.5001, 107.5].map(kitty.pyRound), [0, 2, 2, 2, 3, 108]);
});

test("a backup made by the Python version restores here, and ours round-trip", async () => {
  const theirs = await readZip(new Uint8Array(readFileSync(join(HERE, "fixtures", "backup.zip"))));
  assert.deepEqual(Object.fromEntries(Object.entries(theirs).map(([k, v]) => [k, sha256(v)]).sort()),
    EXPECTED.backup.files_sha256, HINT);
  const ours = await readZip(await writeZip(Object.entries(theirs).map(([k, v]) => [k.slice(1), v])));
  assert.deepEqual(Object.keys(ours).sort(), Object.keys(theirs).sort());
  for (const k of Object.keys(theirs)) assert.equal(toBase64(ours[k]), toBase64(theirs[k]), k);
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
