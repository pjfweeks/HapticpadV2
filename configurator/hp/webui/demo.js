/* demo.js - a pretend HapticPad, for trying the page without one.
 *
 * It answers the pad's line protocol (docs/serial-protocol.md) from files
 * kept in memory, so everything above it - PadLink, local.js and the whole
 * page - runs exactly as it does with a real pad.  It starts with the
 * starter set, sd-card/, as a pad does after FACTORY YES; starter.json is
 * that folder packed by tests/make_starter.py.  Nothing is kept: reloading
 * the page starts again from the starter set.
 *
 * What it follows from the firmware:
 *   cdc_protocol.c  the commands, their replies and their error messages
 *   settings.c      the settings, their ranges and config.txt as written
 *   profile.c       which files are profiles, their order and order.cfg
 *   storage.c       the flash's files: one spelling a name whatever the
 *                   case, the 4096-byte limit, and its errors
 * What it does not do: anything that needs the hardware.  It has no motor
 * (TONE, TUNE, SCOPE, SHOW), no SD card (IMPORT and EXPORT say so, as a pad
 * without one does), it cannot restart, and TEST only says what it would
 * send: the page shows that instead of typing on the computer.  TEST takes
 * any action; the page checks actions before it sends them.
 */

import {PadLink, toBase64, fromBase64} from "./serial.js";
import {LED_MODES} from "./profiles.js";

export const DEMO_DEVICE = "demo";
/* The firmware this pretends to be: HP_FW_VERSION in firmware/src/board.h
 * (selftest.py checks they agree). */
export const DEMO_FIRMWARE = "2.1.1";
const PROTO = 1;

const LINE_MAX = 511;
const PATH_MAX = 63;               // HP_PATH_LEN - 1
const FILE_MAX = 4096;             // HP_FILE_BUF_BYTES
const MAX_PROFILES = 32;
const FS_TOTAL = 15 * 1024 * 1024; // 16 MB chip less the 1 MB for firmware
const FS_BLOCK = 4096;
const PROFILE_DIR = "/profiles";
const ORDER_FILE = "/profiles/order.cfg";
const CONFIG_PATH = "/config.txt";
const BOOT_CHIMES = ["rise", "bloom", "dingdong", "herald", "sparkle", "wake", "dusk", "bounce", "answer", "shimmer"];
const NO_MOTOR = "the demo pad has no motor or screen; this needs a real HapticPad";

const lower = (s) => s.toLowerCase();
/* strcasecmp's order: ASCII, letters compared as lower case. */
const caseCompare = (a, b) => { const x = lower(a), y = lower(b); return x < y ? -1 : x > y ? 1 : 0; };
const hex6 = (n) => "#" + n.toString(16).toUpperCase().padStart(6, "0");

/* --- the flash ---------------------------------------------------------- */

/* Paths as storage.c sees them: found whatever their case, kept in the
 * spelling they were first written with. */
class Flash {
  constructor() { this.entries = new Map(); }       // lower-case path -> {path, dir, data}

  static clean(path) {
    return "/" + String(path).split("/").filter(Boolean).join("/");
  }

  static parent(path) {
    const i = path.lastIndexOf("/");
    return i <= 0 ? "/" : path.slice(0, i);
  }

  get(path) {
    const p = Flash.clean(path);
    if (p === "/") return {path: "/", dir: true};
    return this.entries.get(lower(p)) || null;
  }

  isDir(path) { const e = this.get(path); return !!(e && e.dir); }

  list(dir) {
    const d = this.get(dir);
    if (!d || !d.dir) return null;
    const prefix = d.path === "/" ? "/" : lower(d.path) + "/";
    return [...this.entries.values()]
      .filter((e) => lower(e.path).startsWith(prefix) && !e.path.slice(prefix.length).includes("/"))
      .map((e) => ({name: e.path.slice(prefix.length), size: e.dir ? 0 : e.data.length, dir: e.dir}));
  }

  /* These return "" or the error storage.c would set. */
  read(path) {
    const e = this.get(path);
    if (!e) return {error: `open ${path}: not found`};
    if (e.dir) return {error: "open: littlefs error -21"};
    return {data: e.data};
  }

  write(path, data) {
    const p = Flash.clean(path);
    const e = this.get(p);
    if (e && e.dir) return "open for write: littlefs error -21";
    if (!this.isDir(Flash.parent(p))) return "open for write: littlefs error -2";
    const real = e ? e.path : this._respell(p);
    this.entries.set(lower(p), {path: real, dir: false, data: new Uint8Array(data)});
    return "";
  }

