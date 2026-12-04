/* HapticPad configurator - the page.
 *
 * The interface is a drawing of the pad.  Clicking a key, the wheel or the
 * light ring opens that part's settings in the side panel, and every change
 * is written to the pad a moment later - there is no Save button.  Choosing a
 * profile also makes it the active one on the pad, so whatever you edit is
 * what the pad is doing, and wheel changes can be felt straight away.
 *
 * Everything goes through the local server's JSON API (webserver.py); the
 * server owns the serial link and the profile parser.
 */
"use strict";

const TOKEN = window.HP_TOKEN;
/* hapticpad.py puts a real token in the page.  Left as the placeholder, the
 * page was served as plain files (GitHub Pages, or any static server): it
 * then runs its backend itself, over Web Serial (local.js). */
const LOCAL = !TOKEN || TOKEN === "__" + "TOKEN__";
/* The pretend pad in demo.js: a device local.js connects to like any other.
 * Only the page served as plain files offers it. */
const DEMO = "demo";
const inDemo = () => state.connected && state.device === DEMO;
let localBackend = null;
async function backend() {
  if (!localBackend) localBackend = new (await import("./local.js")).LocalBackend();
  return localBackend;
}
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clone = (x) => JSON.parse(JSON.stringify(x));
const esc = (text) => String(text == null ? "" : text).replace(/[&<>"']/g,
  (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const IS_WIN = /Win/.test(navigator.platform || navigator.userAgent);
const IS_LINUX = !IS_MAC && !IS_WIN && /Linux|X11|CrOS/.test(navigator.platform || navigator.userAgent);

const MAX_PROFILES = 32;        // HP_MAX_PROFILES in firmware/src/board.h
const NAME_MAX = 19;            // HP_NAME_LEN - 1
// The file holds 11 (HP_LABEL_LEN - 1), but the screen's cell fits 10 of the
// 3x5 font; an 11th makes the pad cut the label to 9 and two dots.
const LABEL_MAX = 10;
const ICON_PAGE = 40;
const LIB_PREFIX = "px-";       // Pixelarticons are stored on the card as px-<name>.bin
const SAVE_DELAY = 700;

/* --- vocabulary ------------------------------------------------------ */

const PRETTY = {
  CTRL: "Ctrl", CONTROL: "Ctrl", SHIFT: "Shift", ALT: IS_MAC ? "Option" : "Alt", OPT: "Option",
  GUI: IS_MAC ? "Cmd" : "Win", CMD: "Cmd", WIN: "Win",
  ENTER: "Enter", RETURN: "Enter", ESC: "Esc", ESCAPE: "Esc", TAB: "Tab", SPACE: "Space",
  BACKSPACE: "Backspace", DELETE: "Delete", DEL: "Delete", INSERT: "Insert",
  UP: "↑", DOWN: "↓", LEFT: "←", RIGHT: "→", PGUP: "Page Up", PGDN: "Page Down",
  HOME: "Home", END: "End", PRTSC: "Print Screen", PAUSE: "Pause", MENU: "Menu",
  VOL_UP: "Volume up", VOL_DOWN: "Volume down", MUTE: "Mute", PLAY: "Play / pause",
  NEXT: "Next track", PREV: "Previous track", STOP: "Stop",
  BRIGHT_UP: "Brightness up", BRIGHT_DOWN: "Brightness down",
  MOUSE_LEFT: "Left click", MOUSE_RIGHT: "Right click", MOUSE_MIDDLE: "Middle click",
  MOUSE_BACK: "Mouse back", MOUSE_FWD: "Mouse forward",
  SCROLL_UP: "Scroll up", SCROLL_DOWN: "Scroll down",
  SCROLL_LEFT: "Scroll left", SCROLL_RIGHT: "Scroll right",
};

// Actions you cannot press on a keyboard, offered as a list instead.
const SPECIALS = ["VOL_UP", "VOL_DOWN", "MUTE", "PLAY", "NEXT", "PREV",
                  "BRIGHT_UP", "BRIGHT_DOWN", "MOUSE_LEFT", "MOUSE_RIGHT",
                  "MOUSE_MIDDLE", "SCROLL_UP", "SCROLL_DOWN", "TEXT:"];

const WHEEL_FUNC_TEXT = {
  scroll: ["Scroll", "Up and down"],
  scroll_h: ["Scroll sideways", "Columns, timelines"],
  zoom: ["Zoom", "In and out"],
  volume: ["Volume", "System volume"],
  page: ["Page up / down", "Documents"],
  tabs: ["Switch tabs", "Browsers, editors"],
  history: ["Back / forward", "Browser history"],
  undo_redo: ["Undo / redo", "Step through changes"],
  arrow: ["Arrow keys", "Up and down"],
  timeline: ["Frame by frame", "Left and right arrows"],
  custom: ["Your own…", "Any two shortcuts"],
};

const FEELS = [
  ["off", "Off", "The wheel spins freely and sends nothing."],
  ["free", "Smooth", "No clicks: smooth, continuous turning."],
  ["clicky", "Clicky", "A crisp click at every step."],
];

const EFFECT_TEXT = {
  off: "Off", solid: "Solid", breath: "Breathing", rainbow: "Rainbow",
  bands: "Two colours", halo: "Halo", reactive: "Reacts to speed",
  profile: "Each profile's colour",
};

const COLOURS = [
  ["#FF0000", "Red"], ["#FF6A00", "Orange"], ["#FFD000", "Yellow"], ["#00FF00", "Green"],
  ["#00E5FF", "Cyan"], ["#0040FF", "Blue"], ["#A000FF", "Purple"], ["#FFFFFF", "White"],
];

const SAVER_OPTIONS = [[0, "Never"], [60, "After 1 min"], [120, "After 2 min"],
                       [300, "After 5 min"], [900, "After 15 min"]];

const STATUS_FIELDS = [
  ["foc_hz", "FOC loop"], ["foc_ready", "FOC ready"], ["foc_fault", "Fault"],
  ["angle", "Wheel angle"], ["velocity", "Wheel speed"], ["voltage_q", "Motor Uq"],
  ["ticks_cw", "Detents CW"], ["ticks_ccw", "Detents CCW"], ["ticks_lost", "Detents lost"],
  ["hid_ready", "USB ready"], ["hid_queued", "HID queue"], ["hid_dropped", "HID dropped"],
  ["log_dropped", "Log dropped"], ["cdc_dropped", "Serial dropped"], ["uptime_ms", "Uptime (ms)"],
];

const ICON_X = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12 M18 6L6 18"/></svg>';
const ICON_PLAY = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>';
const ICON_PREV = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
const ICON_NEXT = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
const ICON_UPLOAD = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4 M7 9l5-5 5 5 M4 20h16"/></svg>';
const ICON_CLOSE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12 M18 6L6 18"/></svg>';
// The drawing's screen colour; the 2.42" panels come in white, blue and yellow.
const SCREEN_COLOURS = {white: ["#f2f5f7", "White"], blue: ["#3fe0e8", "Blue"], yellow: ["#ffd34d", "Yellow"]};

/* Interface preferences are kept by the server in a file (see webserver.py),
 * because the browser's own storage is per port and the port changes. */
let prefs = {};
function stored(key, fallback) {
  return prefs[key] || fallback;
}
function store(key, value) {
  if (value === null) delete prefs[key];
  else prefs[key] = value;
  api("/api/prefs", {[key]: value}).catch(() => { /* kept for this session at least */ });
}

const NONE_D = "M4 18h2v2H4zM6 16h2v2H6zM8 14h2v2H8zM10 12h2v2h-2zM12 10h2v2h-2zM14 8h2v2h-2zM16 6h2v2h-2zM18 4h2v2h-2z";

/* --- state ----------------------------------------------------------- */

const state = {
  vocab: null,
  connected: false,
  connecting: false,
  manualOff: false,          // the user pressed Disconnect: stop reconnecting
  failedPorts: {},           // port -> time of the last failed attempt
  device: "",
  lastDevice: "",            // the device before this one: a different pad drops the cache
  demoSent: [],              // what the demo pad's last Try it would have sent
  greeting: "",
  ports: [],
  settings: {},
  profiles: [],              // [{index, file, active}] in the pad's order
  names: {},                 // file -> name shown on screen
  cache: {},                 // file -> last profile read or written
  activeFile: null,
  padActive: null,           // the profile the pad last reported being on
  profileEpoch: 0,           // bumped when this page switches the pad's profile
  profile: null,             // the profile being edited
  sel: null,                 // {kind: "key", i} | {kind: "wheel"} | {kind: "ring"}
  rec: null,                 // "k<step>" | "cw" | "ccw" while recording a shortcut
  typing: null,              // shortcut being typed: "k<step>", "cw" or "ccw"
  suggest: {items: [], active: -1},
  specialOpen: false,
  iconQuery: "",
  iconPage: 0,
  library: {},               // Pixelarticons name -> SVG path
  libNames: [],
  cardNames: [],             // icon files on the card
  cardIcons: {},             // card icon file -> SVG path built from its pixels
  uploadFor: null,
  save: "idle",              // idle | pending | saving | saved | error
  saveError: "",
  saveTimer: null,
  saveChain: Promise.resolve(),
  previewTimer: null,
  settingsSaveTimer: null,
  drawer: false,
  drawerTab: "screen",
  presets: null,             // presets.json, once fetched
  presetIcons: {},           // its own icons: file name -> path on the 24x24 grid
  presetCategories: [],      // [id, name] pairs from presets.json
  newDlg: {open: false, source: "preset", category: "all", query: "", pick: null,
           filters: {any: true, mac: IS_MAC, win: IS_WIN, linux: IS_LINUX || (!IS_MAC && !IS_WIN)}},
  update: null,              // {version, uf2, notes}: newer firmware than the pad's
  diag: false,
  loading: false,
  stepsToEnd: false,        // scroll the macro list to its last step on the next draw
  screenColour: "white",     // both read from the preferences file in init()
  tipsDismissed: false,
  briefTips: "idle",         // idle | showing | fading | done, once dismissed
  briefTimer: null,
  keyTab: "action",        // "action" | "look" in the key panel
};

/* --- server ---------------------------------------------------------- */

async function api(path, body) {
  if (LOCAL) return (await backend()).api(path, body);
  const options = {method: body === undefined ? "GET" : "POST", headers: {"X-HapticPad-Token": TOKEN}};
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await fetch(path, options);
  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch (err) {
    throw new Error("the server said: " + text.slice(0, 200));
  }
  if (!response.ok || payload.error) throw new Error(payload.error || "HTTP " + response.status);
  return payload;
}

let toastTimer = null;
function say(message, isError) {
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.toggle("error", !!isError);
  toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("hidden"), isError ? 6000 : 2800);
  if (isError) appendLog("! " + message);
}

async function guarded(fn) {
  try {
    return await fn();
  } catch (err) {
    say(err.message, true);
    return null;
  }
}

/* --- actions: parsing and describing --------------------------------- */

function tokens(action) {
  if (!action) return [];
  if (action === "+") return ["+"];
  if (action.endsWith("++")) return action.slice(0, -2).split("+").filter(Boolean).concat(["+"]);
  return action.split("+");
}

function capLabels(action) {
  if (!action) return [];
  const upper = action.toUpperCase();
  if (upper.startsWith("TEXT:")) return ["Types “" + action.slice(5) + "”"];
  if (upper === "WAIT" || upper === "DELAY") return ["Wait"];
  if (upper.startsWith("RELEASE")) return ["Release held keys"];
  let prefix = "";
  let rest = action;
  if (upper.startsWith("HOLD:")) { prefix = "Hold "; rest = action.slice(5); }
  const labels = tokens(rest).map((t) => PRETTY[t.toUpperCase()] || (t.length === 1 ? t.toUpperCase() : t));
  if (prefix && labels.length) labels[0] = prefix + labels[0];
  return labels;
}

function describe(action) {
  return capLabels(action).join(" + ") || "nothing yet";
}

/* --- typing a shortcut ------------------------------------------------ */

/* The names the pad understands (firmware/src/keycodes.c), with what each
 * does, in the order suggestions offer them: the usual name before its
 * aliases. */
const NAMES_MOD = [["CTRL", "Control"], ["SHIFT", "Shift"], ["ALT", IS_MAC ? "Option" : "Alt"],
  ["GUI", IS_MAC ? "Command" : "Windows key"], ["CMD", "Command (same as GUI)"], ["WIN", "Windows key (same as GUI)"],
  ["OPT", "Option (same as ALT)"], ["CONTROL", "Control"], ["RCTRL", "Right Control"], ["RSHIFT", "Right Shift"],
  ["RALT", "Right Alt"], ["ALTGR", "AltGr (same as RALT)"], ["RGUI", "Right Windows key / Command"]];
const NAMES_KEY = [["ENTER", "Enter"], ["ESC", "Escape"], ["TAB", "Tab"], ["SPACE", "Space bar"], ["BACKSPACE", "Backspace"],
  ["DELETE", "Delete"], ["UP", "Up arrow"], ["DOWN", "Down arrow"], ["LEFT", "Left arrow"], ["RIGHT", "Right arrow"],
  ["HOME", "Home"], ["END", "End"], ["PGUP", "Page Up"], ["PGDN", "Page Down"], ["INSERT", "Insert"],
  ["PRTSC", "Print Screen"], ["CAPS", "Caps Lock"], ["MENU", "Menu key"], ["NUMLOCK", "Num Lock"],
  ["SCROLLLOCK", "Scroll Lock"], ["PAUSE", "Pause key"]]
  .concat(Array.from({length: 24}, (_, i) => ["F" + (i + 1), "Function key " + (i + 1)]))
  .concat([["RETURN", "Enter"], ["ESCAPE", "Escape"], ["SPC", "Space bar"], ["BKSP", "Backspace"], ["DEL", "Delete"],
    ["INS", "Insert"], ["PAGEUP", "Page Up"], ["PAGEDOWN", "Page Down"], ["PRINTSCREEN", "Print Screen"], ["APP", "Menu key"]]);
const NAMES_MEDIA = [["VOL_UP", "Volume up"], ["VOL_DOWN", "Volume down"], ["MUTE", "Mute"], ["PLAY", "Play / pause"],
  ["NEXT", "Next track"], ["PREV", "Previous track"], ["STOP", "Stop"], ["BRIGHT_UP", "Screen brighter"],
  ["BRIGHT_DOWN", "Screen dimmer"], ["VOLUP", "Volume up"], ["VOLDOWN", "Volume down"], ["PAUSE_MEDIA", "Play / pause"]];
const NAMES_MOUSE = [["SCROLL_UP", "Scroll up"], ["SCROLL_DOWN", "Scroll down"], ["SCROLL_LEFT", "Scroll left"],
  ["SCROLL_RIGHT", "Scroll right"], ["MOUSE_LEFT", "Left click"], ["MOUSE_RIGHT", "Right click"],
  ["MOUSE_MIDDLE", "Middle click"], ["MOUSE_BACK", "Mouse back button"], ["MOUSE_FWD", "Mouse forward button"]];
const NAMES_SPECIAL = [["TEXT:", "Type the text that follows"], ["HOLD:", "Hold keys down until a RELEASE step"],
  ["RELEASE", "Let go of held keys"], ["WAIT", "Only wait"]];
const SET_MOD = new Set(NAMES_MOD.map((n) => n[0]));
const SET_KEY = new Set(NAMES_KEY.map((n) => n[0]));
const SET_MEDIA = new Set(NAMES_MEDIA.map((n) => n[0]));
const SET_MOUSE = new Set(NAMES_MOUSE.map((n) => n[0]));
// hp_char_to_key(): letters, digits and US-layout punctuation, plain or shifted.
const KEY_PUNCT = "-=[]\\;',./`!@#$%^&*()_+{}|:\"<>?~";
const keyChar = (c) => /^[a-z0-9]$/i.test(c) || KEY_PUNCT.includes(c);

/* Tidies typed text the way the pad reads it: names in capitals, no spaces
 * around "+".  Text to type is left exactly as written. */
function normaliseAction(text) {
  const a = text.trim();
  if (/^text:/i.test(a)) return "TEXT:" + a.slice(5);
  return a.replace(/\s*\+\s*/g, "+").toUpperCase();
}

/* Why the pad would not accept an action, or "" if it would: the same
 * rules as hp_action_parse() in firmware/src/keycodes.c. */
function checkAction(text) {
  const a = text.trim();
  if (!a) return "";
  if (a.includes(";")) return "A semicolon can't be used here: it separates the steps in the profile file.";
  const up = a.toUpperCase();
  if (up.startsWith("TEXT:")) {
    const n = [...a.slice(5)].length;
    return !n ? "Type the text to send after TEXT:" : n > 63 ? "Text can be at most 63 characters." : "";
  }
  if (up.startsWith("HOLD:")) return checkCombo(a.slice(5));
  if (up === "RELEASE" || up.startsWith("RELEASE:") || up === "WAIT" || up === "DELAY") return "";
  const parts = up.split("+");
  const last = parts[parts.length - 1];
  if (SET_MOUSE.has(last) && parts.slice(0, -1).every((p) => SET_MOD.has(p))) return "";
  if (SET_MEDIA.has(up)) return "";
  if (SET_MEDIA.has(last)) return "A media key works on its own: it can't be combined with other keys.";
  return checkCombo(a);
}

/* What the pad does with a key's steps (parse_steps() in
 * firmware/src/profile.c): it skips a step it can't read without counting
 * it, and runs the first MAX it accepts.  A typed text's wait is written as
 * a WAIT step of its own, so it takes one of the MAX too.  Returns the steps
 * the pad runs, with a text's wait as a WAIT step, and how many it skips
 * (refused) and leaves out (past MAX). */
const isTextStep = (step) => /^TEXT:/i.test(step.action.trim());

function padAccepts(action) {
  // The pad keeps the first 63 characters of a long text, so only an
  // empty one is refused; the page's own 63 limit is for what it saves.
  if (/^TEXT:/i.test(action)) return action.length > 5;
  return !checkAction(action);
}

function padRuns(steps, max) {
  const run = [];
  let refused = 0, cut = 0;
  for (const step of steps) {
    const action = step.action.trim();
    if (!action) continue;
    if (!padAccepts(action)) { refused++; continue; }
    const delay = Math.max(0, parseInt(step.delay, 10) || 0);
    const parts = isTextStep(step) && delay
      ? [{action, delay: 0}, {action: "WAIT", delay}]
      : [{action, delay}];
    for (const part of parts) {
      if (run.length < max) run.push(part);
      else cut++;
    }
  }
  return {run, refused, cut};
}

/* How many of the pad's steps a key takes as the page shows it: one each,
 * and one more for a typed text's wait. */
const padSlots = (steps) => steps.reduce((n, s) => n + (isTextStep(s) && s.delay ? 2 : 1), 0);

/* Moving on to a new step leaves a short wait after the last one, except
 * after typed text, where a wait takes a step of its own. */
function waitBeforeNext(list) {
  const last = list[list.length - 1];
  if (!isTextStep(last)) last.delay = last.delay || 100;
}

function checkCombo(text) {
  let rest = text, keys = 0, mods = 0, plusKey = false;
  for (;;) {
    const at = rest.indexOf("+");
    const t = at < 0 ? rest : rest.slice(0, at);
    if (!t && at >= 0) { keys++; plusKey = true; }     // "CTRL++": the plus key
    else if (!t) {
      // Nothing after the last "+": the pad refuses "CTRL+" and drops the step.
      if (!plusKey) return "Finish the shortcut: add a key after the last +.";
    } else {
      plusKey = false;
      const name = t.toUpperCase();
      if (SET_MOD.has(name)) mods++;
      else if (SET_KEY.has(name) || (t.length === 1 && keyChar(t))) keys++;
      else {
        const near = NAMES_MOD.concat(NAMES_KEY, NAMES_MEDIA, NAMES_MOUSE).find(([n]) => n.startsWith(name));
        return "“" + t + "” isn't a key the pad knows." + (near ? " Did you mean " + near[0] + "?" : "");
      }
    }
    if (at < 0) break;
    rest = rest.slice(at + 1);
  }
  if (keys > 3) return "At most three keys at once, besides Ctrl, Shift, Alt and the like.";
  if (!keys && !mods) return "Nothing to press.";
  return "";
}

/* Up to eight names that finish the word being typed, each with the whole
 * text it leaves in the box. */
function suggestionsFor(value) {
  if (/^text:/i.test(value)) return [];
  let lead = "", body = value;
  if (/^hold:/i.test(value)) { lead = value.slice(0, 5); body = value.slice(5); }
  const at = body.lastIndexOf("+");
  const before = (lead + (at < 0 ? "" : body.slice(0, at + 1))).toUpperCase().replace(/\s*\+\s*/g, "+");
  const word = (at < 0 ? body : body.slice(at + 1)).trim().toUpperCase();
  const earlier = (at < 0 ? "" : body.slice(0, at)).toUpperCase().split("+").filter(Boolean);
  const first = !lead && at < 0;
  const allMods = earlier.every((t) => SET_MOD.has(t));
  const pool = (first ? NAMES_SPECIAL : []).concat(NAMES_MOD, NAMES_KEY, first ? NAMES_MEDIA : [], allMods ? NAMES_MOUSE : []);
  const out = [];
  if (word.length === 1 && keyChar(word)) out.push([word, "The " + word + " key"]);
  for (const entry of pool) if (!earlier.includes(entry[0]) && (!word || entry[0].startsWith(word))) out.push(entry);
  if (word.length >= 3) {
    for (const entry of pool) if (entry[1].toUpperCase().includes(word) && !out.includes(entry)) out.push(entry);
  }
  const seen = new Set();
  return out.filter(([n]) => !seen.has(n) && seen.add(n)).slice(0, 8).map(([name, what]) => ({
    name, what,
    value: before + name + (SET_MOD.has(name) ? "+" : ""),
  }));
}

/* A shortcut that can be typed or recorded: the key caps (click to type),
 * or the typing box, and a button to record it from the keyboard instead.
 * id is "k<step>" for a key's step, "cw"/"ccw" for the wheel. */
function shortcutField(id, action, label) {
  const record = '<button class="btn icon rec-btn" data-act="record" data-id="' + id + '" title="Record: press the shortcut on your keyboard" aria-label="' +
    esc(label + ": record from the keyboard") + '"><svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7" fill="currentColor"/></svg></button>';
  if (state.rec === id) return '<div class="shortcut">' + recordInput(id, label + ": press the shortcut now") + "</div>";
  if (state.typing === id) {
    return '<div class="shortcut"><input class="field step-field" data-typer="' + id + '" value="' + esc(action) +
      '" placeholder="Type a shortcut, e.g. ctrl+shift+t" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list"' +
      ' aria-expanded="false" aria-controls="suggest" aria-label="' + esc(label + ": type a shortcut") + '">' + record + "</div>";
  }
  return '<div class="shortcut"><button class="capture" data-act="type" data-id="' + id + '" title="Click to type a shortcut" aria-label="' +
    esc(label + ": " + describe(action) + ". Click to type a new one.") + '">' +
    (capsHtml(action) || '<span class="hint">Type or record a shortcut</span>') + "</button>" + record + "</div>";
}

function capsHtml(action) {
  return capLabels(action).map((label, i) =>
    (i ? '<span class="plus">+</span>' : "") + '<span class="cap">' + esc(label) + "</span>").join("");
}

const CODE_KEYS = {
  Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\", IntlBackslash: "\\",
  Semicolon: ";", Quote: "'", Backquote: "`", Comma: ",", Period: ".", Slash: "/",
  Space: "SPACE", Enter: "ENTER", NumpadEnter: "ENTER", Escape: "ESC", Tab: "TAB",
  Backspace: "BACKSPACE", Delete: "DELETE", Insert: "INSERT", Home: "HOME", End: "END",
  PageUp: "PGUP", PageDown: "PGDN", ArrowUp: "UP", ArrowDown: "DOWN", ArrowLeft: "LEFT",
  ArrowRight: "RIGHT", PrintScreen: "PRTSC", Pause: "PAUSE", ContextMenu: "MENU",
  NumpadAdd: "+", NumpadSubtract: "-", NumpadMultiply: "*", NumpadDivide: "/", NumpadDecimal: ".",
};

/* Turns a keydown into the pad's action text, e.g. "CTRL+SHIFT+T".  Returns
 * null while only modifiers are held, and "" for a key the pad cannot send. */
function comboFromEvent(event) {
  if (["Control", "Shift", "Alt", "Meta", "AltGraph", "OS", "Hyper", "Super", "Fn"].includes(event.key)) return null;
  const code = event.code || "";
  let main = null;
  if (/^Key[A-Z]$/.test(code)) main = code.slice(3);
  else if (/^Digit\d$/.test(code)) main = code.slice(5);
  else if (/^Numpad\d$/.test(code)) main = code.slice(6);
  else if (/^F\d{1,2}$/.test(code) && +code.slice(1) <= 24) main = code;
  else if (code in CODE_KEYS) main = CODE_KEYS[code];
  if (!main) return "";
  const mods = [];
  if (event.ctrlKey) mods.push("CTRL");
  if (event.altKey) mods.push("ALT");
  if (event.shiftKey) mods.push("SHIFT");
  if (event.metaKey) mods.push("GUI");
  return mods.concat([main]).join("+");
}

/* --- colours --------------------------------------------------------- */

function normaliseColour(text) {
  const raw = String(text || "").trim().replace(/^#/, "").replace(/^0x/i, "");
  return /^[0-9a-f]{6}$/i.test(raw) ? "#" + raw.toUpperCase() : null;
}

function hexToRgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/* What the ring will actually do: the profile where it says so, the pad's
 * own settings everywhere else. */
function effectiveLed() {
  const p = state.profile || {};
  const s = state.settings;
  let mode = p.led_mode || s.led_mode || "rainbow";
  if (mode === "profile") mode = "solid";
  const brightness = String(p.led_brightness || "") !== "" ? Number(p.led_brightness)
    : (s.led_brightness !== undefined ? Number(s.led_brightness) : 128);
  return {
    mode,
    primary: normaliseColour(p.led_primary) || normaliseColour(s.led_primary) || "#00FF00",
    secondary: normaliseColour(p.led_secondary) || normaliseColour(s.led_secondary) || "#0000FF",
    brightness: isNaN(brightness) ? 128 : brightness,
  };
}

function usesPadLighting(p) {
  return !p.led_mode && !p.led_primary && !p.led_secondary && String(p.led_brightness || "") === "";
}

/* --- icons ----------------------------------------------------------- */

function rowsToPath(rows) {
  let d = "";
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (row[x] !== "1") { x++; continue; }
      const start = x;
      while (x < row.length && row[x] === "1") x++;
      d += "M" + start + " " + y + "h" + (x - start) + "v1h-" + (x - start) + "z";
    }
  });
  return d;
}

