/* local.js - the configurator's backend, inside the page.
 *
 * The browser version of hp/webserver.py: the same 30 endpoints, the same
 * request and reply shapes, so app.js cannot tell which it is talking to.
 * It reaches the pad over Web Serial (serial.js) instead of a Python server.
 *
 * app.js uses this when the page was not served by hapticpad.py (see api()
 * there).  One difference shows: the first time, a person must pick the pad
 * in the browser's chooser, which only a click may open - choose() below.
 *
 * Connecting to the device "demo" reaches the pretend pad in demo.js
 * instead, which needs no Web Serial: the demo works in any browser.
 */

import {webSerialSupported, grantedPads, choosePad, connectWebSerial, ProtocolError, toBase64, fromBase64} from "./serial.js";
import * as profiles from "./profiles.js";
import {ICON_BYTES, MODES, MODE_AUTO, decodeImage, toIcon, iconRows, iconCoverage} from "./icons.js";
import {renderProfile} from "./preview.js";
import * as backup from "./backup.js";
import * as kitty from "./kitty.js";

const ICON_DIRS = ["/profiles/icons", "/icons"];
/* The device id of the pretend pad in demo.js; the same in app.js. */
const DEMO_DEVICE = "demo";
const ORDER_FILE = "/profiles/order.cfg";

/* The profile order file, as webserver.py's order_file_text(). */
export function orderFileText(files) {
  const names = files.map(String).filter((f) => f && !f.includes("\n") && !f.includes("/"));
  return "# Profile order, written by the configurator\n" + names.map((n) => n + "\n").join("");
}
const BOOT_CHIMES = ["rise", "bloom", "dingdong", "herald", "sparkle", "wake", "dusk", "bounce", "answer", "shimmer"];
const PREF_KEYS = ["screenColour", "tipsDismissed"];
const PREFS_STORE = "hapticpad.prefs";

/* Everything that reached app.js as an error message. */
class ApiError extends Error {}

export class LocalBackend {
  constructor() {
    this.supported = webSerialSupported();
    this.ports = [];          // SerialPort objects; the device id is "usb:<index>"
    this.conn = null;         // {link, port, close}
    this.device = null;
    this.greeting = "";
    this.iconDir = ICON_DIRS[0];
    this.iconCache = {};
    this.logs = [];
  }

  /* --- connection ----------------------------------------------------- */

  _remember(port) {
    let i = this.ports.indexOf(port);
    if (i < 0) { this.ports.push(port); i = this.ports.length - 1; }
    return `usb:${i}`;
  }

  /* Opens the browser's chooser; call from a click.  Returns a device id. */
  async choose() {
    const port = await choosePad();
    return this._remember(port);
  }

  async _listPorts() {
    if (!this.supported) return [];
    for (const port of await grantedPads()) this._remember(port);
    return this.ports.map((port, i) => ({device: `usb:${i}`, description: "HapticPad (USB)", likely: true}));
  }

  async _connect(device) {
    await this._disconnect();
    let conn = null;
    const hooks = {
      onLog: (line) => { this.logs.push(line); if (this.logs.length > 2000) this.logs.splice(0, 1000); },
      onClose: () => { if (this.conn === conn) { this.conn = null; this.device = null; this.greeting = ""; } },
    };
    if (device === DEMO_DEVICE) {
      // The pretend pad (demo.js), loaded only when asked for.
      conn = await (await import("./demo.js")).connectDemo(hooks);
    } else {
      const port = this.ports[Number(String(device).replace("usb:", ""))];
      if (!port) throw new ApiError("that pad is not available any more");
      conn = await connectWebSerial(port, hooks);
    }
    try {
      this.greeting = await conn.link.ping();          // fails loudly if it is not our pad
    } catch (err) {
      conn.close();
      throw err;
    }
    this.conn = conn;
    this.device = device;
    await this._detectIconDir();
    return this.greeting;
  }

  async _disconnect() {
    const conn = this.conn;
    this.conn = null;
    this.device = null;
    this.greeting = "";
    if (conn) await conn.close();
  }

  _require() {
    if (!this.conn) throw new ApiError("not connected to a pad");
    return this.conn.link;
  }

  async _detectIconDir() {
    for (const dir of ICON_DIRS) {
      try {
        if ((await this.conn.link.listdir(dir)).length) { this.iconDir = dir; return; }
      } catch (err) { /* not there */ }
    }
    this.iconDir = ICON_DIRS[0];
  }

