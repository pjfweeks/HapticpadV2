// Tests for hp/webui/demo.js, the pretend pad, through the same PadLink and
// LocalBackend the page uses.  Run:
//   node --test configurator/tests/
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync, readdirSync} from "node:fs";
import {join, dirname} from "node:path";
import {fileURLToPath} from "node:url";

import {connectDemo, demoPad, DEMO_FIRMWARE, DEMO_DEVICE} from "../hp/webui/demo.js";
import {LocalBackend} from "../hp/webui/local.js";
import {fromBase64} from "../hp/webui/serial.js";
import {readZip} from "../hp/webui/backup.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
const STARTER = JSON.parse(readFileSync(join(HERE, "..", "hp", "webui", "starter.json"), "utf8")).files;
const starter = Object.fromEntries(Object.entries(STARTER).map(([p, b64]) => [p, fromBase64(b64)]));

// The pad is made once for the page; Node has no fetch for files, so give
// it the starter set first.  Later connections reuse the same pad.
const pad = await demoPad(starter);
const text = (bytes) => new TextDecoder().decode(bytes);
const bytes = (s) => new TextEncoder().encode(s);

async function link() {
  const logs = [];
  const conn = await connectDemo({onLog: (l) => logs.push(l)});
  return {link: conn.link, logs, close: conn.close};
}

test("starter.json is sd-card/, file for file", () => {
  const onDisk = [];
  const walk = (dir, rel) => {
    for (const e of readdirSync(dir, {withFileTypes: true})) {
      if (e.isDirectory()) walk(join(dir, e.name), rel + "/" + e.name);
      else onDisk.push(rel + "/" + e.name);
    }
  };
  walk(join(REPO, "sd-card"), "");
  assert.deepEqual(Object.keys(STARTER).sort(), onDisk.sort());
  for (const path of onDisk) {
    assert.deepEqual(starter[path], new Uint8Array(readFileSync(join(REPO, "sd-card", path))), path);
  }
});

test("it says who it is, as the firmware does", async () => {
  const {link: l, close} = await link();
  assert.equal(await l.ping(), `HapticPad ${DEMO_FIRMWARE} proto=1`);
  const info = await l.info();
  assert.equal(info.version, DEMO_FIRMWARE);
  assert.equal(info.sd, "missing");
  assert.equal(info.buttons, "6");
  assert.equal(info.max_steps, "8");
  assert.equal(Number(info.profiles), readdirSync(join(REPO, "sd-card", "profiles")).filter((f) => f.endsWith(".txt")).length);
  const status = await l.status();
  assert.equal(status.foc_ready, "1");
  assert.ok(Number(status.uptime_ms) >= 0);
  await close();
});