  mkdir(path) {
    const p = Flash.clean(path);
    if (this.get(p)) return "";                          // already there
    if (!this.isDir(Flash.parent(p))) return "mkdir: littlefs error -2";
    this.entries.set(lower(p), {path: this._respell(p), dir: true});
    return "";
  }

  delete(path) {
    const p = Flash.clean(path);
    const e = this.get(p);
    if (!e || p === "/") return `delete ${path}: not found`;
    if (e.dir && this.list(p).length) return "delete: littlefs error -39";
    this.entries.delete(lower(p));
    return "";
  }

  /* A new name inside existing folders keeps the folders' own spelling. */
  _respell(p) {
    const parent = Flash.parent(p);
    const name = p.slice(parent === "/" ? 1 : parent.length + 1);
    const dir = this.get(parent);
    return (dir.path === "/" ? "" : dir.path) + "/" + name;
  }

  fileCount() { return [...this.entries.values()].filter((e) => !e.dir).length; }

  free() {
    let blocks = 2;                                      // littlefs's superblocks
    for (const e of this.entries.values()) blocks += e.dir ? 1 : Math.max(1, Math.ceil(e.data.length / FS_BLOCK));
    return Math.max(0, FS_TOTAL - blocks * FS_BLOCK);
  }

  /* FACTORY YES: everything gone, the starter set back.  Returns the count. */
  reset(starter) {
    this.entries.clear();
    let n = 0;
    for (const [path, data] of Object.entries(starter)) {
      const parts = Flash.clean(path).split("/").filter(Boolean);
      for (let i = 1; i < parts.length; i++) this.mkdir("/" + parts.slice(0, i).join("/"));
      if (!this.write(path, data)) n++;
    }
    return n;
  }
}

/* --- settings, as settings.c --------------------------------------------- */

const INT = /^\s*[+-]?\d+\s*$/;
const FLOAT = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/;
const BOOL = {"1": true, "true": true, "on": true, "yes": true, "0": false, "false": false, "off": false, "no": false};

function intIn(value, lo, hi) {
  if (!INT.test(value)) return null;
  const v = parseInt(value, 10);
  return v >= lo && v <= hi ? v : null;
}

