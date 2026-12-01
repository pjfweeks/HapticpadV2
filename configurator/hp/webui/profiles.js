/* profiles.js - reading and writing profile files, mirroring the firmware.
 *
 * A line-for-line port of hp/profiles.py: the configurator must round trip a
 * file without quietly dropping keys it does not know about, and read
 * wheel_func the way the pad does.  The tests run both on the same files and
 * require identical output.
 */

export const BUTTON_COUNT = 6;
export const MAX_STEPS = 8;

export const WHEEL_MODES = ["clicky", "free", "off"];

/* Retired or legacy wheel names -> the mode the firmware now reads them as.
 * 4points also implies four detents unless the file sets its own count. */
const WHEEL_ALIASES = {
  ratchet: "clicky", "4points": "clicky", "4_points": "clicky",
  damped: "free", twist: "free", momentum: "free",
};

export const LED_MODES = ["off", "solid", "rainbow", "breath", "bands", "halo", "reactive", "profile"];

export const LED_MODE_HELP = {
  off: "ring dark",
  solid: "steady primary colour",
  rainbow: "hue sweep around the ring",
  breath: "primary colour, slow fade",
  bands: "primary and secondary, rotating",
  halo: "a bright arc that follows the wheel",
  reactive: "brightness tracks how fast you spin",
  profile: "the profile's own colour, steady",
};

/* name -> [clockwise, counter-clockwise]; mirrors wheel_preset().  An array
 * of pairs, because the order is shown to people. */
export const WHEEL_FUNCS = [
  ["scroll", ["SCROLL_UP", "SCROLL_DOWN"]],
  ["scroll_h", ["SCROLL_RIGHT", "SCROLL_LEFT"]],
  ["zoom", ["CTRL+SCROLL_UP", "CTRL+SCROLL_DOWN"]],
  ["volume", ["VOL_UP", "VOL_DOWN"]],
  ["page", ["PGDN", "PGUP"]],
  ["tabs", ["CTRL+TAB", "CTRL+SHIFT+TAB"]],
  ["history", ["ALT+RIGHT", "ALT+LEFT"]],
  ["undo_redo", ["CTRL+Y", "CTRL+Z"]],
  ["arrow", ["DOWN", "UP"]],
  ["timeline", ["RIGHT", "LEFT"]],
  ["custom", ["", ""]],
];

// Other names the pad accepts for the same presets; read as the name above.
export const WHEEL_FUNC_ALIASES = {scroll_x: "scroll_h", arrow_h: "timeline"};

export const WHEEL_FUNC_HELP = {
  scroll: "Vertical mouse wheel",
  scroll_h: "Horizontal scroll - Excel columns, video timelines",
  zoom: "Ctrl + wheel: zoom in CAD, Photoshop, browsers",
  volume: "System volume",
  page: "Page Down / Page Up",
  tabs: "Next / previous tab",
  history: "Forward / back navigation",
  undo_redo: "Redo / undo",
  arrow: "Down / up arrow keys",
  timeline: "Right / left arrow keys, frame by frame",
  custom: "Whatever you put in the two fields below",
};

const wheelFunc = (name) => (WHEEL_FUNCS.find(([n]) => n === name) || [name, ["", ""]])[1];

export const isTextStep = (step) => /^TEXT:/i.test(step.action.trim());

/* The pad never splits a TEXT step at a comma, so "TEXT:hi,100" would type
 * "hi,100".  A typed text's wait is written as a WAIT step of its own
 * instead, and parseSteps() folds it back in. */
export function stepText(step) {
  if (isTextStep(step)) return step.delay ? `${step.action};WAIT,${step.delay}` : step.action;
  return step.delay ? `${step.action},${step.delay}` : step.action;
}

export function newButton() {
  return {label: "", icon: "", steps: []};
}

export function actionText(button) {
  return button.steps.filter((s) => s.action).map(stepText).join(";");
}