/* Rasterises a Pixelarticons path into the pad's 72-byte icon: 24x24, three
 * bytes per row, least significant bit leftmost (see images.py).  The icons
 * are drawn on whole pixels, so this is exact rather than an approximation. */
function pathToIconBytes(d) {
  const canvas = document.createElement("canvas");
  canvas.width = 24;
  canvas.height = 24;
  const context = canvas.getContext("2d");
  context.fillStyle = "#000";
  context.fill(new Path2D(d));
  const pixels = context.getImageData(0, 0, 24, 24).data;
  const bytes = new Uint8Array(72);
  for (let y = 0; y < 24; y++) {
    for (let x = 0; x < 24; x++) {
      if (pixels[(y * 24 + x) * 4 + 3] >= 128) bytes[y * 3 + (x >> 3)] |= 1 << (x & 7);
    }
  }
  let binary = "";
  bytes.forEach((b) => { binary += String.fromCharCode(b); });
  return btoa(binary);
}

function iconEntries() {
  const own = state.cardNames
    .filter((name) => !name.startsWith(LIB_PREFIX))
    .map((name) => ({id: name, label: name.replace(/\.bin$/i, "").replace(/[-_]/g, " "), d: state.cardIcons[name] || ""}));
  const library = state.libNames.map((name) => ({
    id: LIB_PREFIX + name + ".bin", label: name.replace(/-/g, " "), d: state.library[name],
  }));
  return own.concat(library);
}

async function loadLibrary() {
  try {
    const response = await fetch("pixelarticons.json");
    state.library = await response.json();
    state.libNames = Object.keys(state.library);
  } catch (err) {
    state.library = {};
    state.libNames = [];
  }
  renderIconArea();
}

async function loadCardIcons() {
  const data = await guarded(() => api("/api/icons"));
  if (!data) return;
  state.cardNames = data.icons;
  renderIconArea();
  // Thumbnails for icons that came from elsewhere, read one at a time.
  let done = 0;
  for (const name of state.cardNames) {
    if (!state.connected) return;
    if (name.startsWith(LIB_PREFIX) || state.cardIcons[name] !== undefined) continue;
    try {
      const icon = await api("/api/icon?name=" + encodeURIComponent(name));
      state.cardIcons[name] = rowsToPath(icon.rows);
    } catch (err) {
      state.cardIcons[name] = "";
    }
    if (++done % 8 === 0) renderIconArea();
  }
  renderIconArea();
}

async function ensureIconOnCard(id) {
  if (!id || state.cardNames.includes(id)) return true;
  // A library icon, or one drawn for the pad's cells that ships with the presets.
  const d = id.startsWith(LIB_PREFIX) ? state.library[id.slice(LIB_PREFIX.length, -4)] : state.presetIcons[id];
  if (!d) return false;
  const result = await guarded(() => api("/api/icon/upload", {name: id, data: pathToIconBytes(d)}));
  if (!result) return false;
  state.cardNames.push(id);
  return true;
}

async function pickIcon(index, id) {
  if (!state.profile) return;
  if (id && !(await ensureIconOnCard(id))) return;
  edit((p) => { p.buttons[index].icon = id; }, {panel: false});
  renderIconArea();
}

function slug(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

async function importImage(file, index) {
  if (!state.profile || !file) return;
  if (!/^image\//.test(file.type) && !/\.(png|bmp|jpe?g|gif)$/i.test(file.name)) {
    say("That isn't an image. Use a PNG, BMP, JPEG or GIF.", true);
    return;
  }
  const buffer = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < buffer.length; i++) binary += String.fromCharCode(buffer[i]);

  const converted = await guarded(() => api("/api/icon/convert", {image: btoa(binary), mode: "auto", threshold: 128}));
  if (!converted) return;
  if (converted.coverage < 0.01) {
    say("Nothing would show from that image. Try one with a clear shape on a plain or transparent background.", true);
    return;
  }

  let base = slug(file.name.replace(/\.[^.]+$/, "")) || "icon";
  if (base.startsWith(LIB_PREFIX)) base = "my-" + base;
  let name = base + ".bin";
  for (let n = 2; state.cardNames.includes(name); n++) name = base + "-" + n + ".bin";

  const uploaded = await guarded(() => api("/api/icon/upload", {name, data: converted.data}));
  if (!uploaded) return;
  state.cardNames.push(uploaded.name);
  state.cardIcons[uploaded.name] = rowsToPath(converted.rows);
  edit((p) => { p.buttons[index].icon = uploaded.name; }, {panel: false});
  state.iconQuery = "";
  state.iconPage = pageOfIcon(uploaded.name);
  renderPanel();
  say("Added “" + file.name + "” to key " + (index + 1));
}