function colour(value) {
  if (value.includes(",")) {
    const m = /^\s*([+-]?\d+)\s*,\s*([+-]?\d+)\s*,\s*([+-]?\d+)\s*$/.exec(value);
    if (!m) return null;
    const [r, g, b] = m.slice(1).map(Number);
    if ([r, g, b].some((c) => c < 0 || c > 255)) return null;
    return (r << 16) | (g << 8) | b;
  }
  const m = /^(?:#|0[xX])?([0-9a-fA-F]{6})\s*$/.exec(value);
  return m ? parseInt(m[1], 16) : null;
}

const SETTING_KEYS = ["contrast", "display_flip", "flip", "screensaver_sec", "screensaver",
  "led_mode", "led_brightness", "led_primary", "led_secondary", "haptic_strength", "haptic_detents",
  "encoder_invert", "sound_volume", "boot_chime", "log_level", "last_profile"];
const LOG_LEVELS = ["error", "warn", "info", "debug"];

function defaults() {
  return {contrast: 223, flip: true, screensaver_sec: 120, led_mode: "rainbow", led_brightness: 128,
    led_primary: 0x00FF00, led_secondary: 0x0000FF, haptic_strength: 1.0, haptic_detents: 24,
    encoder_invert: false, sound_volume: 0, boot_chime: 6, log_level: "info", last_profile: ""};
}

/* Changes one setting; false if the key or the value is refused. */
function setSetting(cfg, key, value) {
  let v;
  switch (key) {
    case "contrast": if ((v = intIn(value, 0, 255)) === null) return false; cfg.contrast = v; break;
    case "display_flip": case "flip":
      if (!(lower(value) in BOOL)) return false; cfg.flip = BOOL[lower(value)]; break;
    case "screensaver_sec": case "screensaver":
      if ((v = intIn(value, 0, 65535)) === null) return false; cfg.screensaver_sec = v; break;
    case "led_mode": {
      const m = LED_MODES.find((name) => lower(name) === lower(value));
      if (!m) return false; cfg.led_mode = m; break;
    }
    case "led_brightness": if ((v = intIn(value, 0, 255)) === null) return false; cfg.led_brightness = v; break;
    case "led_primary": case "led_secondary":
      if ((v = colour(value)) === null) return false; cfg[key] = v; break;
    case "haptic_strength":
      if (!FLOAT.test(value) || (v = parseFloat(value)) < 0.2 || v > 5.0) return false; cfg.haptic_strength = v; break;
    case "haptic_detents": if ((v = intIn(value, 1, 200)) === null) return false; cfg.haptic_detents = v; break;
    case "encoder_invert":
      if (!(lower(value) in BOOL)) return false; cfg.encoder_invert = BOOL[lower(value)]; break;
    case "sound_volume": if ((v = intIn(value, 0, 100)) === null) return false; cfg.sound_volume = v; break;
    case "boot_chime":
      v = intIn(value, 1, BOOT_CHIMES.length);
      if (v === null) v = BOOT_CHIMES.indexOf(lower(value)) + 1 || null;
      if (v === null) return false;
      cfg.boot_chime = v; break;
    case "log_level":
      if (!LOG_LEVELS.includes(lower(value))) return false; cfg.log_level = lower(value); break;
    case "last_profile":
      if (/[/\\]/.test(value) || value.length > PATH_MAX) return false; cfg.last_profile = value; break;
    default: return false;
  }
  return true;
}

/* config.txt exactly as hp_settings_serialize() writes it. */
function serializeSettings(c) {
  return "# HapticPad configuration\n" +
    "# Written by the firmware; safe to edit by hand or from the configurator.\n" +
    "\n" +
    "# --- display ---\n" +
    `contrast=${c.contrast}\n` +
    `display_flip=${c.flip ? 1 : 0}\n` +
    `screensaver_sec=${c.screensaver_sec}\n` +
    "\n" +
    "# --- LED ring ---\n" +
    "# led_mode: off solid rainbow breath bands halo reactive profile\n" +
    `led_mode=${c.led_mode}\n` +
    `led_brightness=${c.led_brightness}\n` +
    `led_primary=${hex6(c.led_primary)}\n` +
    `led_secondary=${hex6(c.led_secondary)}\n` +
    "\n" +
    "# --- haptics ---\n" +
    `haptic_strength=${c.haptic_strength.toFixed(2)}\n` +
    `haptic_detents=${c.haptic_detents}\n` +
    `encoder_invert=${c.encoder_invert ? 1 : 0}\n` +
    "# sound_volume: 0-100, chimes played through the motor (experimental)\n" +
    `sound_volume=${c.sound_volume}\n` +
    "# boot_chime: 1-10, rise bloom dingdong herald sparkle wake dusk bounce answer shimmer\n" +
    `boot_chime=${c.boot_chime}\n` +
    "\n" +
    "# --- system ---\n" +
    `log_level=${c.log_level}\n` +
    `last_profile=${c.last_profile}\n`;
}

/* key=value lines, '#' comments: what ini.c hands to settings.c. */
function iniPairs(text) {
  const out = [];
  for (let line of text.split("\n")) {
    line = line.replace(/\r$/, "").trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const eq = line.indexOf("=");
    if (eq > 0) out.push([line.slice(0, eq).trim(), line.slice(eq + 1).trim()]);
  }
  return out;
}

/* --- the pad ------------------------------------------------------------- */

class DemoPad {
  constructor(starter) {
    this.starter = starter;
    this.flash = new Flash();
    this.flash.reset(starter);
    this.bootedAt = Date.now();
    this.logLines = [];
    this.reloadEverything();
  }

  /* --- what the firmware does at boot, RELOAD and after FACTORY --- */

  log(level, tag, text) {
    const ms = Date.now() - this.bootedAt;
    const levelOk = LOG_LEVELS.indexOf(level === "E" ? "error" : level === "W" ? "warn" : level === "I" ? "info" : "debug")
      <= LOG_LEVELS.indexOf(this.cfg ? this.cfg.log_level : "info");
    if (levelOk) this.logLines.push(`[${String(Math.floor(ms / 1000)).padStart(7)}.${String(ms % 1000).padStart(3, "0")} ${level}/${tag}] ${text}`);
  }

  loadSettings() {
    this.cfg = defaults();
    const r = this.flash.read(CONFIG_PATH);
    if (r.error) { this.saveSettings(); return; }
    for (const [key, value] of iniPairs(new TextDecoder().decode(r.data))) {
      if (!setSetting(this.cfg, key, value)) this.log("W", "cfg", `ignoring '${key}=${value}'`);
    }
  }

  saveSettings() {
    this.flash.write(CONFIG_PATH, new TextEncoder().encode(serializeSettings(this.cfg)));
    this.log("I", "cfg", "settings saved");
  }

  scanProfiles() {
    if (!this.flash.get(PROFILE_DIR)) this.flash.mkdir(PROFILE_DIR);
    const files = (this.flash.list(PROFILE_DIR) || [])
      .filter((e) => !e.dir && /.\.(txt|ini)$/i.test(e.name))
      .map((e) => e.name)
      .slice(0, MAX_PROFILES)
      .sort(caseCompare);
    // order.cfg: the files it names first, in its order; the rest after.
    const order = this.flash.read(ORDER_FILE);
    if (!order.error) {
      let placed = 0;
      for (const raw of new TextDecoder().decode(order.data).split("\n")) {
        const line = raw.trim();
        if (!line || line.startsWith("#") || placed >= files.length) continue;
        const i = files.findIndex((f, k) => k >= placed && lower(f) === lower(line));
        if (i < 0) continue;
        files.splice(placed, 0, files.splice(i, 1)[0]);
        placed++;
      }
    }
    this.profiles = files;
  }

  /* The name= line, or the file name without its extension. */
  profileName(file) {
    const r = this.flash.read(`${PROFILE_DIR}/${file}`);
    if (!r.error) {
      for (const raw of new TextDecoder().decode(r.data).split("\n")) {
        const m = /^[ \t]*name[ \t]*=[ \t]*(.*?)[\r \t]*$/i.exec(raw);
        if (m) return m[1] || file.replace(/\.[^.]*$/, "");
      }
    }
    return file.replace(/\.[^.]*$/, "");
  }

  loadByName(file) {
    const i = this.profiles.findIndex((f) => lower(f) === lower(file || ""));
    if (i < 0) return false;
    this.active = i;
    return true;
  }

  reloadEverything() {
    this.loadSettings();
    this.scanProfiles();
    this.active = 0;
    if (this.profiles.length && !this.loadByName(this.cfg.last_profile)) this.active = 0;
  }

  /* --- the protocol --- */

  /* One line from the computer; returns what the pad sends back. */
  handleLine(line) {
    if (this.writing) return this.writeLine(line);
    if (line.length > LINE_MAX) return `ERR line longer than ${LINE_MAX} characters\r\n`;
    return this.command(line);
  }

  writeLine(line) {
    const w = this.writing;
    if (line === ".") {
      this.writing = null;
      if (w.failed) {
        return `ERR bad base64, a line over ${LINE_MAX} characters, or a file larger than ${FILE_MAX} bytes; nothing written\r\n`;
      }
      const error = this.flash.write(w.path, new Uint8Array(w.bytes));
      if (error) return `ERR ${error}\r\n`;
      this.log("I", "cdc", `wrote ${w.path} (${w.bytes.length} bytes) from USB`);
      return `OK ${w.bytes.length}\r\n`;
    }
    if (w.failed) return "";
    if (line.length > LINE_MAX) { w.failed = true; return ""; }
    // A line at a time, as b64_append() in cdc_protocol.c decodes it.
    let acc = 0, bits = 0;
    for (const c of line) {
      if (c === "=" || c === " ") continue;
      const v = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".indexOf(c);
      if (v < 0) { w.failed = true; return ""; }
      acc = ((acc << 6) | v) & 0xFFFFFF;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        if (w.bytes.length >= FILE_MAX) { w.failed = true; return ""; }
        w.bytes.push((acc >> bits) & 0xFF);
      }
    }
    return "";
  }

  command(line) {
    // split() in cdc_protocol.c: verb, first word, and the rest as written.
    let verb = line, arg1 = null, rest = null;
    const sp = line.indexOf(" ");
    if (sp >= 0) {
      verb = line.slice(0, sp);
      const after = line.slice(sp + 1).replace(/^ +/, "");
      const sp2 = after.indexOf(" ");
      if (sp2 >= 0) { arg1 = after.slice(0, sp2); rest = after.slice(sp2 + 1).replace(/^ +/, ""); }
      else arg1 = after;
    }
    const ok = (msg) => (msg === undefined || msg === "" ? "OK\r\n" : `OK ${msg}\r\n`);
    const err = (msg) => `ERR ${msg}\r\n`;
    const data = (pairs) => pairs.map(([k, v]) => `+${k}\t${v}\r\n`).join("");
    const pathOk = (path) => {
      if (rest) return err("a path cannot contain spaces");
      const max = PATH_MAX + (/^sd:/i.test(path) ? 3 : 0);
      if (path.length > max) return err(`path longer than ${PATH_MAX} characters`);
      return "";
    };
    const base64Lines = (bytes) => {
      const b64 = toBase64(bytes);
      let out = "";
      for (let i = 0; i < b64.length; i += 76) out += "+" + b64.slice(i, i + 76) + "\r\n";
      return out;
    };

    switch (verb.toUpperCase()) {
      case "": return "";
      case "PING": return ok(`HapticPad ${DEMO_FIRMWARE} proto=${PROTO}`);
      case "INFO": {
        const free = this.flash.free();
        return data([["name", "HapticPad"], ["version", DEMO_FIRMWARE], ["protocol", PROTO], ["uid", "DEMO"],
          ["storage", "flash"], ["flash_chip", 16 * 1024 * 1024], ["first_boot", "starter"],
          ["flash_free", free], ["flash_total", FS_TOTAL], ["sd", "missing"],
          ["profiles", this.profiles.length], ["active", this.profiles[this.active] || ""],
          ["buttons", 6], ["max_steps", 8], ["icon", "32x32"]]) + ok();
      }
      case "STATUS":
        // A pad standing still on a desk.
        return data([["angle", "0.0000"], ["velocity", "0.0000"], ["voltage_q", "0.0000"], ["foc_hz", 10900],
          ["loop_gap_max_us", 110], ["foc_ready", 1], ["foc_fault", 0], ["ticks_cw", 0], ["ticks_ccw", 0],
          ["ticks_lost", 0], ["hid_queued", 0], ["hid_dropped", 0], ["hid_ready", 1], ["log_dropped", 0],
          ["cdc_dropped", 0], ["screen", 0], ["uptime_ms", Date.now() - this.bootedAt]]) + ok();
      case "CONFIG": {
        const bytes = new TextEncoder().encode(serializeSettings(this.cfg));
        return base64Lines(bytes) + ok(bytes.length);
      }
      case "GET": {
        if (!arg1) return err("usage: GET <key>");
        const key = arg1 === "flip" ? "display_flip" : arg1 === "screensaver" ? "screensaver_sec" : arg1;
        if (!SETTING_KEYS.includes(key)) return err(`unknown key '${arg1}'`);
        const found = iniPairs(serializeSettings(this.cfg)).find(([k]) => k === key);
        return found ? data([found]) + ok() : err(`${key} is not set`);
      }
      case "SET": {
        if (!arg1) return err("usage: SET <key> <value>");
        if (!setSetting(this.cfg, arg1, rest || "")) {
          return SETTING_KEYS.includes(arg1) ? err(`bad value for ${arg1}; see docs/configuration.md`) : err(`unknown key '${arg1}'`);
        }
        this.saveSettings();          // the pad saves about 2 s later
        return ok();
      }
      case "SAVE": this.saveSettings(); return ok();
      case "PROFILES":
        return this.profiles.map((f, i) => `+${i}\t${f}\t${i === this.active ? "active" : ""}\r\n`).join("") + ok(this.profiles.length);
      case "PROFILE": {
        if (!arg1) return err("the demo pad does not show the parsed profile; open it in the page");
        if (!this.loadByName(arg1)) return err("no such profile");
        this.cfg.last_profile = arg1.slice(0, PATH_MAX);
        this.saveSettings();
        return ok(this.profileName(this.profiles[this.active]));
      }
      case "IMPORT": case "EXPORT": return err("no SD card");
      case "FACTORY": {
        if (!(arg1 && arg1.toUpperCase() === "YES")) return err("FACTORY erases every profile and setting; send FACTORY YES");
        const n = this.flash.reset(this.starter);
        this.reloadEverything();
        return ok(`${n} files`);
      }
      case "RELOAD": this.reloadEverything(); return ok(this.profiles.length);
      case "RESCAN":
        this.scanProfiles();
        if (this.profiles.length && !this.loadByName(this.cfg.last_profile)) this.active = 0;
        return ok(this.profiles.length);
      case "LIST": {
        const dir = arg1 || "/";
        const bad = pathOk(dir);
        if (bad) return bad;
        if (/^sd:/i.test(dir)) return err("no SD card");
        const entries = this.flash.list(dir);
        if (!entries) return err(`opendir ${dir}: not found`);
        return entries.map((e) => `+${e.name}\t${e.size}\t${e.dir ? "dir" : "file"}\r\n`).join("") + ok();
      }
      case "READ": {
        if (!arg1) return err("usage: READ <path>");
        const bad = pathOk(arg1);
        if (bad) return bad;
        if (/^sd:/i.test(arg1)) return err("no SD card");
        const r = this.flash.read(arg1);
        if (r.error) return err(r.error);
        if (r.data.length > FILE_MAX) return err(`${arg1} too large`);
        return base64Lines(r.data) + ok(r.data.length);
      }
      case "WRITE": {
        if (!arg1) return err("usage: WRITE <path>");
        const bad = pathOk(arg1);
        if (bad) return bad;
        this.writing = {path: arg1, bytes: [], failed: false};
        return ok("send base64, end with a single dot");
      }
      case "DELETE": case "MKDIR": {
        const isDelete = verb.toUpperCase() === "DELETE";
        if (!arg1) return err(`usage: ${isDelete ? "DELETE" : "MKDIR"} <path>`);
        const bad = pathOk(arg1);
        if (bad) return bad;
        const error = isDelete ? this.flash.delete(arg1) : this.flash.mkdir(arg1);
        return error ? err(error) : ok();
      }
      case "TEST": {
        if (!arg1) return err("usage: TEST <action>");
        const action = arg1 + (rest !== null ? " " + rest : "");
        return ok(`sent ${action}`);
      }
      case "LOG": {
        if (!arg1) return err("usage: LOG <off|error|warn|info|debug>");
        if (lower(arg1) === "off") return ok("off");
        if (!setSetting(this.cfg, "log_level", arg1)) return err("unknown level");
        return ok(arg1);
      }
      case "TONE": case "TUNE": case "SCOPE": case "SHOW": return err(NO_MOTOR);
      case "BOOTSEL": case "REBOOT": return err("the demo pad cannot restart; reload the page to start the demo again");
      default: return err(`unknown command '${verb}'`);
    }
  }

  takeLogs() {
    const out = this.logLines.map((l) => `#${l}\r\n`).join("");
    this.logLines = [];
    return out;
  }
}