  _drainLogs() {
    const out = this.logs;
    this.logs = [];
    return out;
  }

  /* --- the API ---------------------------------------------------------- */

  async api(path, body) {
    try {
      return (await this._dispatch(path, body)) ?? {ok: true};
    } catch (err) {
      // The same plain message the Python server would put in {"error": ...}.
      throw new ApiError(err.message || String(err));
    }
  }

  async _dispatch(fullPath, body) {
    const url = new URL(fullPath, "http://local");
    const path = url.pathname;
    const query = (key) => url.searchParams.get(key) || "";
    const payload = body || {};
    const posted = body !== undefined && body !== null && Object.keys(body).length > 0;

    // --- connection ---
    if (path === "/api/ports") return {ports: await this._listPorts(), connected: this.device, supported: this.supported};
    if (path === "/api/connect") { const greeting = await this._connect(payload.port); return {greeting, device: this.device}; }
    if (path === "/api/disconnect") { await this._disconnect(); return {ok: true}; }

    // --- no pad needed ---
    if (path === "/api/vocabulary") {
      return {
        wheel_modes: profiles.WHEEL_MODES,
        wheel_funcs: profiles.WHEEL_FUNCS.map(([name, [cw, ccw]]) => ({name, cw, ccw, help: profiles.WHEEL_FUNC_HELP[name] || ""})),
        led_modes: profiles.LED_MODES.map((name) => ({name, help: profiles.LED_MODE_HELP[name] || ""})),
        max_steps: profiles.MAX_STEPS,
        buttons: profiles.BUTTON_COUNT,
        icon_modes: MODES,
      };
    }
    if (path === "/api/prefs") {
      // Kept by the browser: the page now has one fixed address.
      let prefs = {};
      try { prefs = JSON.parse(localStorage.getItem(PREFS_STORE) || "{}"); } catch (err) { prefs = {}; }
      if (posted) {
        for (const [k, v] of Object.entries(payload)) {
          if (!PREF_KEYS.includes(k)) continue;
          if (v === null) delete prefs[k];
          else prefs[k] = String(v).slice(0, 64);
        }
        localStorage.setItem(PREFS_STORE, JSON.stringify(prefs));
      }
      return {prefs: Object.fromEntries(Object.entries(prefs).filter(([k, v]) => PREF_KEYS.includes(k) && typeof v === "string"))};
    }
    if (path === "/api/preview") {
      const profile = profiles.profileFromJson(payload.profile);
      const wanted = [...new Set(profile.buttons.map((b) => b.icon).filter(Boolean))].sort();
      const icons = {};
      for (const name of wanted) {
        if (name in this.iconCache) icons[name] = this.iconCache[name];
        else if (this.conn) {
          let data = null;
          try { data = await this.conn.link.readFile(`${this.iconDir}/${name}`); } catch (err) { data = null; }
          this.iconCache[name] = data;
          icons[name] = data;
        }
      }
      return {rows: renderProfile(profile, icons, payload.index ?? null, payload.total ?? null).toRows()};
    }
    if (path === "/api/icon/convert") {
      let image;
      try { image = await decodeImage(fromBase64(payload.image)); } catch (err) { throw new ApiError("that file is not an image this browser can read"); }
      const {data, mode} = toIcon(image, parseInt(payload.threshold ?? 128, 10), payload.mode || MODE_AUTO);
      return {data: toBase64(data), rows: iconRows(data), mode, coverage: iconCoverage(data)};
    }

    const link = this._require();

    // --- device ---
    if (path === "/api/info") return {info: await link.info(), device: this.device, greeting: this.greeting, icon_dir: this.iconDir};
    if (path === "/api/status") return {status: await link.status(), logs: this._drainLogs(), active: await this._active(link)};
    if (path === "/api/logs") return {logs: this._drainLogs(), active: await this._active(link)};
    if (path === "/api/settings") {
      if (posted) { await link.set(payload.key, payload.value); return {ok: true}; }
      const parsed = {};
      for (let line of (await link.settingsText()).split(/\r?\n/)) {
        line = line.trim();
        if (line && !line.startsWith("#") && line.includes("=")) {
          const eq = line.indexOf("=");
          parsed[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
        }
      }
      return {settings: parsed};
    }
    if (path === "/api/settings/save") { await link.save(); return {ok: true}; }

    // --- profiles ---
    if (path === "/api/profiles") return {profiles: await link.profiles()};
    if (path === "/api/profile") {
      const name = query("file");
      if (!name) throw new ApiError("which profile?");
      const text = new TextDecoder().decode(await link.readFile(`/profiles/${name}`));
      return {profile: profiles.profileToJson(profiles.parse(text, name)), text};
    }
    if (path === "/api/profile/save") {
      const profile = profiles.profileFromJson(payload.profile);
      if (!profile.filename) throw new ApiError("the profile needs a file name");
      if (!/\.(txt|ini)$/i.test(profile.filename)) profile.filename += ".txt";
      const written = await link.writeFile(`/profiles/${profile.filename}`, new TextEncoder().encode(profiles.serialize(profile)));
      await link.rescan();
      return {written, filename: profile.filename};
    }
    if (path === "/api/profile/activate") { await link.expect(`PROFILE ${payload.file}`, 5000); return {ok: true}; }
    if (path === "/api/profile/delete") { await link.delete(`/profiles/${payload.file}`); await link.rescan(); return {ok: true}; }
    if (path === "/api/profiles/order") {
      // The pad lists the files named here first, in this order; see
      // apply_order() in firmware/src/profile.c.
      await link.writeFile(ORDER_FILE, new TextEncoder().encode(orderFileText(payload.files || [])));
      await link.rescan();
      return {ok: true};
    }
    if (path === "/api/rescan") { await link.rescan(); return {ok: true}; }

    // --- icons ---
    if (path === "/api/icons") {
      let entries = [];
      try { entries = await link.listdir(this.iconDir); } catch (err) { entries = []; }
      const icons = entries.filter((e) => !e.dir && e.name.toLowerCase().endsWith(".bin") && e.size === ICON_BYTES)
        .map((e) => e.name).sort();
      return {icons, dir: this.iconDir};
    }
    if (path === "/api/icon") {
      const name = query("name");
      const data = await link.readFile(`${this.iconDir}/${name}`);
      this.iconCache[name] = data;
      return {name, rows: iconRows(data), coverage: iconCoverage(data)};
    }
    if (path === "/api/icon/upload") {
      let name = payload.name;
      if (!name.toLowerCase().endsWith(".bin")) name += ".bin";
      const data = fromBase64(payload.data);
      await link.mkdir(this.iconDir);
      await link.writeFile(`${this.iconDir}/${name}`, data);
      this.iconCache[name] = data;
      return {name};
    }
    if (path === "/api/icon/delete") {
      await link.delete(`${this.iconDir}/${payload.name}`);
      delete this.iconCache[payload.name];
      return {ok: true};
    }

    // --- actions ---
    if (path === "/api/test") return {message: (await link.testAction(payload.action)).message};
    if (path === "/api/chime") {
      const name = String(payload.name ?? "").toLowerCase();
      const volume = Number(payload.volume);
      if (!BOOT_CHIMES.includes(name)) throw new ApiError(`bad chime request: unknown chime '${name}'`);
      if (!Number.isInteger(volume) || volume < 1 || volume > 100) throw new ApiError("bad chime request: volume must be 1..100");
      await link.expect(`TONE CHIME ${name} ${volume}`);
      return {ok: true};
    }
    if (path === "/api/backup") {
      const {zip, count} = await backup.makeZip(link);
      return {filename: backup.filename(), files: count, data: toBase64(zip)};
    }
    if (path === "/api/restore") {
      let data;
      try { data = fromBase64(payload.data); } catch (err) { throw new ApiError("that is not a zip file"); }
      const {written, removed} = await backup.restore(link, data);
      this.iconCache = {};
      return {written, removed};
    }
    if (path === "/api/kitty") return kitty.start(link, payload.volume ?? 70);
    if (path === "/api/raw") {
      const reply = await link.command(payload.command, 10000);
      return {ok: reply.ok, message: reply.message, data: reply.data};
    }
    if (path === "/api/bootsel" || path === "/api/reboot") {
      // The pad leaves at once, often before it can answer.
      try { await link.command(path === "/api/bootsel" ? "BOOTSEL" : "REBOOT", 1000); } catch (err) { /* gone */ }
      await this._disconnect();
      return {ok: true};
    }

    throw new ApiError(`unknown endpoint ${path}`);
  }

  /* The profile the pad is on, so the page follows PREV/NEXT on the pad. */
  async _active(link) {
    const active = (await link.profiles()).find((p) => p.active);
    return active ? active.file : null;
  }
}

export {ProtocolError};