/* --- firmware check -------------------------------------------------- */

/* "HapticPad 2.1.0 proto=1" -> [2, 1, 0] and 1. */
function padVersion(greeting) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(greeting || "");
  const p = /proto=(\d+)/.exec(greeting || "");
  return {version: m ? m.slice(1).map(Number) : null, proto: p ? Number(p[1]) : null};
}

function newer(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/* latest.json is written beside the page when it is published (the pages
 * workflow): the newest release and its UF2.  Served by hapticpad.py there
 * is none, and the check quietly does nothing. */
async function checkFirmware() {
  state.update = null;
  const pad = padVersion(state.greeting);
  if (pad.proto !== null && pad.proto !== 1) {
    say("This pad speaks protocol " + pad.proto + "; this page knows protocol 1, so some things may not work.", true);
  }
  let latest;
  try {
    const response = await fetch("latest.json", {cache: "no-store"});
    if (!response.ok) return;
    latest = await response.json();
  } catch (err) { return; }
  const want = padVersion(latest.version).version;
  if (!want || !pad.version || !latest.uf2 || !newer(want, pad.version)) return;
  state.update = latest;
  say("Firmware " + latest.version + " is out; this pad has " + pad.version.join(".") + ". Pad settings shows how to update.");
  if (state.drawer) renderDrawer();
}

function updateNotice() {
  const u = state.update;
  const have = padVersion(state.greeting).version;
  if (!u || !have) return "";
  return '<div class="section"><div class="label">Firmware ' + esc(u.version) + " is available</div>" +
    '<p class="hint" style="margin:6px 0 10px">This pad has ' + esc(have.join(".")) +
    ". Download the file, press <b>Firmware update mode</b> under Advanced, then copy the file onto the " +
    "<code>RPI-RP2</code> drive that appears. Profiles and settings stay on the pad.</p>" +
    '<a class="btn" href="' + esc(u.uf2) + '" download>Download firmware ' + esc(u.version) + "</a> " +
    '<a class="btn quiet" href="' + esc(u.notes) + '" target="_blank" rel="noopener">What\'s new</a></div>';
}

/* --- connection ------------------------------------------------------ */

async function findPad() {
  if (state.connected || state.connecting) return;
  let data;
  try {
    data = await api("/api/ports");
  } catch (err) {
    return;
  }
  state.ports = data.ports;
  if (data.supported !== undefined && state.webSerial !== data.supported) {
    state.webSerial = data.supported;
    renderPanel();
  }
  renderConn();

  if (data.connected) {
    // The server kept its link while the page reloaded.
    try {
      const info = await api("/api/info");
      await onConnected(data.connected, info.greeting);
    } catch (err) { /* try again next time round */ }
    return;
  }
  if (state.manualOff) return;

  const now = Date.now();
  for (const port of data.ports.filter((p) => p.likely)) {
    if (now - (state.failedPorts[port.device] || 0) < 15000) continue;
    if (await connect(port.device, true)) return;
  }
}

async function connect(port, quiet) {
  state.connecting = true;
  renderConn();
  try {
    const data = await api("/api/connect", {port});
    state.manualOff = false;
    await onConnected(data.device, data.greeting);
    return true;
  } catch (err) {
    state.failedPorts[port] = Date.now();
    if (!quiet) say("Couldn't connect to " + port + ": " + err.message, true);
    return false;
  } finally {
    state.connecting = false;
    renderConn();
  }
}

async function onConnected(device, greeting) {
  state.connected = true;
  state.device = device;
  state.greeting = greeting || "";
  if (device !== state.lastDevice) {
    // Another pad (or the demo's): nothing read from the last one applies.
    state.cache = {};
    state.names = {};
    state.lastDevice = device;
  }
  state.demoSent = [];
  // The demo pad is always the firmware this page was made with.
  if (device !== DEMO) checkFirmware();
  appendLog("connected to " + device + " - " + state.greeting);
  state.loading = true;
  renderAll();

  const settings = await guarded(() => api("/api/settings"));
  if (settings) state.settings = settings.settings;

  const active = await loadProfileList();
  state.padActive = (state.profiles.find((p) => p.active) || {}).file || null;
  state.loading = false;
  if (active) await openProfile(active, false);
  else renderAll();

  loadCardIcons().then(fetchNames);
}

function onDisconnected(message) {
  state.connected = false;
  state.update = null;
  state.device = "";
  state.greeting = "";
  state.profile = null;
  state.activeFile = null;
  state.profiles = [];
  state.cardNames = [];
  state.loading = false;
  state.rec = null;
  clearTimeout(state.saveTimer);
  state.save = "idle";
  if (message) say(message, true);
  renderAll();
}

async function disconnect() {
  await flushSave();
  const demo = inDemo();
  // Leaving the demo is not turning a pad off: a real one may connect.
  state.manualOff = !demo;
  await guarded(() => api("/api/disconnect", {}));
  onDisconnected();
  say(demo ? "Left the demo. Its changes are kept until you reload the page."
    : "Disconnected. Choose a port to connect again.");
}

async function startDemo() {
  closeMenus();
  state.manualOff = false;
  if (await connect(DEMO, false)) say("This is the demo pad. Change anything: nothing reaches a real HapticPad.");
}

/* Drains the device log, which doubles as the check that the pad is still
 * there: a failed call means the cable came out. */
async function poll() {
  if (state.connected && !state.connecting) {
    try {
      const epoch = state.profileEpoch;
      const data = await api(state.diag ? "/api/status" : "/api/logs");
      (data.logs || []).forEach(appendLog);
      if (data.active && epoch === state.profileEpoch) {
        try {
          await followPad(data.active);
        } catch (err) {
          appendLog("! could not follow the pad: " + err.message);
        }
      }
      if (data.status) {
        for (const [key] of STATUS_FIELDS) {
          const cell = $("st-" + key);
          if (cell) cell.textContent = data.status[key] !== undefined ? data.status[key] : "–";
        }
      }
    } catch (err) {
      appendLog("! link lost: " + err.message);
      try { await api("/api/disconnect", {}); } catch (ignored) { /* already gone */ }
      onDisconnected("Lost the pad. Plug it back in and it will reconnect.");
    }
  } else if (!state.connected) {
    await findPad();
  }
  setTimeout(poll, state.connected ? 900 : 2500);
}

/* --- profiles -------------------------------------------------------- */

/* PREV/NEXT on the pad itself, or its profile menu, changed the profile:
 * show the same one here.  Edits to the old one are saved first. */
async function followPad(file) {
  if (file === state.padActive) return;
  state.padActive = file;
  if (!state.profiles.some((p) => p.file === file)) await loadProfileList();
  state.profiles.forEach((p) => { p.active = p.file === file; });
  if (file === state.activeFile) { renderAll(); return; }
  await openProfile(file, false);
  say("The pad switched to “" + displayName(file) + "”");
}

function prettyFile(file) {
  const base = String(file || "").replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : "Untitled";
}

function displayName(file) {
  return state.names[file] || prettyFile(file);
}

async function loadProfileList() {
  const data = await guarded(() => api("/api/profiles"));
  if (!data) return null;
  state.profiles = data.profiles;
  const active = data.profiles.find((p) => p.active);
  return active ? active.file : (data.profiles[0] || {}).file || null;
}

async function fetchNames() {
  for (const entry of state.profiles.slice()) {
    if (!state.connected) return;
    if (state.names[entry.file]) continue;
    try {
      const data = await api("/api/profile?file=" + encodeURIComponent(entry.file));
      state.cache[entry.file] = data.profile;
      state.names[entry.file] = data.profile.name || prettyFile(entry.file);
    } catch (err) { /* keep the file name */ }
    renderProfileMenu();
  }
}

function normalise(profile) {
  const count = (state.vocab && state.vocab.buttons) || 6;
  profile.buttons = (profile.buttons || []).slice(0, count);
  while (profile.buttons.length < count) profile.buttons.push({label: "", icon: "", steps: []});
  for (const button of profile.buttons) {
    button.steps = (button.steps || []).map((s) => ({action: s.action || "", delay: s.delay || 0}));
    if (!button.steps.length) button.steps.push({action: "", delay: 0});
  }
  for (const key of ["led_mode", "led_primary", "led_secondary", "led_brightness",
                     "detents", "strength", "wheel_cw", "wheel_ccw"]) {
    profile[key] = profile[key] == null ? "" : String(profile[key]);
  }
  profile.extra = profile.extra || [];
  return profile;
}

function toServer(profile) {
  const out = clone(profile);
  out.buttons = profile.buttons.map((b) => ({
    label: b.label || "",
    icon: b.icon || "",
    steps: b.steps.filter((s) => s.action.trim())
                  .map((s) => ({action: s.action.trim(), delay: Math.max(0, parseInt(s.delay, 10) || 0)})),
  }));
  return out;
}

function blankProfile() {
  return normalise({
    filename: "", name: "", led_mode: "", led_primary: "", led_secondary: "", led_brightness: "",
    wheel: "clicky", wheel_func: "scroll", detents: "", strength: "", wheel_cw: "", wheel_ccw: "",
    extra: [], buttons: [],
  });
}

async function openProfile(file, activate) {
  await flushSave();
  let profile = state.cache[file];
  if (!profile) {
    const data = await guarded(() => api("/api/profile?file=" + encodeURIComponent(file)));
    if (!data) return;
    profile = data.profile;
    state.cache[file] = profile;
  }
  state.names[file] = profile.name || prettyFile(file);
  state.profile = normalise(clone(profile));
  state.profile.filename = file;
  state.activeFile = file;
  state.rec = null;
  state.typing = null;
  state.specialOpen = false;
  if (!state.sel) state.sel = {kind: "key", i: 0};
  if (state.sel.kind === "key") state.iconPage = pageOfIcon(state.profile.buttons[state.sel.i].icon);

  if (activate) {
    // A poll already in flight reports the old profile: make it stale.
    state.profileEpoch++;
    const ok = await guarded(() => api("/api/profile/activate", {file}));
    state.profileEpoch++;
    if (ok) {
      state.padActive = file;
      state.profiles.forEach((p) => { p.active = p.file === file; });
      say("The pad is now on “" + displayName(file) + "”");
    }
  }
  state.save = "idle";
  renderAll();
  schedulePreview(0);
}

function goToProfile(offset) {
  const n = state.profiles.length;
  if (!n) return;
  const here = Math.max(0, state.profiles.findIndex((p) => p.file === state.activeFile));
  openProfile(state.profiles[((here + offset) % n + n) % n].file, true);
}

function uniqueName(base) {
  const taken = new Set(Object.values(state.names).map((n) => n.toLowerCase()));
  let name = base.slice(0, NAME_MAX);
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    const suffix = " " + n;
    name = base.slice(0, NAME_MAX - suffix.length) + suffix;
  }
  return name;
}

function uniqueFile(name) {
  const taken = new Set(state.profiles.map((p) => p.file.toLowerCase()));
  const base = slug(name) || "profile";
  let file = base + ".txt";
  for (let n = 2; taken.has(file); n++) file = base + "-" + n + ".txt";
  return file;
}

async function newProfile(copyOf, baseName) {
  if (state.profiles.length >= MAX_PROFILES) {
    say("The pad holds " + MAX_PROFILES + " profiles. Delete one to make room.", true);
    return;
  }
  await flushSave();
  const profile = copyOf ? normalise(clone(copyOf)) : blankProfile();
  profile.name = uniqueName(baseName || (copyOf ? (copyOf.name || "Profile") + " copy" : "New profile"));
  profile.filename = uniqueFile(profile.name);

  const saved = await guarded(() => api("/api/profile/save", {profile: toServer(profile)}));
  if (!saved) return;
  profile.filename = saved.filename;
  state.cache[saved.filename] = toServer(profile);
  state.names[saved.filename] = profile.name;
  await guarded(() => api("/api/profile/activate", {file: saved.filename}));
  await loadProfileList();
  closeMenus();
  if (!copyOf) state.sel = {kind: "key", i: 0};
  await openProfile(saved.filename, false);
  const input = $("profile-name");
  input.focus();
  input.select();
}

/* Writes the profile order to the pad (/profiles/order.cfg) and reads the
 * list back, so the pad's PREV/NEXT order and this list agree. */
async function saveOrder(files) {
  await flushSave();
  if (!(await guarded(() => api("/api/profiles/order", {files})))) return;
  await loadProfileList();
  renderAll();
}

function moveProfile(file, to) {
  const files = state.profiles.map((p) => p.file);
  const from = files.indexOf(file);
  if (from < 0 || to < 0 || to >= files.length || to === from) return;
  files.splice(to, 0, files.splice(from, 1)[0]);
  saveOrder(files);
}

async function deleteProfile() {
  if (!state.profile) return;
  closeMenus();
  const file = state.activeFile;
  const name = displayName(file);
  if (state.profiles.length < 2) {
    say("Keep at least one profile on the pad.", true);
    return;
  }
  if (!confirm("Delete “" + name + "” from the pad?\n\nThis can't be undone.")) return;

  clearTimeout(state.saveTimer);
  await state.saveChain;
  const index = state.profiles.findIndex((p) => p.file === file);
  const ok = await guarded(() => api("/api/profile/delete", {file}));
  if (!ok) return;
  delete state.cache[file];
  delete state.names[file];
  await loadProfileList();
  const next = state.profiles[Math.max(0, Math.min(index, state.profiles.length - 1))];
  if (next) await openProfile(next.file, true);
  say("Deleted “" + name + "”");
}

/* --- new profile: blank, a copy, or a preset ------------------------- */

const PRESET_OS = [["any", "Any computer"], ["mac", "Mac"], ["win", "Windows"], ["linux", "Linux"]];
const OS_TAG = {mac: "Mac", win: "Windows", linux: "Linux"};

async function openNewDialog() {
  if (state.profiles.length >= MAX_PROFILES) {
    say("The pad holds " + MAX_PROFILES + " profiles. Delete one to make room.", true);
    return;
  }
  closeMenus();
  if (!state.presets) {
    try {
      const data = await (await fetch("presets.json")).json();
      state.presets = data.presets;
      state.presetIcons = data.icons || {};
      state.presetCategories = data.categories || [];
    } catch (err) { state.presets = []; }
  }
  Object.assign(state.newDlg, {open: true, source: state.presets.length ? "preset" : "blank", query: "", pick: null, category: "all"});
  $("new-dialog").classList.remove("hidden");
  renderNewDialog();
}

function closeNewDialog() {
  state.newDlg.open = false;
  $("new-dialog").classList.add("hidden");
}

function visiblePresets() {
  const {filters, query, category} = state.newDlg;
  const q = query.trim().toLowerCase();
  // A search looks in every category; otherwise the tab picks one.
  return (state.presets || []).filter((p) => p.os.some((o) => filters[o]) &&
    (q ? (p.profile.name + " " + p.summary).toLowerCase().includes(q) : category === "all" || p.category === category));
}