/* --- connecting ------------------------------------------------------------ */

let starterFiles = null;
let pad = null;                    // one demo pad until the page is reloaded

async function loadStarter() {
  if (starterFiles) return starterFiles;
  const response = await fetch(new URL("./starter.json", import.meta.url), {cache: "no-store"});
  if (!response.ok) throw new Error("couldn't load the demo pad's files (starter.json)");
  const files = {};
  for (const [path, b64] of Object.entries((await response.json()).files)) files[path] = fromBase64(b64);
  starterFiles = files;
  return files;
}

/* The demo pad, made the first time.  Exported for the tests. */
export async function demoPad(starter) {
  if (!pad) {
    pad = new DemoPad(starter || await loadStarter());
    pad.log("I", "demo", "demo pad: nothing here reaches a real HapticPad");
  }
  return pad;
}

/* Like connectWebSerial(): {link, port, close()}, with the demo pad on the
 * other end.  It answers a moment later, as a real pad does. */
export async function connectDemo({onLog = null, onClose = null, starter = null} = {}) {
  const p = await demoPad(starter);
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  let pending = "";
  let ended = false;
  let link = null;
  const write = async (bytes) => {
    if (ended) throw new Error("the demo pad is not connected");
    pending += dec.decode(bytes, {stream: true});
    let nl;
    while ((nl = pending.indexOf("\n")) >= 0) {
      const line = pending.slice(0, nl).replace(/\r$/, "");
      pending = pending.slice(nl + 1);
      const reply = p.takeLogs() + p.handleLine(line) + p.takeLogs();
      if (reply) setTimeout(() => { if (!ended) link.feed(enc.encode(reply)); }, 0);
    }
  };
  link = new PadLink(write, {onLog});
  const close = async () => {
    if (ended) return;
    ended = true;
    link.close("disconnected");
    if (onClose) onClose("disconnected");
  };
  return {link, port: null, close};
}