export function newProfile(filename = "") {
  return {
    filename, name: "",
    led_mode: "", led_primary: "", led_secondary: "", led_brightness: "",
    wheel: "clicky", wheel_func: "scroll", detents: "", strength: "",
    wheel_cw: "", wheel_ccw: "",
    buttons: Array.from({length: BUTTON_COUNT}, newButton),
    // Keys we did not recognise, kept verbatim so hand-written extras
    // survive a round trip through the editor.
    extra: [],
  };
}

export function ledOverrides(p) {
  return {
    mode: !!p.led_mode,
    primary: !!p.led_primary,
    secondary: !!p.led_secondary,
    brightness: String(p.led_brightness) !== "",
  };
}

/* What the pad will actually do, presets and overrides combined. */
export function effectiveWheelActions(p) {
  const [cw, ccw] = wheelFunc(p.wheel_func);
  return [p.wheel_cw || cw, p.wheel_ccw || ccw];
}

/* Python's int(): the delay may be "  500 " but not "5a". */
const toInt = (v) => (v === "" || v === null || v === undefined ? 0 : parseInt(v, 10) || 0);

/* Splits "CTRL+P,500;ENTER" the way the firmware's parse_steps() does.
 * Every step is kept, however many there are: the pad runs the first
 * MAX_STEPS it accepts, and skips ones it refuses without counting them,
 * so which those are is for the pad to decide, not for a save to cut. */
export function parseSteps(text) {
  const steps = [];
  for (let segment of text.split(";")) {
    segment = segment.trim();
    if (!segment) continue;
    let delay = 0;
    if (!segment.toUpperCase().startsWith("TEXT:")) {
      // Only the last comma separates the delay; TEXT payloads keep theirs.
      const comma = segment.lastIndexOf(",");
      if (comma >= 0) {
        const tail = segment.slice(comma + 1);
        if (/^\s*\d+\s*$/.test(tail)) {
          delay = parseInt(tail, 10);
          segment = segment.slice(0, comma).trim();
        }
      }
    }
    // A WAIT after typed text is how that text's own wait is written.
    const last = steps[steps.length - 1];
    if (delay && /^(WAIT|DELAY)$/i.test(segment) && last && isTextStep(last) && !last.delay) last.delay = delay;
    else steps.push({action: segment, delay});
  }
  return steps;
}

/* Python's str.splitlines() for the line endings a profile can contain. */
const splitLines = (text) => text.split(/\r\n|\r|\n/).filter((l, i, a) => !(i === a.length - 1 && l === ""));

export function parse(text, filename = "") {
  const p = newProfile(filename);
  let fourPoints = false;

  for (const raw of splitLines(text)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";") || line.startsWith("[")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;

    const key = line.slice(0, eq).trim().toLowerCase();
    const value = line.slice(eq + 1).trim();

    if (key === "name") p.name = value;
    else if (["color", "colour", "led_primary", "led_color", "led_colour"].includes(key)) p.led_primary = value;
    else if (key === "led_secondary") p.led_secondary = value;
    else if (key === "led_mode" || key === "led") p.led_mode = value.toLowerCase();
    else if (key === "led_brightness") p.led_brightness = value;
    else if (key === "wheel" || key === "wheel_mode") {
      const mode = value.toLowerCase();
      p.wheel = WHEEL_ALIASES[mode] || mode;
      if (mode === "4points" || mode === "4_points") fourPoints = true;
    } else if (key === "wheel_func") {
      const func = value.toLowerCase();
      p.wheel_func = WHEEL_FUNC_ALIASES[func] || func;
    }
    else if (key === "wheel_detents" || key === "detents") p.detents = value;
    else if (["wheel_strength", "hap_str", "haptic_strength"].includes(key)) p.strength = value;
    else if (key === "wheel_cw") p.wheel_cw = value;
    else if (key === "wheel_ccw") p.wheel_ccw = value;
    else {
      const m = /^btn(\d+)_(label|icon|action)$/.exec(key);
      if (m) {
        const i = parseInt(m[1], 10) - 1;
        if (i >= 0 && i < BUTTON_COUNT) {
          const b = p.buttons[i];
          if (m[2] === "label") b.label = value;
          else if (m[2] === "icon") b.icon = value;
          else b.steps = parseSteps(value);
          continue;
        }
      }
      p.extra.push(raw.replace(/\s+$/, ""));
    }
  }
  if (fourPoints && !p.detents) p.detents = "4";
  return p;
}