function renderNewDialog() {
  const dlg = state.newDlg;
  if (!dlg.open) return;
  const shown = visiblePresets();
  if (dlg.source === "preset" && !shown.some((p) => p.id === dlg.pick)) dlg.pick = shown.length ? shown[0].id : null;
  const picked = (state.presets || []).find((p) => p.id === dlg.pick);
  const tag = (os) => (os.includes("any") ? "" : '<span class="preset-tag">' + os.map((o) => OS_TAG[o]).join(" & ") + "</span>");
  const source = (id, title, sub) =>
    '<button class="new-source" data-act="new-source" data-source="' + id + '" aria-pressed="' + (dlg.source === id) + '">' +
    "<strong>" + title + '</strong><span class="hint">' + sub + "</span></button>";
  const createText = dlg.source === "blank" ? "Create blank profile"
    : dlg.source === "copy" ? "Duplicate “" + esc(state.profile ? state.profile.name : "") + "”"
    : picked ? "Add “" + esc(picked.profile.name) + "”" : "Add";

  $("new-body").innerHTML =
    '<div class="new-side"><h2>New profile</h2><span class="hint">Start from</span>' +
    source("preset", "A preset", "Ready-made keys and wheel") +
    source("blank", "Blank", "Six empty keys") +
    (state.profile ? source("copy", "A copy", "Of “" + esc(state.profile.name) + "”") : "") +
    '<span class="hint" style="margin-top:auto">' + state.profiles.length + " of " + MAX_PROFILES + " profiles used</span></div>" +
    '<div class="new-main">' +
    '<div class="new-filters">' + PRESET_OS.map(([id, name]) =>
      '<button class="chip" data-act="new-filter" data-filter="' + id + '" aria-pressed="' + !!dlg.filters[id] + '">' + name + "</button>").join("") +
    '<input id="new-search" class="field" type="search" placeholder="Find a preset" aria-label="Find a preset" value="' + esc(dlg.query) + '"></div>' +
    (state.presetCategories.length && !dlg.query.trim()
      ? '<div class="new-cats" role="tablist" aria-label="Kinds of preset">' + [["all", "All"]].concat(state.presetCategories).map(([id, name]) =>
          '<button role="tab" data-act="new-cat" data-cat="' + id + '" aria-selected="' + (dlg.category === id) + '">' + esc(name) + "</button>").join("") + "</div>"
      : "") +
    '<div class="preset-grid' + (dlg.source === "preset" ? "" : " dim") + '">' +
    (shown.length ? shown.map((p) =>
      '<button class="preset" data-act="new-pick" data-id="' + esc(p.id) + '" aria-pressed="' + (dlg.source === "preset" && p.id === dlg.pick) + '">' +
      '<canvas class="preset-oled" data-preset="' + esc(p.id) + '" width="256" height="128" aria-hidden="true"></canvas>' +
      "<strong>" + esc(p.profile.name) + " " + tag(p.os) + '</strong><span class="hint">' + esc(p.summary) + "</span></button>").join("")
      : '<p class="hint">No preset matches.</p>') + "</div>" +
    (dlg.source === "preset" && picked && picked.note ? '<p class="hint" style="margin:0">' + esc(picked.note) + "</p>" : "") +
    '<div class="new-foot"><span class="hint">Added as an ordinary profile: change anything afterwards.</span>' +
    '<button class="btn" data-act="new-cancel">Cancel</button>' +
    '<button class="btn primary" data-act="new-create"' + (dlg.source === "preset" && !picked ? " disabled" : "") + ">" + createText + "</button></div></div>";

  const search = $("new-search");
  search.addEventListener("input", () => {
    dlg.query = search.value;
    const at = search.selectionStart;
    renderNewDialog();
    $("new-search").focus();
    $("new-search").setSelectionRange(at, at);
  });
  drawPresetScreens(shown);
}

/* The 72 bytes of a library or preset icon, for the preset previews. */
function libraryIconBytes(id) {
  if (!id) return null;
  const d = id.startsWith(LIB_PREFIX) ? state.library[id.slice(LIB_PREFIX.length, -4)] : state.presetIcons[id];
  return d ? Uint8Array.from(atob(pathToIconBytes(d)), (c) => c.charCodeAt(0)) : null;
}

async function drawPresetScreens(shown) {
  if (!previewModule) previewModule = await import("./preview.js");
  for (const p of shown) {
    const element = document.querySelector('canvas[data-preset="' + p.id + '"]');
    if (!element) continue;
    const icons = {};
    for (const b of p.profile.buttons) if (b.icon) icons[b.icon] = libraryIconBytes(b.icon);
    paintCanvas(element, previewModule.renderProfile(p.profile, icons));
  }
}

async function createFromDialog() {
  const dlg = state.newDlg;
  if (dlg.source === "blank") { closeNewDialog(); await newProfile(null); return; }
  if (dlg.source === "copy") { closeNewDialog(); await newProfile(state.profile); return; }
  const preset = (state.presets || []).find((p) => p.id === dlg.pick);
  if (!preset) return;
  closeNewDialog();
  say("Adding “" + preset.profile.name + "”…");
  for (const b of preset.profile.buttons) {
    if (b.icon && !(await ensureIconOnCard(b.icon))) b.icon = "";
  }
  await newProfile(clone(preset.profile), preset.profile.name);
}

/* --- editing and saving ---------------------------------------------- */

function edit(change, options) {
  if (!state.profile) return;
  change(state.profile);
  scheduleSave();
  schedulePreview();
  renderPad();
  if (!options || options.panel !== false) renderPanel();
}

function scheduleSave() {
  state.save = "pending";
  renderSaveStatus();
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(saveNow, SAVE_DELAY);
}

function saveNow() {
  clearTimeout(state.saveTimer);
  state.saveTimer = null;
  if (!state.profile || !state.connected) return state.saveChain;
  const snapshot = toServer(state.profile);
  state.saveChain = state.saveChain.then(async () => {
    state.save = "saving";
    renderSaveStatus();
    try {
      const data = await api("/api/profile/save", {profile: snapshot});
      state.cache[data.filename] = snapshot;
      state.names[data.filename] = snapshot.name || prettyFile(data.filename);
      if (state.save === "saving") state.save = "saved";
    } catch (err) {
      state.save = "error";
      state.saveError = err.message;
    }
    renderSaveStatus();
    renderProfileMenu();
  });
  return state.saveChain;
}

async function flushSave() {
  if (state.saveTimer) await saveNow();
  else await state.saveChain;
}

function schedulePreview(delay) {
  clearTimeout(state.previewTimer);
  state.previewTimer = setTimeout(renderPreview, delay === undefined ? 150 : delay);
}

async function renderPreview() {
  const canvas = $("oled");
  const context = canvas.getContext("2d");
  context.fillStyle = "#05080a";
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (!state.profile) return;

  const index = state.profiles.findIndex((p) => p.file === state.activeFile);
  const data = await api("/api/preview", {
    profile: toServer(state.profile),
    index: index >= 0 ? index : null,
    total: state.profiles.length || null,
  }).catch(() => null);
  if (!data) return;

  const scale = 3;
  context.fillStyle = "#05080a";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = screenColour();
  data.rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (row[x] !== "1") { x++; continue; }
      const start = x;
      while (x < row.length && row[x] === "1") x++;
      context.fillRect(start * scale, y * scale, (x - start) * scale, scale);
    }
  });
}

function screenColour() {
  return (SCREEN_COLOURS[state.screenColour] || SCREEN_COLOURS.white)[0];
}

function applyScreenColour() {
  document.documentElement.style.setProperty("--oled-on", screenColour());
}

const BRIEF_TIPS_MS = 3500;      // later launches: on screen this long...
const BRIEF_FADE_MS = 250;       // ...then fades this fast; keep in step with app.css

/* Until the tips are dismissed they stay up.  After that they still appear
 * each time the configurator opens, but only for 3.5 seconds (two pulses of
 * the outlines) and without the Got it button, then fade away. */
function renderTips() {
  const tips = $("tips");
  const device = $("device");
  const ready = !!state.profile;

  if (!state.tipsDismissed) {
    tips.hidden = !ready;
    tips.classList.remove("fading", "brief");
    device.classList.toggle("coach", ready);
    device.classList.remove("brief");
    return;
  }

  if (state.briefTips === "idle" && ready) {
    state.briefTips = "showing";
    tips.hidden = false;
    tips.classList.remove("fading");
    tips.classList.add("brief");
    device.classList.add("coach", "brief");
    state.briefTimer = setTimeout(() => {
      state.briefTips = "fading";
      tips.classList.add("fading");
      state.briefTimer = setTimeout(endBriefTips, BRIEF_FADE_MS);
    }, BRIEF_TIPS_MS);
    return;
  }
  if (state.briefTips === "showing" || state.briefTips === "fading") return;
  tips.hidden = true;
  device.classList.remove("coach", "brief");
}

function endBriefTips() {
  clearTimeout(state.briefTimer);
  state.briefTips = "done";
  $("tips").hidden = true;
  $("tips").classList.remove("fading", "brief");
  $("device").classList.remove("coach", "brief");
}

/* Sends one action from Try it.  The demo pad sends nothing anywhere, so
 * what it would have sent is shown in the demo bar instead. */
async function sendTest(action) {
  const sent = await guarded(() => api("/api/test", {action}));
  if (sent && inDemo()) {
    state.demoSent.push(action);
    renderDemoBar();
  }
  return sent;
}

async function tryKey(index) {
  const max = (state.vocab && state.vocab.max_steps) || 8;
  const {run, refused, cut} = padRuns(state.profile.buttons[index].steps, max);
  if (!run.length) {
    say(refused ? "The pad can't run any of key " + (index + 1) + "'s steps." : "Key " + (index + 1) + " doesn't do anything yet.", !!refused);
    return;
  }
  // The pad lets go of anything a HOLD left down when a key's last step is
  // done; steps tried one at a time need that done here, or a HOLD with no
  // RELEASE leaves the key stuck on this computer.  Only the steps the pad
  // itself runs are sent: the first eight it accepts.
  let holding = false;
  const letGo = () => (holding ? sendTest("RELEASE") : true);
  state.demoSent = [];
  for (const step of run) {
    const action = step.action;
    if (/^HOLD:/i.test(action)) holding = true;
    else if (/^RELEASE/i.test(action)) holding = false;
    if (!/^(WAIT|DELAY)$/i.test(action)) {
      if (!(await sendTest(action))) { await letGo(); return; }
    }
    if (step.delay) await sleep(step.delay);
  }
  await letGo();
  const sent = run.filter((s) => !/^(WAIT|DELAY)$/i.test(s.action)).map((s) => describe(s.action));
  const notes = [];
  if (refused) notes.push("skipped " + refused + (refused === 1 ? " step" : " steps") + " the pad can't read");
  if (cut) notes.push("left out " + cut + (cut === 1 ? " step" : " steps") + " past the pad's " + max);
  say((inDemo() ? "A real pad would send " : "Sent ") + (sent.length ? sent.join(", then ") : "a wait") + " to your computer" +
      (notes.length ? "; " + notes.join(" and ") + ", as the pad does" : ""));
}

async function tryWheel(dir) {
  const p = state.profile;
  const preset = presetFor(p.wheel_func);
  const action = dir === "cw" ? (p.wheel_cw || preset.cw) : (p.wheel_ccw || preset.ccw);
  if (!action) return;
  state.demoSent = [];
  if (await sendTest(action)) say((inDemo() ? "A real pad would send " : "Sent ") + describe(action));
}

function presetFor(name) {
  const funcs = (state.vocab && state.vocab.wheel_funcs) || [];
  return funcs.find((f) => f.name === name) || {name, cw: "", ccw: ""};
}

/* --- device settings ------------------------------------------------- */

async function setSetting(key, value) {
  value = String(value);
  state.settings[key] = value;
  const ok = await guarded(() => api("/api/settings", {key, value}));
  if (!ok) return;
  renderPad();
  // Written to the card once you stop changing things.
  state.save = "pending";
  renderSaveStatus();
  clearTimeout(state.settingsSaveTimer);
  state.settingsSaveTimer = setTimeout(async () => {
    state.save = "saving";
    renderSaveStatus();
    try {
      await api("/api/settings/save", {});
      state.save = "saved";
    } catch (err) {
      state.save = "error";
      state.saveError = err.message;
    }
    renderSaveStatus();
  }, 1200);
}

/* --- rendering: top bar ---------------------------------------------- */

function renderAll() {
  renderConn();
  renderHeader();
  renderProfileMenu();
  renderPad();
  renderPanel();
  renderSaveStatus();
  renderTips();
  if (state.drawer) renderDrawer();
}

function renderConn() {
  const button = $("conn-button");
  const dot = button.querySelector(".dot");
  const text = button.querySelector(".text");
  dot.className = "dot" + (state.connected ? (inDemo() ? " demo" : " ok") : state.connecting ? " busy" : "");
  text.textContent = inDemo() ? "Demo pad" : state.connected ? "HapticPad connected"
    : state.connecting ? "Connecting…" : (state.manualOff ? "Not connected" : "Looking for your pad…");

  renderDemoBar();
  const menu = $("conn-menu");
  if (menu.classList.contains("hidden")) return;
  const demoButton = LOCAL ? '<button class="btn quiet" data-act="demo">No pad? Try the demo</button>' : "";
  if (inDemo()) {
    menu.innerHTML =
      '<div style="padding:8px 8px 4px;font-weight:600">The demo pad</div>' +
      '<div class="hint" style="padding:0 8px 8px">A pretend pad with the starter profiles. Nothing here reaches a real HapticPad, ' +
      "and its changes last until you reload the page.</div>" +
      (state.webSerial === false ? "" : '<button class="btn" data-act="choose-pad">Connect your HapticPad</button>') +
      '<button class="btn quiet" data-act="disconnect">Leave the demo</button>';
  } else if (state.connected) {
    menu.innerHTML =
      '<div style="padding:8px 8px 4px;font-weight:600">Connected automatically</div>' +
      '<div class="hint" style="padding:0 8px 8px">' + esc(state.greeting) + " on <code>" + esc(state.device) + "</code></div>" +
      '<button class="btn" data-act="disconnect">Disconnect</button>';
  } else if (LOCAL) {
    menu.innerHTML =
      '<div style="padding:8px 8px 4px;font-weight:600">' + (state.manualOff ? "Not connected" : "Looking for your pad…") + "</div>" +
      (state.webSerial === false
        ? '<div class="hint" style="padding:0 8px 8px">This browser cannot reach a USB pad. Open this page in Chrome or Edge.</div>'
        : '<div class="hint" style="padding:0 8px 8px">Plug the pad in with a USB cable, then choose it once. After that it connects by itself.</div>' +
          '<button class="btn" data-act="choose-pad">Connect your HapticPad</button>') +
      demoButton;
  } else {
    const ports = state.ports.length
      ? state.ports.map((p) =>
          '<div class="port"><code title="' + esc(p.description) + '">' + esc(p.device) + "</code>" +
          '<button class="btn small" data-act="connect" data-port="' + esc(p.device) + '">' +
          (p.likely ? "Connect" : "Try") + "</button></div>").join("")
      : '<div class="hint" style="padding:0 8px">No serial ports found.</div>';
    menu.innerHTML =
      '<div style="padding:8px 8px 4px;font-weight:600">' + (state.manualOff ? "Not connected" : "Looking for your pad…") + "</div>" +
      '<div class="hint" style="padding:0 8px 8px">Plug the pad in with a USB cable. It connects by itself when it is found.</div>' +
      '<div class="port-list">' + ports + "</div>";
  }
}

/* The strip under the top bar while the demo pad is connected: what it is,
 * and what Try it would have sent to the computer. */
function renderDemoBar() {
  const bar = $("demo-bar");
  bar.hidden = !inDemo();
  if (bar.hidden) return;
  const sent = state.demoSent;
  $("demo-sent").innerHTML = sent.length
    ? '<span class="hint">Try it would send:</span> ' + sent.map((a) =>
        /^TEXT:/i.test(a)
          ? '<span class="demo-chip text" title="Typed text">' + esc(a.slice(5)) + "</span>"
          : '<span class="demo-chip">' + esc(describe(a)) + "</span>").join('<span class="hint">then</span>')
    : '<span class="hint">Press <b>Try it</b> on a key to see what the pad would send to your computer.</span>';
}