test("profiles in the pad's order, on the one config.txt names", async () => {
  const {link: l, close} = await link();
  const list = await l.profiles();
  const files = list.map((p) => p.file);
  assert.deepEqual(files, [...files].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
  const last = /last_profile=(.*)/.exec(text(starter["/config.txt"]))[1].trim();
  assert.equal(list.find((p) => p.active).file, last);

  // order.cfg puts the files it names first; RESCAN reads it.
  await l.writeFile("/profiles/order.cfg", bytes("# mine\nmac-zoom.txt\nnope.txt\nEXCEL.TXT\n"));
  await l.rescan();
  const ordered = (await l.profiles()).map((p) => p.file);
  assert.deepEqual(ordered.slice(0, 2), ["mac-zoom.txt", "excel.txt"]);
  await l.delete("/profiles/order.cfg");
  await l.rescan();
  await close();
});

test("files: written, read back, listed, found whatever the case", async () => {
  const {link: l, logs, close} = await link();
  const body = bytes("name=Demo test\nbtn1_label=Hi\nbtn1_action=TEXT:hi\n");
  assert.equal(await l.writeFile("/PROFILES/demo-test.txt", body), body.length);
  assert.deepEqual(await l.readFile("/profiles/DEMO-TEST.txt"), body);
  const entry = (await l.listdir("/profiles")).find((e) => e.name === "demo-test.txt");
  assert.deepEqual(entry, {name: "demo-test.txt", size: body.length, dir: false});
  assert.ok(logs.some((line) => /wrote \/PROFILES\/demo-test\.txt/.test(line)));

  // A new profile shows only after RESCAN, as on the pad.
  assert.ok(!(await l.profiles()).some((p) => p.file === "demo-test.txt"));
  await l.rescan();
  assert.ok((await l.profiles()).some((p) => p.file === "demo-test.txt"));
  assert.equal((await l.expect("PROFILE demo-test.txt")).message, "Demo test");

  await l.delete("/profiles/demo-test.txt");
  await l.rescan();
  assert.equal((await l.profiles()).find((p) => p.active).index, 0);   // its profile gone: the first
  await close();
});

test("the flash's limits and errors", async () => {
  const {link: l, close} = await link();
  await assert.rejects(l.writeFile("/big.bin", new Uint8Array(4097)), /larger than 4096 bytes; nothing written/);
  await assert.rejects(l.writeFile("/no/such/dir.txt", bytes("x")), /littlefs error -2/);
  await assert.rejects(l.readFile("/missing.txt"), /open \/missing\.txt: not found/);
  await assert.rejects(l.delete("/profiles"), /littlefs error -39/);
  await l.mkdir("/profiles");                                  // already there: fine
  assert.match((await l.command("READ /my file")).message, /cannot contain spaces/);
  assert.match((await l.command("READ /" + "x".repeat(64))).message, /longer than 63/);
  assert.equal((await l.command("x".repeat(512))).message, "line longer than 511 characters");
  assert.equal((await l.command("LIST sd:/")).message, "no SD card");
  assert.equal((await l.command("IMPORT")).message, "no SD card");
  assert.match((await l.command("FROB")).message, /unknown command 'FROB'/);
  await close();
});

test("settings: refused out of range, written as config.txt", async () => {
  const {link: l, close} = await link();
  assert.match((await l.command("SET haptic_detents 0")).message, /bad value for haptic_detents/);
  assert.match((await l.command("SET nonsense 1")).message, /unknown key 'nonsense'/);
  await l.set("haptic_detents", "200");
  await l.set("led_primary", "255, 0, 16");
  await l.set("boot_chime", "Dusk");
  const config = await l.settingsText();
  assert.match(config, /^haptic_detents=200$/m);
  assert.match(config, /^led_primary=#FF0010$/m);
  assert.match(config, /^boot_chime=7$/m);
  assert.equal(text(await l.readFile("/config.txt")), config);
  assert.equal((await l.command("GET flip")).data[0], "display_flip\t1");
  await l.set("haptic_detents", "24");
  await close();
});

test("TEST says what it would send; the motor's commands need a real pad", async () => {
  const {link: l, close} = await link();
  assert.equal((await l.testAction("TEXT:hello  there")).message, "sent TEXT:hello there");
  assert.equal((await l.testAction("CTRL+C")).message, "sent CTRL+C");
  for (const c of ["TONE 440", "TONE CHIME wake 50", "SHOW /kitty", "TUNE", "SCOPE", "REBOOT", "BOOTSEL"]) {
    assert.equal((await l.command(c)).ok, false, c);
  }
  await close();
});

test("the page's backend runs on it: profiles, saving, backup", async () => {
  const backend = new LocalBackend();
  const {greeting} = await backend.api("/api/connect", {port: DEMO_DEVICE});
  assert.match(greeting, /^HapticPad /);
  const {profiles} = await backend.api("/api/profiles");
  const first = profiles[0].file;
  const {profile} = await backend.api(`/api/profile?file=${first}`);
  profile.buttons[0].label = "Changed";
  const saved = await backend.api("/api/profile/save", {profile});
  assert.equal(saved.filename, first);
  assert.equal((await backend.api(`/api/profile?file=${first}`)).profile.buttons[0].label, "Changed");
  const {icons} = await backend.api("/api/icons");
  assert.ok(icons.length > 10);

  const backup = await backend.api("/api/backup", {});
  const files = await readZip(fromBase64(backup.data));
  assert.equal(Object.keys(files).length, pad.flash.fileCount());
  await backend.api("/api/disconnect", {});
});

test("FACTORY YES brings back the starter set", async () => {
  const {link: l, close} = await link();
  assert.match((await l.command("FACTORY")).message, /send FACTORY YES/);
  const reply = await l.expect("FACTORY YES");
  assert.equal(reply.message, `${Object.keys(starter).length} files`);
  assert.deepEqual(await l.readFile("/config.txt"), starter["/config.txt"]);
  await close();
});