export function serialize(p) {
  const out = [];
  out.push(`# ${p.name || p.filename || "HapticPad profile"}`);
  out.push("# Written by the HapticPad configurator.");
  out.push("");
  out.push(`name=${p.name}`);

  if (Object.values(ledOverrides(p)).some(Boolean)) {
    out.push("");
    out.push("# LED ring - anything omitted follows the device setting");
    if (p.led_mode) out.push(`led_mode=${p.led_mode}`);
    if (p.led_primary) out.push(`led_primary=${p.led_primary}`);
    if (p.led_secondary) out.push(`led_secondary=${p.led_secondary}`);
    if (String(p.led_brightness) !== "") out.push(`led_brightness=${p.led_brightness}`);
  }

  out.push("");
  out.push(`wheel=${p.wheel}`);
  out.push(`wheel_func=${p.wheel_func}`);
  if (p.detents) out.push(`wheel_detents=${p.detents}`);
  if (p.strength) out.push(`wheel_strength=${p.strength}`);
  if (p.wheel_cw) out.push(`wheel_cw=${p.wheel_cw}`);
  if (p.wheel_ccw) out.push(`wheel_ccw=${p.wheel_ccw}`);

  p.buttons.forEach((b, idx) => {
    const i = idx + 1;
    const action = actionText(b);
    if (!(b.label || b.icon || action)) return;
    out.push("");
    out.push(`# button ${i}`);
    out.push(`btn${i}_label=${b.label}`);
    if (b.icon) out.push(`btn${i}_icon=${b.icon}`);
    if (action) out.push(`btn${i}_action=${action}`);
  });

  if (p.extra.length) {
    out.push("");
    out.push("# preserved from the original file");
    out.push(...p.extra);
  }
  out.push("");
  return out.join("\n");
}

/* --- the JSON the page works with (webserver.py's profile_to_json) --- */

export function profileToJson(p) {
  return {
    filename: p.filename, name: p.name,
    led_mode: p.led_mode, led_primary: p.led_primary, led_secondary: p.led_secondary,
    led_brightness: p.led_brightness, led_overrides: ledOverrides(p),
    wheel: p.wheel, wheel_func: p.wheel_func, detents: p.detents, strength: p.strength,
    wheel_cw: p.wheel_cw, wheel_ccw: p.wheel_ccw,
    effective_wheel: effectiveWheelActions(p),
    buttons: p.buttons.map((b) => ({
      label: b.label, icon: b.icon, action: actionText(b),
      steps: b.steps.map((s) => ({action: s.action, delay: s.delay})),
    })),
    extra: p.extra,
  };
}

const str = (v, fallback = "") => (v === undefined || v === null || v === false || v === "" ? fallback : String(v));

export function profileFromJson(payload) {
  const p = newProfile(payload.filename || "");
  p.name = payload.name || "";
  p.led_mode = payload.led_mode || "";
  p.led_primary = payload.led_primary || "";
  p.led_secondary = payload.led_secondary || "";
  p.led_brightness = str(payload.led_brightness);
  p.wheel = payload.wheel ?? "clicky";
  p.wheel_func = payload.wheel_func ?? "scroll";
  p.detents = str(payload.detents);
  p.strength = str(payload.strength);
  p.wheel_cw = payload.wheel_cw ?? "";
  p.wheel_ccw = payload.wheel_ccw ?? "";
  p.extra = payload.extra || [];
  (payload.buttons || []).slice(0, BUTTON_COUNT).forEach((data, i) => {
    const b = p.buttons[i];
    b.label = data.label ?? "";
    b.icon = data.icon ?? "";
    if (data.steps !== undefined && data.steps !== null) {
      b.steps = data.steps.filter((s) => s.action).map((s) => ({action: s.action ?? "", delay: toInt(s.delay)}));
    } else {
      b.steps = parseSteps(data.action ?? "");
    }
  });
  return p;
}