function renderHeader() {
  const has = !!state.profile;
  const index = state.profiles.findIndex((p) => p.file === state.activeFile);
  $("profile-button").disabled = !state.connected || !state.profiles.length;
  $("profile-button-count").textContent = has && index >= 0 ? (index + 1) + " / " + state.profiles.length : "";
  $("profile-prev").disabled = $("profile-next").disabled = state.profiles.length < 2;
  $("settings-button").disabled = !state.connected;
  $("profile-more").disabled = !has;
  $("profile-new").disabled = state.profiles.length >= MAX_PROFILES;
  const name = $("profile-name");
  name.disabled = !has;
  // Leave the box alone while it is being typed in - unless it now belongs
  // to a different profile.
  if (document.activeElement !== name || name.dataset.file !== String(state.activeFile)) {
    name.value = has ? state.profile.name : "";
    name.dataset.file = String(state.activeFile);
  }
  name.placeholder = has ? prettyFile(state.activeFile) : "";
}

function renderProfileMenu() {
  if ($("profile-menu").classList.contains("hidden")) {
    renderHeader();
    return;
  }
  const query = $("profile-search").value.trim().toLowerCase();
  const rows = state.profiles
    .map((p, i) => ({file: p.file, i, name: displayName(p.file)}))
    .filter((r) => !query || r.name.toLowerCase().includes(query) || r.file.toLowerCase().includes(query));
  // Dragging reorders, but only the whole list: not a filtered one.
  const drag = !query && state.profiles.length > 1;
  $("profile-list").innerHTML = rows.length
    ? rows.map((r) =>
        '<button class="opt" role="option" aria-selected="' + (r.file === state.activeFile) + '" data-act="open-profile" data-file="' + esc(r.file) + '"' +
        (drag ? ' draggable="true" data-index="' + r.i + '"' : "") + ">" +
        (drag ? '<span class="grip" aria-hidden="true" title="Drag to reorder">⋮⋮</span>' : "") +
        '<span class="opt-name">' + esc(r.name) + '</span><span class="hint">' + (r.i + 1) + "</span></button>").join("")
    : '<p class="hint" style="margin:0;padding:10px">No profile with that name.</p>';
  $("profile-count").textContent = state.profiles.length + " of " + MAX_PROFILES + " profiles" +
    (drag ? " · drag to reorder" : "");
  $("profile-new").disabled = state.profiles.length >= MAX_PROFILES;
  renderHeader();
}

function renderSaveStatus() {
  const box = $("save-status");
  const dot = box.querySelector(".dot");
  const text = box.querySelector(".text");
  box.classList.toggle("error", state.save === "error");
  box.hidden = state.save === "idle";
  if (state.save === "pending" || state.save === "saving") {
    dot.className = "dot busy";
    text.textContent = "Saving to pad…";
  } else if (state.save === "saved") {
    dot.className = "dot ok";
    text.textContent = "Saved on pad";
  } else if (state.save === "error") {
    dot.className = "dot bad";
    text.textContent = "Couldn't save: " + state.saveError;
  }
}

/* --- rendering: the pad ---------------------------------------------- */

function buildPad() {
  const top = $("keys-top");
  const bottom = $("keys-bottom");
  const cells = $("oled-cells");
  for (let i = 0; i < 6; i++) {
    const key = document.createElement("button");
    key.className = "key";
    key.dataset.padKey = i;
    (i < 3 ? top : bottom).appendChild(key);

    // The screen cell over the same key, where preview.py draws it: 42 px
    // wide, rows 0-25 at the top and 39-63 at the bottom, at 3x.
    const cell = document.createElement("button");
    cell.className = "oled-cell";
    cell.dataset.padKey = i;
    cell.style.left = (i % 3) * 43 * 3 + "px";
    cell.style.top = (i < 3 ? 0 : 39) * 3 + "px";
    cell.style.height = (i < 3 ? 26 : 25) * 3 + "px";
    cells.appendChild(cell);
  }
  for (const element of document.querySelectorAll("[data-pad-key]")) {
    element.addEventListener("click", () => select({kind: "key", i: +element.dataset.padKey}));
    element.addEventListener("dragover", (event) => {
      if (!state.profile) return;
      event.preventDefault();
      element.classList.add("drop");
    });
    element.addEventListener("dragleave", () => element.classList.remove("drop"));
    element.addEventListener("drop", (event) => {
      event.preventDefault();
      element.classList.remove("drop");
      const file = event.dataTransfer.files[0];
      const index = +element.dataset.padKey;
      state.keyTab = "look";
      select({kind: "key", i: index});
      importImage(file, index);
    });
  }
  $("ring").addEventListener("click", () => select({kind: "ring"}));
  // The two buttons above the wheel do on screen what they do on the pad.
  // PREV and NEXT are built in, so clicking them explains what they do;
  // the arrows by the profile's name switch profiles.
  $("menu-prev").addEventListener("click", () => select({kind: "nav"}));
  $("menu-next").addEventListener("click", () => select({kind: "nav"}));
  $("knob").addEventListener("click", () => select({kind: "wheel"}));

  const dots = $("ring-dots");
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 - Math.PI / 2;
    const dot = document.createElement("span");
    dot.style.left = (150 + 135 * Math.cos(a) - 5).toFixed(1) + "px";
    dot.style.top = (150 + 135 * Math.sin(a) - 5).toFixed(1) + "px";
    dots.appendChild(dot);
  }
}

function renderPad() {
  const p = state.profile;
  $("device").classList.toggle("off", !p);
  const sel = state.sel || {};
  for (const element of document.querySelectorAll("[data-pad-key]")) {
    const i = +element.dataset.padKey;
    element.classList.toggle("on", !!p && sel.kind === "key" && sel.i === i);
    const first = p ? p.buttons[i].steps[0] : null;
    element.setAttribute("aria-label", "Key " + (i + 1) + (first ? ": " + describe(first.action) : ""));
    element.dataset.tip = "Key " + (i + 1);
  }
  $("ring").classList.toggle("on", !!p && sel.kind === "ring");
  $("knob").classList.toggle("on", !!p && sel.kind === "wheel");
  $("menu-prev").classList.toggle("on", !!p && sel.kind === "nav");
  $("menu-next").classList.toggle("on", !!p && sel.kind === "nav");

  // Light ring
  const led = effectiveLed();
  const dots = $("ring-dots");
  dots.className = "ring-dots" + (p && led.mode === "breath" ? " anim-breath" : p && led.mode === "rainbow" ? " anim-spin" : "");
  const level = led.brightness / 255;
  [...dots.children].forEach((dot, i) => {
    let colour = led.primary;
    let opacity = 0.25 + 0.75 * level;
    if (!p || led.mode === "off") { colour = "#2b2f34"; opacity = 1; }
    else if (led.mode === "rainbow") colour = "hsl(" + i * 15 + ",90%,58%)";
    else if (led.mode === "bands") colour = i < 12 ? led.primary : led.secondary;
    else if (led.mode === "halo") opacity *= 0.25 + 0.75 * Math.abs(Math.cos((i / 24) * Math.PI));
    else if (led.mode === "reactive") opacity *= (i <= 2 || i >= 22) ? 1 : 0.2;
    dot.style.background = colour;
    dot.style.opacity = opacity.toFixed(2);
    dot.style.boxShadow = colour === "#2b2f34" ? "none" : "0 0 10px 2px " + colour;
  });

  // Wheel: one tick per detent when it clicks
  const ticks = $("knob-ticks");
  const clicky = p && p.wheel === "clicky";
  const count = clicky ? Math.min(effectiveDetents(), 60) : 0;
  if (ticks.childElementCount !== count) {
    ticks.innerHTML = "";
    for (let i = 0; i < count; i++) {
      const tick = document.createElement("span");
      tick.style.transform = "rotate(" + (i * 360 / count).toFixed(2) + "deg)";
      ticks.appendChild(tick);
    }
  }
  $("knob").classList.toggle("idle", !!p && p.wheel === "off");
}

function effectiveDetents() {
  const p = state.profile || {};
  return parseInt(p.detents, 10) || parseInt(state.settings.haptic_detents, 10) || 24;
}

function effectiveStrength() {
  const p = state.profile || {};
  return parseFloat(p.strength) || parseFloat(state.settings.haptic_strength) || 1;
}

function select(sel) {
  if (!state.profile) return;
  state.sel = sel;
  state.rec = null;
  state.typing = null;
  state.specialOpen = false;
  state.iconQuery = "";
  if (sel.kind === "key") state.iconPage = pageOfIcon(state.profile.buttons[sel.i].icon);
  renderPad();
  renderPanel();
}

/* --- rendering: the side panel --------------------------------------- */

function renderPanel() {
  const panel = $("panel");
  let html;
  if (!state.connected) {
    html = '<div class="empty"><div class="title">' + (state.connecting ? "Connecting…" : "Plug in your HapticPad") + "</div>" +
      (LOCAL
        ? (state.webSerial === false
            ? '<p class="hint">This browser cannot reach a USB pad. Open this page in Chrome or Edge.</p>'
            : '<p class="hint">Plug it in with a USB cable, then choose it once. After that it connects by itself.</p>' +
              '<button class="btn" data-act="choose-pad">Connect your HapticPad</button>') +
          '<p class="hint demo-offer">No pad? The demo is a pretend one with the starter profiles, ' +
          "so you can see how everything works first.</p>" +
          '<button class="btn quiet" data-act="demo">Try the demo</button></div>'
        : '<p class="hint">It connects by itself as soon as it is found. Nothing to choose.</p>' +
          '<button class="btn quiet" data-act="open-conn">Choose a port yourself</button></div>');
  } else if (state.loading) {
    html = '<div class="empty"><div class="title">Reading your pad…</div></div>';
  } else if (!state.profile) {
    html = '<div class="empty"><div class="title">No profiles on the pad yet</div>' +
      '<p class="hint">A profile is one set of keys, wheel and lighting. Make one to get started.</p>' +
      '<button class="btn" data-act="new-profile">+ New profile</button></div>';
  } else if (!state.sel) {
    html = '<div class="empty"><div class="title">Pick something on the pad</div>' +
      '<p class="hint">Each part has its own settings.</p>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">' +
      '<button class="btn" data-act="pick-key" data-i="0">Keys</button>' +
      '<button class="btn" data-act="pick-wheel">Wheel</button>' +
      '<button class="btn" data-act="pick-ring">Light ring</button></div></div>';
  } else if (state.sel.kind === "key") {
    html = keyPanel(state.sel.i);
  } else if (state.sel.kind === "wheel") {
    html = wheelPanel();
  } else if (state.sel.kind === "nav") {
    html = navPanel();
  } else {
    html = ringPanel();
  }
  // Redrawing the panel would otherwise throw away the macro list's scroll.
  const oldList = panel.querySelector(".steps");
  const oldScroll = oldList ? oldList.scrollTop : 0;
  panel.innerHTML = html;
  const list = panel.querySelector(".steps");
  if (list) list.scrollTop = state.stepsToEnd ? list.scrollHeight : oldScroll;
  state.stepsToEnd = false;
  if (state.sel && state.sel.kind === "key" && state.profile) renderIconArea();
  if (state.sel && state.sel.kind === "nav" && state.profile) drawNavScreens();

  const focus = panel.querySelector(".rec, [data-typer]");
  if (focus) {
    focus.focus();
    if (focus.dataset.typer) { focus.setSelectionRange(focus.value.length, focus.value.length); showSuggest(focus); }
  } else hideSuggest();
}

function recordInput(id, label) {
  return '<input class="rec" data-rec="' + id + '" placeholder="Press a shortcut now… (click away to cancel)" aria-label="' + esc(label) + '">';
}

function keyPanel(i) {
  const button = state.profile.buttons[i];
  const max = (state.vocab && state.vocab.max_steps) || 8;
  const tabs = [["action", "Action"], ["look", "Icon & label"]];
  const head = '<div class="panel-head"><h2>Key ' + (i + 1) + '</h2><button class="btn" data-act="try-key">' + ICON_PLAY + " Try it</button></div>" +
    '<div class="seg key-tabs" role="tablist" aria-label="Key settings">' + tabs.map(([id, name]) =>
      '<button role="tab" data-act="key-tab" data-tab="' + id + '" aria-selected="' + (state.keyTab === id) + '" aria-pressed="' + (state.keyTab === id) + '">' + name + "</button>").join("") + "</div>";

  if (state.keyTab === "look") {
    return head +
      '<div class="section first"><div class="label"><span>Icon</span>' +
      '<input class="field" type="search" data-field="icon-search" placeholder="Search" aria-label="Search icons" value="' + esc(state.iconQuery) +
      '" style="width:160px;height:34px;font-weight:400"></div><div id="icon-area"></div>' +
      '<p class="hint" style="margin:8px 0 0">Icons from Pixelarticons, drawn on the same 24×24 grid as the screen. You can also drop any image onto a key.</p></div>' +
      '<div class="section"><label class="label" style="display:block">Label <span class="hint" style="font-weight:400">· optional, shown under the icon or on its own</span>' +
      '<input class="field" data-field="label" maxlength="' + LABEL_MAX + '" value="' + esc(button.label) + '" placeholder="e.g. Save" style="margin-top:10px;font-weight:400"></label></div>';
  }

  // One compact row per step, with the wait after it inline, so five steps
  // fit without scrolling; more than that scroll inside the list.
  const steps = button.steps.map((step, j) => {
    let main;
    if (/^TEXT:/i.test(step.action) && state.typing !== "k" + j) {
      main = '<label class="step-text"><span class="hint">Types</span><input class="field" data-field="text" data-j="' + j +
             '" value="' + esc(step.action.slice(5)) + '" placeholder="text to type"></label>';
    } else {
      main = shortcutField("k" + j, step.action, "Step " + (j + 1));
    }
    const wait = j < button.steps.length - 1
      ? '<label class="wait" title="Wait after this step"><span class="hint">then</span><input class="field" type="number" min="0" max="60000" step="50" data-field="delay" data-j="' + j +
        '" value="' + (step.delay || 0) + '" aria-label="Wait after step ' + (j + 1) + ', in milliseconds"><span class="hint">ms</span></label>'
      : '<span class="wait" aria-hidden="true"></span>';
    const remove = button.steps.length > 1
      ? '<button class="btn quiet icon step-remove" data-act="remove-step" data-j="' + j + '" aria-label="Remove step ' + (j + 1) + '">' + ICON_X + "</button>"
      : "";
    return '<div class="step-row"><span class="step-num" aria-hidden="true">' + (j + 1) + "</span>" + main + wait + remove + "</div>";
  }).join("");

  // A file can hold more steps than the pad runs, or steps it can't read;
  // they are kept, and the panel says what the pad does with them.
  const {refused, cut} = padRuns(button.steps, max);
  const stepsNote = refused || cut
    ? '<p class="hint" style="margin:8px 0 0">' +
      (cut ? "The pad runs only the first " + max + " steps; the rest stay in the file. " : "") +
      (refused ? "The pad skips " + (refused === 1 ? "a step" : refused + " steps") + " it can't read." : "") + "</p>"
    : "";

  const specials = state.specialOpen
    ? '<div class="pop specials">' + SPECIALS.map((code) =>
        '<button class="btn" data-act="special" data-code="' + code + '">' +
        esc(code === "TEXT:" ? "Type some text" : PRETTY[code]) + "</button>").join("") + "</div>"
    : "";

  return head +
    '<div class="section first"><div class="label"><span>When pressed</span>' +
    (padSlots(button.steps) > 1 ? '<span class="hint" style="font-weight:400">' + padSlots(button.steps) + " of " + max + " steps</span>" : "") +
    '</div><div class="steps">' + steps + "</div>" + stepsNote +
    '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;position:relative">' +
    '<button class="btn" data-act="add-step"' + (padSlots(button.steps) >= max ? " disabled" : "") + ">+ Add a step</button>" +
    '<button class="btn quiet" data-act="toggle-special" aria-expanded="' + state.specialOpen + '">Media, mouse or text…</button>' +
    specials + "</div></div>";
}

function pageOfIcon(id) {
  if (!id) return 0;
  const index = iconEntries().findIndex((e) => e.id === id);
  return index >= 0 ? Math.floor(index / ICON_PAGE) : 0;
}

/* Only the grid and pager are redrawn, so the search box keeps its focus. */
function renderIconArea() {
  const area = $("icon-area");
  if (!area || !state.profile || !state.sel || state.sel.kind !== "key") return;
  const current = state.profile.buttons[state.sel.i].icon || "";
  const query = state.iconQuery.trim().toLowerCase();
  const entries = iconEntries();
  const matches = entries.filter((e) => !query || e.label.toLowerCase().includes(query) || e.id.toLowerCase().includes(query));
  const pages = Math.max(1, Math.ceil(matches.length / ICON_PAGE));
  const page = Math.min(state.iconPage, pages - 1);
  const shown = matches.slice(page * ICON_PAGE, (page + 1) * ICON_PAGE);

  const tile = (id, label, d, extra) =>
    '<button class="itile' + (extra || "") + '" data-act="icon" data-id="' + esc(id) + '" aria-pressed="' + (current === id) +
    '" aria-label="' + esc(label) + '" title="' + esc(label) + '">' +
    '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="' + d + '"/></svg></button>';

  const grid = '<button class="itile up" data-act="icon-upload" aria-label="Use your own image" title="Use your own image">' + ICON_UPLOAD + "</button>" +
    tile("", "No icon", NONE_D) +
    shown.map((e) => tile(e.id, e.label, e.d)).join("");

  let status;
  if (!state.libNames.length && !state.cardNames.length) status = "Loading icons…";
  else if (query) status = matches.length + " of " + entries.length + " icons match";
  else status = entries.length + " icons";
  if (current && !entries.some((e) => e.id === current)) status = "This key's icon “" + current + "” isn't on the pad";

  area.innerHTML = '<div class="icon-grid">' + grid + "</div>" +
    '<div class="pager hint"><span>' + esc(status) + "</span>" +
    (pages > 1
      ? '<div class="pager-nav"><button class="btn quiet icon" data-act="icon-page" data-step="-1" aria-label="Previous page of icons"' + (page === 0 ? " disabled" : "") + ">" + ICON_PREV + "</button>" +
        '<span aria-live="polite">' + (page + 1) + " of " + pages + "</span>" +
        '<button class="btn quiet icon" data-act="icon-page" data-step="1" aria-label="Next page of icons"' + (page >= pages - 1 ? " disabled" : "") + ">" + ICON_NEXT + "</button></div>"
      : "") + "</div>";
}

function wheelPanel() {
  const p = state.profile;
  const funcs = (state.vocab && state.vocab.wheel_funcs) || [];
  const tiles = funcs.map((f) => {
    const [name, sub] = WHEEL_FUNC_TEXT[f.name] || [f.name, f.help];
    return '<button class="tile" data-act="func" data-name="' + esc(f.name) +
      '" aria-pressed="' + (p.wheel_func === f.name) + '">' + esc(name) + "<small>" + esc(sub) + "</small></button>";
  }).join("");

  let directions;
  if (p.wheel_func === "custom") {
    directions = '<div class="stack" style="margin-top:14px">' + [["cw", "Clockwise", p.wheel_cw], ["ccw", "Anticlockwise", p.wheel_ccw]].map(([dir, title, action]) =>
      '<div class="dir-row"><span class="hint">' + title + "</span>" +
      shortcutField(dir, action, title) + "</div>").join("") + "</div>";
  } else {
    const preset = presetFor(p.wheel_func);
    const cw = p.wheel_cw || preset.cw;
    const ccw = p.wheel_ccw || preset.ccw;
    directions = cw || ccw
      ? '<div class="hint" style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:12px">Clockwise ' + capsHtml(cw) +
        " · anticlockwise " + capsHtml(ccw) + "</div>" : "";
  }

  const feel = FEELS.find((f) => f[0] === p.wheel) || FEELS[2];
  const strengthDefault = !p.strength;
  const clicky = p.wheel === "clicky"
    ? '<div class="stack" style="gap:18px;margin-top:18px">' +
      '<label style="display:block"><span class="row" style="min-height:0;margin-bottom:6px"><span style="font-weight:500">Clicks per turn</span>' +
      '<span class="hint" id="detents-out">' + effectiveDetents() + "</span></span>" +
      '<input type="range" min="1" max="200" step="1" value="' + effectiveDetents() + '" data-field="detents">' +
      '<span class="ends"><span>Few, chunky</span><span>Many, fine</span></span></label>' +
      '<div><div class="row" style="min-height:0;margin-bottom:6px"><span style="font-weight:500">Click strength</span>' +
      '<span class="hint" style="display:flex;align-items:center;gap:8px">Pad default ' +
      '<button class="switch" role="switch" aria-checked="' + strengthDefault + '" aria-label="Use the pad\'s default strength" data-act="strength-default"></button></span></div>' +
      (strengthDefault ? "" :
        '<input type="range" min="0.2" max="5" step="0.1" value="' + effectiveStrength() + '" data-field="strength" aria-label="Click strength">' +
        '<span class="ends"><span>Gentle</span><span>Firm</span></span>') + "</div></div>"
    : "";

  return '<h2>Wheel</h2>' +
    '<div class="section first"><div class="label">Turning does</div><div class="tiles">' + tiles + "</div>" + directions +
    "</div>" +
    '<div class="section"><div class="label">Feel</div><div class="seg" role="group" aria-label="Wheel feel">' +
    FEELS.map(([mode, name]) => '<button data-act="feel" data-mode="' + mode + '" aria-pressed="' + (p.wheel === mode) + '">' + name + "</button>").join("") +
    '</div><p class="hint" style="margin:10px 0 0">' + feel[2] + "</p>" + clicky +
    '<p class="hint" style="margin:18px 0 0">Changes reach the wheel a moment after you make them, so you can feel them before you move on.</p></div>';
}

/* PREV and NEXT: what tapping, holding and pressing both do on the pad,
 * with the two screens they open drawn as the pad draws them. */
function navPanel() {
  const row = (what, sub, text, screen) =>
    '<div class="gesture"><div><div class="what">' + what + '</div><div class="hint">' + sub + "</div></div>" +
    '<p class="hint">' + text + "</p>" +
    (screen ? '<canvas class="mini-oled" id="' + screen + '" width="256" height="128" aria-hidden="true"></canvas>' : "<span></span>") + "</div>";
  return "<h2>PREV and NEXT</h2>" +
    '<p class="hint" style="margin:6px 0 4px">Built into the pad: the same in every profile, so there is nothing to set here.</p>' +
    row("Tap", "either one", "Previous or next profile, in order. The arrows beside the profile's name do the same here.", "") +
    row("Hold", "either one", "Opens the profile list. Turn the wheel to move through it, then tap PREV or NEXT to switch.", "nav-list") +
    row("Both", "together", "Opens the settings menu. The wheel moves; key 3 selects or edits, key 2 goes back or cancels an edit.", "nav-menu");
}

let previewModule = null;
async function drawNavScreens() {
  if (!previewModule) previewModule = await import("./preview.js");
  const {renderProfileList, renderMenu} = previewModule;
  const names = state.profiles.map((p) => displayName(p.file));
  const active = Math.max(0, state.profiles.findIndex((p) => p.file === state.activeFile));
  const s = state.settings || {};
  const pct = (v) => Math.round((parseInt(v, 10) || 0) * 100 / 255) + "%";
  const menu = [["Back", ""], ["LED mode", s.led_mode || "rainbow"], ["Brightness", pct(s.led_brightness)],
    ["Haptic", (parseFloat(s.haptic_strength) || 1).toFixed(1)]];
  paintScreen("nav-list", renderProfileList(names.length ? names : ["My profile"], active, active));
  paintScreen("nav-menu", renderMenu(menu, 1, 14, ["SETTINGS", "BACK", "EDIT"]));
}

function paintScreen(id, canvas) {
  const element = $(id);
  if (element) paintCanvas(element, canvas);
}

function paintCanvas(element, canvas) {
  const context = element.getContext("2d");
  const scale = element.width / canvas.width;
  context.fillStyle = "#05080a";
  context.fillRect(0, 0, element.width, element.height);
  context.fillStyle = screenColour();
  canvas.rows.forEach((row, y) => row.forEach((on, x) => { if (on) context.fillRect(x * scale, y * scale, scale, scale); }));
}

function effectSwatch(mode, led) {
  if (mode === "off") return "background:var(--s2)";
  if (mode === "rainbow") return "background:conic-gradient(#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)";
  if (mode === "bands") return "background:linear-gradient(90deg," + led.primary + " 50%," + led.secondary + " 50%)";
  if (mode === "halo") return "background:radial-gradient(circle,transparent 40%," + led.primary + " 70%)";
  if (mode === "breath") return "background:radial-gradient(circle," + led.primary + ",transparent 75%)";
  if (mode === "reactive") return "background:conic-gradient(" + led.primary + " 0 25%,var(--s2) 25%)";
  return "background:" + led.primary;
}

function colourPicker(act, which, current) {
  return '<div class="swatches">' + COLOURS.map(([hex, name]) =>
    '<button class="swatch" style="background:' + hex + '" data-act="' + act + '" data-which="' + which + '" data-hex="' + hex +
    '" aria-pressed="' + (current === hex) + '" aria-label="' + name + '"></button>').join("") +
    '<input class="colour-other" type="color" data-colour="' + which + '" value="' + current.toLowerCase() +
    '" aria-label="Another colour" title="Another colour"></div>';
}

function ringPanel() {
  const p = state.profile;
  const usingPad = usesPadLighting(p);
  const led = effectiveLed();
  let body;
  if (usingPad) {
    body = '<p class="hint" style="margin:8px 0 0">This profile follows the lighting in ' +
      '<button class="btn quiet small" style="padding:0 4px;color:var(--accent)" data-act="open-drawer" data-tab="light">Pad settings</button>. Turn the switch off to give it its own.</p>';
  } else {
    const modes = ((state.vocab && state.vocab.led_modes) || []).map((m) => m.name).filter((m) => m !== "profile");
    body = '<div class="section"><div class="label">Effect</div><div class="tiles">' +
      modes.map((mode) => '<button class="tile inline" data-act="effect" data-mode="' + mode + '" aria-pressed="' + (led.mode === mode) + '">' +
        '<span class="sw" style="' + effectSwatch(mode, led) + '"></span>' + esc(EFFECT_TEXT[mode] || mode) + "</button>").join("") + "</div></div>" +
      (["off", "rainbow"].includes(led.mode) ? "" :
        '<div class="section"><div class="label">' + (led.mode === "bands" ? "First colour" : "Colour") + "</div>" +
        colourPicker("colour", "led_primary", led.primary) + "</div>") +
      (led.mode === "bands"
        ? '<div class="section"><div class="label">Second colour</div>' + colourPicker("colour", "led_secondary", led.secondary) + "</div>" : "") +
      (led.mode === "off" ? "" :
        '<div class="section"><label style="display:block"><span class="row" style="min-height:0;margin-bottom:6px">' +
        '<span style="font-weight:600;font-size:13px">Brightness</span><span class="hint" id="brightness-out">' + Math.round(led.brightness / 2.55) + "%</span></span>" +
        '<input type="range" min="5" max="255" value="' + led.brightness + '" data-field="led_brightness"></label></div>');
  }
  return '<h2>Light ring</h2><div class="row" style="margin-top:12px"><span>Use the pad\'s default lighting</span>' +
    '<button class="switch" role="switch" aria-checked="' + usingPad + '" aria-label="Use the pad\'s default lighting" data-act="ring-default"></button></div>' + body;
}

/* --- rendering: settings drawer -------------------------------------- */

/* Startup chimes in boot_chime order, 1..10, as the firmware numbers them. */
const BOOT_CHIMES = [["rise", "Rise"], ["bloom", "Bloom"], ["dingdong", "Ding-dong"], ["herald", "Herald"],
  ["sparkle", "Sparkle"], ["wake", "Wake"], ["dusk", "Dusk"], ["bounce", "Bounce"],
  ["answer", "Answer"], ["shimmer", "Shimmer"]];

const volumeText = (v) => (v > 0 ? v + "%" : "Off");

/* Sounds come from the motor, so only firmware that reports the settings
 * gets the section. */
function soundSection(s) {
  if (s.sound_volume === undefined) return "";
  const volume = parseInt(s.sound_volume, 10) || 0;
  const chime = parseInt(s.boot_chime, 10) || 6;
  return '<div class="section first">' +
    '<label style="display:block;margin-bottom:12px"><span class="row" style="min-height:0;margin-bottom:6px"><span>Volume</span>' +
    '<span class="hint" id="out-sound">' + volumeText(volume) + "</span></span>" +
    '<input type="range" min="0" max="100" step="1" value="' + volume + '" data-setting="sound_volume" data-out="out-sound">' +
    '<span class="ends"><span>Off</span><span>Loud</span></span></label>' +
    '<div class="row"><label for="boot-chime">Startup chime</label><span style="display:flex;gap:8px">' +
    '<select class="field" id="boot-chime" style="width:130px" data-setting="boot_chime">' +
    BOOT_CHIMES.map(([, label], i) => '<option value="' + (i + 1) + '"' + (i + 1 === chime ? " selected" : "") + ">" + label + "</option>").join("") +
    '</select><button class="btn" data-act="play-chime"' + (inDemo() ? ' disabled title="The demo pad has no motor to play it"' : "") +
    ">Play</button></span></div>" +
    '<p class="hint" style="margin:6px 0 0">Played by the wheel\'s motor when the pad starts. ' +
    "Above about 90% the case may start to rattle.</p></div>";
}

/* A preview plays even with the volume off, at half volume, so you can
 * hear what you are choosing. */
async function playChime(name) {
  const volume = parseInt(state.settings.sound_volume, 10) || 50;
  await guarded(() => api("/api/chime", {name, volume}));
}

function renderDrawer() {
  const s = state.settings;
  const slider = (key, min, max, step, value, out) =>
    '<input type="range" min="' + min + '" max="' + max + '" step="' + step + '" value="' + value + '" data-setting="' + key + '"' +
    (out ? ' data-out="' + out + '"' : "") + ">";
  const toggle = (key, label) =>
    '<div class="row"><span>' + label + '</span><button class="switch" role="switch" aria-checked="' + (s[key] === "1") +
    '" aria-label="' + esc(label) + '" data-act="setting-toggle" data-skey="' + key + '"></button></div>';

  const saver = parseInt(s.screensaver_sec, 10) || 0;
  const saverOptions = SAVER_OPTIONS.slice();
  if (!saverOptions.some(([v]) => v === saver)) saverOptions.push([saver, "After " + saver + " s"]);
  const ledMode = s.led_mode || "rainbow";
  const primary = normaliseColour(s.led_primary) || "#00FF00";
  const secondary = normaliseColour(s.led_secondary) || "#0000FF";
  const modes = ((state.vocab && state.vocab.led_modes) || []).map((m) => m.name);
  const level = String(s.log_level || "info");

  const tabs = {
    screen: ["Screen",
      '<label style="display:block;margin-bottom:12px"><span class="row" style="min-height:0;margin-bottom:6px"><span>Brightness</span>' +
      '<span class="hint" id="out-contrast">' + Math.round((parseInt(s.contrast, 10) || 0) / 2.55) + "%</span></span>" +
      slider("contrast", 0, 255, 1, parseInt(s.contrast, 10) || 0, "out-contrast") + "</label>" +
      '<label class="row"><span>Turn off when idle</span><select class="field" style="width:150px" data-setting="screensaver_sec">' +
      saverOptions.map(([v, t]) => '<option value="' + v + '"' + (v === saver ? " selected" : "") + ">" + t + "</option>").join("") + "</select></label>" +
      toggle("display_flip", "Turn screen upside down") +
      '<label class="row"><span>Screen colour in this drawing</span><select class="field" style="width:120px" data-local="screenColour">' +
      Object.entries(SCREEN_COLOURS).map(([id, [, name]]) => '<option value="' + id + '"' + (id === state.screenColour ? " selected" : "") + ">" + name + "</option>").join("") +
      "</select></label>"],
    wheel: ["Wheel",
      '<label style="display:block;margin-bottom:12px"><span class="row" style="min-height:0;margin-bottom:6px"><span>Clicks per turn</span>' +
      '<span class="hint" id="out-detents">' + (parseInt(s.haptic_detents, 10) || 24) + "</span></span>" +
      slider("haptic_detents", 1, 200, 1, parseInt(s.haptic_detents, 10) || 24, "out-detents") + "</label>" +
      '<label style="display:block;margin-bottom:12px"><span class="row" style="min-height:0;margin-bottom:6px"><span>Click strength</span></span>' +
      slider("haptic_strength", 0.2, 5, 0.1, parseFloat(s.haptic_strength) || 1) +
      '<span class="ends"><span>Gentle</span><span>Firm</span></span></label>' +
      toggle("encoder_invert", "Reverse direction")],
    light: ["Light",
      '<label class="row"><span>Effect</span><select class="field" style="width:190px" data-setting="led_mode">' +
      modes.map((m) => '<option value="' + m + '"' + (m === ledMode ? " selected" : "") + ">" + esc(EFFECT_TEXT[m] || m) + "</option>").join("") + "</select></label>" +
      (["off", "rainbow"].includes(ledMode) ? "" : '<div style="margin:10px 0">' + colourPicker("dev-colour", "led_primary", primary) + "</div>") +
      (ledMode === "bands" ? '<div class="hint" style="margin-top:6px">Second colour</div><div style="margin:8px 0 10px">' + colourPicker("dev-colour", "led_secondary", secondary) + "</div>" : "") +
      '<label style="display:block"><span class="row" style="min-height:0;margin-bottom:6px"><span>Brightness</span>' +
      '<span class="hint" id="out-led">' + Math.round((parseInt(s.led_brightness, 10) || 0) / 2.55) + "%</span></span>" +
      slider("led_brightness", 0, 255, 1, parseInt(s.led_brightness, 10) || 0, "out-led") + "</label>"],
    sound: ["Sound", soundSection(s)],
    tools: ["Tools",
      '<div class="stack">' +
      '<button class="btn" data-act="backup">Back up the pad</button>' +
      '<button class="btn" data-act="restore">Restore from a backup…</button>' +
      '<input type="file" id="restore-file" accept=".zip,application/zip" hidden>' +
      (inDemo() ? "" : '<button class="btn" data-act="reboot">Restart the pad</button>') +
      '<button class="btn" data-act="open-diag">Live diagnostics and log</button>' +
      '<label class="row"><span>Device log detail</span><select class="field" style="width:150px" data-setting="log_level">' +
      ["error", "warn", "info", "debug"].map((l) => '<option value="' + l + '"' + (l === level ? " selected" : "") + ">" + l + "</option>").join("") + "</select></label>" +
      '<button class="btn" data-act="show-tips"' + (state.tipsDismissed ? "" : " disabled") + ">Show the tips again</button>" +
      (inDemo()
        ? '<p class="hint" style="margin:4px 0 0">Restarting, Kitty mode and firmware updates need a real pad.</p>'
        : '<button class="btn kitty" data-act="kitty">Kitty mode</button>' +
          '<button class="btn danger" data-act="bootsel">Firmware update mode</button>') +
      '<p class="hint" style="margin:4px 0 0">' + esc(state.greeting) + " · <code>" + esc(state.device) + "</code></p></div>"],
  };
  if (!tabs.sound[1]) delete tabs.sound;         // firmware without sounds
  if (!tabs[state.drawerTab]) state.drawerTab = "screen";
  const icons = {
    screen: '<rect x="3" y="5" width="18" height="12" rx="1"/><path d="M8 21h8"/>',
    wheel: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
    light: '<path d="M12 3v2 M12 19v2 M3 12h2 M19 12h2 M6 6l1.5 1.5 M16.5 16.5L18 18 M6 18l1.5-1.5 M16.5 7.5L18 6"/><circle cx="12" cy="12" r="4"/>',
    sound: '<path d="M4 10v4h4l5 4V6L8 10z M16 9a4 4 0 0 1 0 6"/>',
    tools: '<path d="M14 6l4 4 M4 20l6-1 10-10-5-5L5 14z"/>',
  };

  $("drawer-body").innerHTML =
    '<div class="panel-head"><h2>Pad settings</h2><button class="btn quiet icon" data-act="close-drawer" aria-label="Close settings">' + ICON_CLOSE + "</button></div>" +
    '<p class="hint" style="margin:6px 0 0">For every profile, unless a profile sets its own.</p>' +
    updateNotice() +
    '<div class="drawer-tabs" role="tablist" aria-label="Pad settings">' +
    Object.entries(tabs).map(([id, [title]]) =>
      '<button role="tab" data-act="drawer-tab" data-tab="' + id + '" aria-selected="' + (id === state.drawerTab) + '">' +
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
      icons[id] + "</svg>" + title + "</button>").join("") + "</div>" +
    '<div class="drawer-tab" role="tabpanel">' + tabs[state.drawerTab][1] + "</div>";
}

/* --- diagnostics ----------------------------------------------------- */

function buildStatusTable() {
  $("status-table").innerHTML = STATUS_FIELDS.map(([key, label]) =>
    "<tr><td>" + esc(label) + '</td><td id="st-' + key + '">–</td></tr>').join("");
}

function appendLog(line) {
  const log = $("log");
  log.textContent += String(line).replace(/\s+$/, "") + "\n";
  if (log.textContent.length > 200000) log.textContent = log.textContent.slice(-120000);
  log.scrollTop = log.scrollHeight;
}

async function sendRaw() {
  const input = $("raw-command");
  const command = input.value.trim();
  if (!command) return;
  appendLog("> " + command);
  const data = await guarded(() => api("/api/raw", {command}));
  if (!data) return;
  (data.data || []).forEach((line) => appendLog("  " + line));
  appendLog((data.ok ? "OK " : "ERR ") + data.message);
  input.value = "";
}

/* --- menus ----------------------------------------------------------- */

function toggleMenu(menuId, buttonId, open) {
  const menu = $(menuId);
  const show = open === undefined ? menu.classList.contains("hidden") : open;
  closeMenus();
  menu.classList.toggle("hidden", !show);
  if (buttonId) $(buttonId).setAttribute("aria-expanded", String(show));
}

function closeMenus() {
  for (const [menu, button] of [["profile-menu", "profile-button"], ["conn-menu", "conn-button"], ["profile-more-menu", "profile-more"]]) {
    $(menu).classList.add("hidden");
    $(button).setAttribute("aria-expanded", "false");
  }
}

/* --- events ---------------------------------------------------------- */

const ACTIONS = {
  "open-profile": (el) => { closeMenus(); openProfile(el.dataset.file, true); },
  "new-profile": () => openNewDialog(),
  "new-source": (el) => { state.newDlg.source = el.dataset.source; renderNewDialog(); },
  "new-filter": (el) => {
    const f = state.newDlg.filters;
    f[el.dataset.filter] = !f[el.dataset.filter];
    renderNewDialog();
  },
  "new-cat": (el) => { state.newDlg.category = el.dataset.cat; renderNewDialog(); },
  "new-pick": (el) => { state.newDlg.source = "preset"; state.newDlg.pick = el.dataset.id; renderNewDialog(); },
  "new-cancel": () => closeNewDialog(),
  "new-create": () => createFromDialog(),
  "connect": (el) => { closeMenus(); connect(el.dataset.port, false); },
  "disconnect": () => { closeMenus(); disconnect(); },
  "demo": () => startDemo(),
  "open-conn": () => { toggleMenu("conn-menu", "conn-button", true); renderConn(); },
  "choose-pad": async () => {
    // The browser's chooser: only a click may open it.
    closeMenus();
    let device;
    try {
      device = await (await backend()).choose();
    } catch (err) {
      if (err.name !== "NotFoundError") say("Couldn't open the pad: " + err.message, true);   // NotFoundError = cancelled
      return;
    }
    if (inDemo()) {
      // A real pad ends the demo; its edits go to the demo pad first.
      await flushSave();
      onDisconnected();
    }
    state.manualOff = false;
    await connect(device, false);
  },
  "pick-key": (el) => select({kind: "key", i: +el.dataset.i}),
  "pick-wheel": () => select({kind: "wheel"}),
  "pick-ring": () => select({kind: "ring"}),

  "try-key": () => tryKey(state.sel.i),
  "key-tab": (el) => { state.keyTab = el.dataset.tab; state.rec = null; state.typing = null; state.specialOpen = false; renderPanel(); },
  "record": (el) => { state.rec = el.dataset.id; state.typing = null; state.specialOpen = false; hideSuggest(); renderPanel(); },
  "type": (el) => { state.typing = el.dataset.id; state.rec = null; state.specialOpen = false; renderPanel(); },
  "remove-step": (el) => edit((p) => { p.buttons[state.sel.i].steps.splice(+el.dataset.j, 1); }),
  "add-step": () => {
    const steps = state.profile.buttons[state.sel.i].steps;
    edit((p) => {
      const list = p.buttons[state.sel.i].steps;
      waitBeforeNext(list);
      list.push({action: "", delay: 0});
    }, {panel: false});
    state.typing = "k" + (steps.length - 1);
    state.specialOpen = false;
    state.stepsToEnd = true;
    renderPanel();
  },
  "toggle-special": () => { state.specialOpen = !state.specialOpen; renderPanel(); },
  "special": (el) => {
    const code = el.dataset.code;
    const max = (state.vocab && state.vocab.max_steps) || 8;
    const steps = state.profile.buttons[state.sel.i].steps;
    const reuse = steps.length === 1 && !steps[0].action;
    if (!reuse && padSlots(steps) >= max) {
      say("A key holds at most " + max + " steps.", true);
      return;
    }
    const index = reuse ? 0 : steps.length;
    edit((p) => {
      const list = p.buttons[state.sel.i].steps;
      const value = code;
      if (reuse) list[0].action = value;
      else {
        waitBeforeNext(list);
        list.push({action: value, delay: 0});
      }
    }, {panel: false});
    state.specialOpen = false;
    state.typing = null;
    state.stepsToEnd = true;
    renderPanel();
    if (code === "TEXT:") {
      const field = $("panel").querySelector('[data-field=text][data-j="' + index + '"]');
      if (field) field.focus();
    }
  },
  "icon": (el) => pickIcon(state.sel.i, el.dataset.id),
  "icon-upload": () => { state.uploadFor = state.sel.i; $("icon-file").click(); },
  "icon-page": (el) => { state.iconPage = Math.max(0, state.iconPage + +el.dataset.step); renderIconArea(); },

  "func": (el) => edit((p) => {
    p.wheel_func = el.dataset.name;
    if (p.wheel_func !== "custom") { p.wheel_cw = ""; p.wheel_ccw = ""; }
  }),
  "feel": (el) => edit((p) => { p.wheel = el.dataset.mode; }),
  "strength-default": () => edit((p) => { p.strength = p.strength ? "" : String(effectiveStrength()); }),

  "ring-default": () => edit((p) => {
    if (usesPadLighting(p)) {
      const led = effectiveLed();
      p.led_mode = led.mode;
      p.led_primary = led.primary;
      p.led_secondary = led.mode === "bands" ? led.secondary : "";
      p.led_brightness = String(led.brightness);
    } else {
      p.led_mode = p.led_primary = p.led_secondary = p.led_brightness = "";
    }
  }),
  "effect": (el) => edit((p) => {
    const led = effectiveLed();
    p.led_mode = el.dataset.mode;
    if (p.led_mode === "bands" && !p.led_secondary) p.led_secondary = led.secondary;
  }),
  "colour": (el) => edit((p) => { p[el.dataset.which] = el.dataset.hex; }),

  "open-drawer": (el) => { if (el && el.dataset && el.dataset.tab) state.drawerTab = el.dataset.tab; state.drawer = true; $("drawer").classList.remove("hidden"); renderDrawer(); },
  "close-drawer": () => { state.drawer = false; $("drawer").classList.add("hidden"); },
  "setting-toggle": (el) => {
    const key = el.dataset.skey;
    setSetting(key, state.settings[key] === "1" ? "0" : "1");
    renderDrawer();
  },
  "dev-colour": (el) => { setSetting(el.dataset.which, el.dataset.hex); renderDrawer(); },
  "play-chime": () => {
    const n = parseInt(state.settings.boot_chime, 10) || 6;
    playChime(BOOT_CHIMES[Math.min(Math.max(n, 1), BOOT_CHIMES.length) - 1][0]);
  },
  "dismiss-tips": () => {
    const first = !state.tipsDismissed;
    state.tipsDismissed = true;
    store("tipsDismissed", "1");
    if (first) state.briefTips = "done";     // not again until the next launch
    endBriefTips();
  },
  "show-tips": () => {
    endBriefTips();
    state.tipsDismissed = false;
    state.briefTips = "idle";
    store("tipsDismissed", null);
    renderTips();
    renderDrawer();
  },
  "drawer-tab": (el) => { state.drawerTab = el.dataset.tab; renderDrawer(); },
  "open-diag": () => { state.diag = true; $("diag").classList.remove("hidden"); },
  "close-diag": () => { state.diag = false; $("diag").classList.add("hidden"); },
  "backup": async () => {
    await flushSave();
    say("Reading every file from the pad…");
    const data = await guarded(() => api("/api/backup", {}));
    if (!data) return;
    const bytes = Uint8Array.from(atob(data.data), (c) => c.charCodeAt(0));
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([bytes], {type: "application/zip"}));
    link.download = data.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    say("Saved " + data.files + " files as " + data.filename);
  },
  "restore": () => $("restore-file").click(),
  "reboot": async () => {
    if (!confirm("Restart the pad?")) return;
    await flushSave();
    if (await guarded(() => api("/api/reboot", {}))) onDisconnected();
    say("Restarting the pad…");
  },
  "kitty": async () => {
    // Plays even with sounds off: it is the point of pressing it.
    const volume = parseInt(state.settings.sound_volume, 10) || 70;
    say("Sending the kitty to the pad…");
    const data = await guarded(() => api("/api/kitty", {volume}));
    if (data) say("Kitty mode for 30 s. Press any key on the pad or turn the wheel to stop.");
  },
  "bootsel": async () => {
    if (!confirm("Put the pad into firmware update mode?\n\nIt disconnects and appears as a drive called RPI-RP2. Copy the new firmware file onto it.")) return;
    await flushSave();
    state.manualOff = true;
    if (await guarded(() => api("/api/bootsel", {}))) onDisconnected();
    state.drawer = false;
    $("drawer").classList.add("hidden");
    say("The pad is now in firmware update mode.");
  },
};

function onPanelInput(event) {
  const target = event.target;
  const field = target.dataset.field;
  if (!field || !state.profile) return;
  const j = +target.dataset.j;
  const i = state.sel && state.sel.i;

  if (field === "icon-search") {
    state.iconQuery = target.value;
    state.iconPage = 0;
    renderIconArea();
  } else if (field === "label") {
    edit((p) => { p.buttons[i].label = target.value.slice(0, LABEL_MAX); }, {panel: false});
  } else if (field === "text") {
    // The pad reads a ";" as the start of the next step, and keeps at most
    // 63 characters: text it would not type as written is refused, and the
    // box goes back to what it had.
    const problem = target.value.includes(";")
      ? "A semicolon can't be typed by a key: in the profile file it starts the next step."
      : [...target.value].length > 63 ? "Text can be at most 63 characters." : "";
    if (problem) {
      say(problem, true);
      target.value = state.profile.buttons[i].steps[j].action.slice(5);
      return;
    }
    edit((p) => { p.buttons[i].steps[j].action = "TEXT:" + target.value; }, {panel: false});
  } else if (field === "delay") {
    const steps = state.profile.buttons[i].steps;
    const delay = Math.max(0, parseInt(target.value, 10) || 0);
    // A wait after typed text is a WAIT step of its own on the pad.
    const max = (state.vocab && state.vocab.max_steps) || 8;
    if (delay && !steps[j].delay && isTextStep(steps[j]) && padSlots(steps) >= max) {
      say("A wait after typed text takes a step of its own on the pad, and this key has all " + max + " in use.", true);
      target.value = 0;
      return;
    }
    edit((p) => { p.buttons[i].steps[j].delay = delay; }, {panel: false});
  } else if (field === "detents") {
    $("detents-out").textContent = target.value;
    edit((p) => { p.detents = target.value; }, {panel: false});
  } else if (field === "strength") {
    edit((p) => { p.strength = Number(target.value).toFixed(1); }, {panel: false});
  } else if (field === "led_brightness") {
    $("brightness-out").textContent = Math.round(target.value / 2.55) + "%";
    edit((p) => { p.led_brightness = target.value; }, {panel: false});
  }
}

/* Saves what was typed, if the pad would accept it.  Returns false, with
 * the reason shown, when it would not. */
function commitTyped(input, quiet) {
  const id = input.dataset.typer;
  const value = normaliseAction(input.value);
  const problem = checkAction(value);
  if (problem) {
    if (quiet) say(problem + " Nothing was changed.", true);
    else { input.setCustomValidity(problem); input.reportValidity(); }
    return false;
  }
  state.typing = null;
  hideSuggest();
  if (id === "cw" || id === "ccw") edit((p) => { p["wheel_" + id] = value; });
  else {
    const j = +id.slice(1);
    // An emptied step stays, so the wait before it can be set before its
    // action is chosen; empty steps are left out when the profile is saved,
    // and the x beside a step removes it.
    edit((p) => { p.buttons[state.sel.i].steps[j].action = value; });
  }
  return true;
}

function showSuggest(input) {
  const box = $("suggest");
  const items = suggestionsFor(input.value);
  state.suggest = {items, active: items.length ? 0 : -1, input};
  input.setAttribute("aria-expanded", String(items.length > 0));
  if (!items.length) { box.classList.add("hidden"); return; }
  box.innerHTML = items.map((it, k) =>
    '<div class="sug" role="option" id="sug-' + k + '" data-k="' + k + '" aria-selected="' + (k === 0) + '"><span class="sug-name">' +
    esc(it.name) + '</span><span class="hint">' + esc(it.what) + "</span></div>").join("");
  const r = input.getBoundingClientRect();
  box.style.left = r.left + "px";
  box.style.top = (r.bottom + 4) + "px";
  box.style.width = Math.max(r.width, 260) + "px";
  box.classList.remove("hidden");
  input.setAttribute("aria-activedescendant", "sug-0");
}

function hideSuggest() {
  $("suggest").classList.add("hidden");
  state.suggest = {items: [], active: -1};
}

function moveSuggest(step) {
  const sg = state.suggest;
  if (!sg.items.length) return;
  sg.active = (sg.active + step + sg.items.length) % sg.items.length;
  for (const el of $("suggest").querySelectorAll(".sug")) el.setAttribute("aria-selected", String(+el.dataset.k === sg.active));
  if (sg.input) sg.input.setAttribute("aria-activedescendant", "sug-" + sg.active);
}

function takeSuggest(k) {
  const sg = state.suggest;
  const it = sg.items[k];
  if (!it || !sg.input) return;
  sg.input.value = it.value;
  sg.input.setCustomValidity("");
  sg.input.focus();
  showSuggest(sg.input);
}

function onRecordKey(event) {
  const target = event.target;
  const combo = comboFromEvent(event);
  if (combo === null) return;               // still holding modifiers
  event.preventDefault();
  event.stopPropagation();
  if (combo === "") {
    say("The pad can't send that key from here. Click the shortcut and type it instead.", true);
    return;
  }
  if (combo.endsWith(";")) {
    say("A semicolon can't be used in a shortcut: it separates steps in the profile file.", true);
    return;
  }
  const id = target.dataset.rec;
  state.rec = null;
  if (id === "cw" || id === "ccw") edit((p) => { p["wheel_" + id] = combo; });
  else edit((p) => { p.buttons[state.sel.i].steps[+id.slice(1)].action = combo; });
}

function wireEvents() {
  // A click on the dimmed backdrop closes the New profile dialog.
  $("new-dialog").addEventListener("click", (event) => { if (event.target === event.currentTarget) closeNewDialog(); });
  document.addEventListener("click", (event) => {
    const el = event.target.closest("[data-act]");
    if (el && !el.disabled && ACTIONS[el.dataset.act]) {
      event.preventDefault();
      ACTIONS[el.dataset.act](el);
      return;
    }
    if (!event.target.closest(".pop, #profile-button, #conn-button, #profile-more")) closeMenus();
    if (state.specialOpen && !event.target.closest(".specials, [data-act=toggle-special]")) {
      state.specialOpen = false;
      renderPanel();
    }
  });

  const panel = $("panel");
  panel.addEventListener("input", onPanelInput);
  panel.addEventListener("change", (event) => {
    const target = event.target;
    if (target.dataset.colour) {
      edit((p) => { p[target.dataset.colour] = target.value.toUpperCase(); });
    }
  });
  panel.addEventListener("keydown", (event) => {
    const target = event.target;
    if (target.classList.contains("rec")) { onRecordKey(event); return; }
    if (!target.dataset.typer) return;
    const open = state.suggest.items.length > 0 && !$("suggest").classList.contains("hidden");
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (open) { event.preventDefault(); moveSuggest(event.key === "ArrowDown" ? 1 : -1); }
    } else if (event.key === "Tab" && open && !event.shiftKey) {
      event.preventDefault();
      takeSuggest(state.suggest.active);
    } else if (event.key === "Enter") {
      event.preventDefault();
      // A highlighted suggestion that adds to what is typed is taken first;
      // one that only repeats it is not, so Enter then saves.
      const it = open ? state.suggest.items[state.suggest.active] : null;
      if (it && it.value.toUpperCase() !== target.value.trim().toUpperCase()) takeSuggest(state.suggest.active);
      else commitTyped(target, false);
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (open) hideSuggest();
      else { state.typing = null; hideSuggest(); renderPanel(); }
    }
  });
  panel.addEventListener("input", (event) => {
    if (!event.target.dataset.typer) return;
    event.target.setCustomValidity("");
    showSuggest(event.target);
  });
  // The list is placed under its box when shown; anything that moves the
  // box closes it rather than leave it floating in the wrong place.
  window.addEventListener("resize", hideSuggest);
  document.addEventListener("scroll", (event) => { if (event.target !== $("suggest")) hideSuggest(); }, true);
  // Clicking a suggestion keeps the focus in the box it belongs to.
  $("suggest").addEventListener("mousedown", (event) => {
    event.preventDefault();
    const el = event.target.closest(".sug");
    if (el) takeSuggest(+el.dataset.k);
  });
  panel.addEventListener("focusout", (event) => {
    const target = event.target;
    // Leaving the box saves it, or, if the pad would not take it, says why
    // and keeps what was there before.
    if (target.dataset.typer && state.typing === target.dataset.typer) {
      setTimeout(() => {
        if (state.typing !== target.dataset.typer || document.activeElement === target) return;
        if (!commitTyped(target, true)) { state.typing = null; hideSuggest(); renderPanel(); }
      }, 150);
      return;
    }
    if (target.classList.contains("rec") && state.rec === target.dataset.rec) {
      state.rec = null;
      // Late enough that a click on another control still lands on it.
      setTimeout(() => { if (!state.rec) renderPanel(); }, 250);
    }
  });

  const drawer = $("drawer-body");
  drawer.addEventListener("change", async (event) => {
    if (event.target.id !== "restore-file") return;
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    if (!confirm("Replace everything on the pad with " + file.name + "?\n\n" +
                 "Every profile, icon and setting is replaced, and files not in the backup are removed.")) return;
    await flushSave();
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    say("Restoring " + file.name + "…");
    const result = await guarded(() => api("/api/restore", {data: btoa(binary)}));
    if (!result) return;
    // Everything on the pad changed: load it all again, as after connecting.
    state.cache = {};
    state.names = {};
    await onConnected(state.device, state.greeting);
    renderDrawer();
    say("Restored " + result.written + " files" + (result.removed ? ", removed " + result.removed : ""));
  });
  drawer.addEventListener("input", (event) => {
    const out = event.target.dataset.out;
    if (out) {
      const key = event.target.dataset.setting;
      const v = Number(event.target.value);
      $(out).textContent = key === "haptic_detents" ? v
        : key === "sound_volume" ? volumeText(v)
        : Math.round(v / 2.55) + "%";
    }
  });
  drawer.addEventListener("change", (event) => {
    const target = event.target;
    if (target.dataset.local === "screenColour") {
      state.screenColour = target.value;
      store("screenColour", target.value);
      applyScreenColour();
      schedulePreview(0);
    } else if (target.dataset.setting) {
      let value = target.value;
      if (target.dataset.setting === "haptic_strength") value = Number(value).toFixed(1);
      setSetting(target.dataset.setting, value);
      if (target.dataset.setting === "led_mode") renderDrawer();
      // Let the new level be heard, after the SET has gone.
      if (target.dataset.setting === "sound_volume" && Number(value) > 0) setTimeout(() => ACTIONS["play-chime"](), 150);
    } else if (target.dataset.colour) {
      setSetting(target.dataset.colour, target.value.toUpperCase());
      renderDrawer();
    }
  });

  $("profile-button").addEventListener("click", () => {
    toggleMenu("profile-menu", "profile-button");
    if (!$("profile-menu").classList.contains("hidden")) {
      $("profile-search").value = "";
      renderProfileMenu();
      $("profile-search").focus();
    }
  });
  $("profile-search").addEventListener("input", renderProfileMenu);
  $("profile-search").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      const first = $("profile-list").querySelector("[data-file]");
      if (first) { closeMenus(); openProfile(first.dataset.file, true); }
    }
  });
  $("profile-new").addEventListener("click", () => { closeMenus(); openNewDialog(); });
  $("profile-prev").addEventListener("click", () => goToProfile(-1));
  $("profile-next").addEventListener("click", () => goToProfile(1));
  $("profile-more").addEventListener("click", () => toggleMenu("profile-more-menu", "profile-more"));
  $("profile-duplicate").addEventListener("click", () => { closeMenus(); newProfile(state.profile); });

  // Drag a row of the profile list onto another to move it there.
  const list = $("profile-list");
  list.addEventListener("dragstart", (event) => {
    const row = event.target.closest("[data-index]");
    if (!row) return;
    state.dragFile = row.dataset.file;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", row.dataset.file);
    row.classList.add("dragging");
  });
  list.addEventListener("dragover", (event) => {
    const row = event.target.closest("[data-index]");
    if (!row || !state.dragFile) return;
    event.preventDefault();
    for (const r of list.querySelectorAll(".drop-before, .drop-after")) r.classList.remove("drop-before", "drop-after");
    const box = row.getBoundingClientRect();
    row.classList.add(event.clientY < box.top + box.height / 2 ? "drop-before" : "drop-after");
  });
  list.addEventListener("dragend", () => {
    state.dragFile = null;
    for (const r of list.querySelectorAll(".dragging, .drop-before, .drop-after")) r.classList.remove("dragging", "drop-before", "drop-after");
  });
  list.addEventListener("drop", (event) => {
    const row = event.target.closest("[data-index]");
    const file = state.dragFile;
    if (!row || !file) return;
    event.preventDefault();
    const files = state.profiles.map((p) => p.file);
    const from = files.indexOf(file);
    let to = +row.dataset.index + (row.classList.contains("drop-after") ? 1 : 0);
    if (from < to) to--;              // the row's own slot closes up first
    state.dragFile = null;
    moveProfile(file, to);
  });
  $("profile-delete").addEventListener("click", deleteProfile);
  $("conn-button").addEventListener("click", () => { toggleMenu("conn-menu", "conn-button"); renderConn(); });
  $("settings-button").addEventListener("click", () => ACTIONS["open-drawer"]());
  $("save-status").addEventListener("click", () => { if (state.save === "error") saveNow(); });

  $("profile-name").addEventListener("input", (event) => {
    const value = event.target.value.slice(0, NAME_MAX);
    edit((p) => { p.name = value; }, {panel: false});
    if (state.activeFile) state.names[state.activeFile] = value || prettyFile(state.activeFile);
    renderHeader();
  });
  $("profile-name").addEventListener("keydown", (event) => { if (event.key === "Enter") event.target.blur(); });

  $("icon-file").addEventListener("change", (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (file && state.uploadFor !== null) importImage(file, state.uploadFor);
  });

  $("raw-send").addEventListener("click", sendRaw);
  $("raw-command").addEventListener("keydown", (event) => { if (event.key === "Enter") sendRaw(); });
  $("log-clear").addEventListener("click", () => { $("log").textContent = ""; });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.target.classList.contains("rec")) return;
    if (state.newDlg.open) closeNewDialog();
    else if (state.diag) ACTIONS["close-diag"]();
    else if (state.drawer) ACTIONS["close-drawer"]();
    else closeMenus();
  });

  // Don't let a stray image dropped outside a key replace the page.
  window.addEventListener("dragover", (event) => event.preventDefault());
  window.addEventListener("drop", (event) => event.preventDefault());
  window.addEventListener("beforeunload", () => { if (state.saveTimer) saveNow(); });
}

/* --- start ----------------------------------------------------------- */

async function init() {
  try { prefs = (await api("/api/prefs")).prefs || {}; } catch (err) { prefs = {}; }
  state.screenColour = stored("screenColour", "white");
  state.tipsDismissed = stored("tipsDismissed", "") === "1";
  applyScreenColour();
  buildPad();
  buildStatusTable();
  wireEvents();
  renderAll();
  schedulePreview(0);
  state.vocab = await api("/api/vocabulary");
  loadLibrary();
  // A link to the page with ?demo opens the demo pad, for people without one.
  if (LOCAL && new URLSearchParams(location.search).has("demo")) await startDemo();
  poll();
}

init().catch((err) => say("Startup failed: " + err.message, true));
