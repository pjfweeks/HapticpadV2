// The configurator page in a real browser: headless Chrome or Chromium,
// driven over the DevTools protocol with Node's own WebSocket, nothing to
// install.  Covers what Node alone cannot: the page loading as plain files
// and the browser decoding images (a closed ImageBitmap once made every
// imported icon blank, and only a browser shows that).
//
// Uses $CHROME, else google-chrome, chromium or chromium-browser.  Without
// one the test is skipped, unless REQUIRE_BROWSER=1 (set in CI).  Expected
// icons come from fixtures/expected.json, shared with the Python version.
import {test} from "node:test";
import assert from "node:assert/strict";
import {execFileSync, spawn} from "node:child_process";
import {createServer} from "node:http";
import {mkdtempSync, readFileSync, readdirSync, rmSync, existsSync} from "node:fs";
import {join, dirname, extname} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
const WEBUI = join(HERE, "..", "hp", "webui");
const EXPECTED = JSON.parse(readFileSync(join(HERE, "fixtures", "expected.json"), "utf8"));

function findChrome() {
  for (const name of [process.env.CHROME, "google-chrome", "chromium", "chromium-browser"].filter(Boolean)) {
    try { execFileSync("which", [name], {stdio: "ignore"}); return name; } catch (err) { /* next */ }
  }
  return null;
}

const TYPES = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json"};

function serveWebui() {
  const server = createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "") || "index.html";
    const file = join(WEBUI, name);
    if (name.includes("..") || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, {"Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-store"});
    res.end(readFileSync(file));
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

/* A tiny DevTools client: send() and await the reply with the same id. */
async function openPage(chrome) {
  const profile = mkdtempSync(join(tmpdir(), "hp-chrome-"));
  // --no-sandbox: CI runners cannot create Chrome's sandbox, and this
  // browser only ever loads the test's own page.
  const proc = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0",
    `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"],
  {stdio: ["ignore", "ignore", "pipe"]});
  let ws = null;
  const close = () => {
    try { if (ws) ws.close(); } catch (err) { /* closed */ }
    proc.kill("SIGKILL");
    try { rmSync(profile, {recursive: true, force: true}); } catch (err) { /* busy */ }
  };
  try {
    // Chrome prints "DevTools listening on ws://127.0.0.1:<port>/..." once ready.
    const port = await new Promise((ok, no) => {
      let seen = "";
      const timer = setTimeout(() => no(new Error("the browser did not start within 30 s:\n" + seen.slice(-800))), 30000);
      proc.stderr.on("data", (chunk) => {
        seen += chunk;
        const m = /DevTools listening on ws:\/\/[^:]+:(\d+)\//.exec(seen);
        if (m) { clearTimeout(timer); ok(m[1]); }
      });
      proc.on("exit", (code) => { clearTimeout(timer); no(new Error(`the browser exited (${code}):\n` + seen.slice(-800))); });
    });
    const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error("could not reach the page")); });
  } catch (err) {
    close();               // never leave a browser behind to keep Node running
    throw err;
  }
  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  };
  const send = (method, params = {}) => new Promise((ok) => { pending.set(++id, ok); ws.send(JSON.stringify({id, method, params})); });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", {expression, awaitPromise: true, returnByValue: true});
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    return r.result.result.value;
  };
  return {send, evaluate, close};
}

const chrome = findChrome();
const skip = !chrome && !process.env.REQUIRE_BROWSER ? "no Chrome or Chromium found (set $CHROME)" : false;

test("the page as plain files, in a real browser", {skip}, async (t) => {
  assert.ok(chrome, "REQUIRE_BROWSER is set but no Chrome or Chromium was found");
  const server = await serveWebui();
  let page = null;
  // Registered first, so a failure anywhere below still shuts everything down.
  t.after(() => { if (page) page.close(); server.closeAllConnections?.(); server.close(); });
  page = await openPage(chrome);

  await page.send("Page.enable");
  await page.send("Page.addScriptToEvaluateOnNewDocument", {source:
    "window.__errs=[];addEventListener('error',e=>__errs.push(String(e.message)));" +
    "addEventListener('unhandledrejection',e=>__errs.push('rejection: '+String(e.reason&&e.reason.message||e.reason)));"});
  await page.send("Page.navigate", {url: `http://127.0.0.1:${server.address().port}/`});
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 100));
    if (await page.evaluate("typeof state !== 'undefined' && !!document.querySelector('[data-act=choose-pad]')").catch(() => false)) break;
  }

  await t.test("it runs its own backend and offers to connect", async () => {
    assert.equal(await page.evaluate("LOCAL"), true);
    assert.equal(await page.evaluate("!!document.querySelector('[data-act=choose-pad]')"), true);
    assert.equal(await page.evaluate("api('/api/vocabulary').then(v => v.wheel_funcs.length)"), 11);
  });

  await t.test("imported images become the recorded icons", async () => {
    const pngs = Object.entries(EXPECTED.icons).filter(([, e]) => e.png);
    assert.ok(pngs.length >= 3);
    for (const [name, entry] of pngs) {
      const b64 = readFileSync(join(HERE, "..", entry.png)).toString("base64");
      const got = await page.evaluate(`api('/api/icon/convert', {image: ${JSON.stringify(b64)}, mode: 'auto', threshold: 128})`);
      assert.equal(got.data, entry.modes.auto.data, name);
      assert.equal(got.mode, entry.modes.auto.mode, name);
    }
  });

  await t.test("typed shortcuts are checked as the pad reads them", async () => {
    // Every action the presets and the starter profiles use is accepted...
    const presets = JSON.parse(readFileSync(join(WEBUI, "presets.json"), "utf8")).presets;
    const actions = new Set();
    for (const p of presets) {
      for (const b of p.profile.buttons) for (const s of b.steps) if (s.action) actions.add(s.action);
      for (const a of [p.profile.wheel_cw, p.profile.wheel_ccw]) if (a) actions.add(a);
    }
    for (const file of readdirSync(join(REPO, "sd-card", "profiles")).filter((f) => f.endsWith(".txt"))) {
      for (const line of readFileSync(join(REPO, "sd-card", "profiles", file), "utf8").split("\n")) {
        const m = /^\s*(?:btn\d+_action|wheel_cw|wheel_ccw)\s*=\s*(.+)$/.exec(line);
        // The delay is after the last comma, and only when a number follows,
        // as the firmware reads it: "CTRL+,,100" is CTRL+, with 100 ms.
        if (m) for (const step of m[1].split(";")) actions.add(step.replace(/,\s*\d+\s*$/, "").trim());
      }
    }
    assert.ok(actions.size > 50);
    const refused = await page.evaluate(`${JSON.stringify([...actions])}.filter(a => checkAction(a))`);
    assert.deepEqual(refused, []);
    // ...and these, with the firmware's quirks, are accepted or refused as it would.
    const verdicts = await page.evaluate(`[
      "ctrl+l", "CTRL++", "CTRL+SCROLL_UP", "HOLD:ALT", "RELEASE", "WAIT", "TEXT:a;b",
      "VOL_UP", "F24", "CTRL+!", "", "CTRL+VOL_UP", "CTRLL+L", "A+B+C+D", "TEXT:", "F25", "ALT+TAB",
      "CTRL+", "HOLD:SHIFT+", "+", "CTRL+,"
    ].map(a => [a, checkAction(a) === ""])`);
    assert.deepEqual(Object.fromEntries(verdicts), {
      "ctrl+l": true, "CTRL++": true, "CTRL+SCROLL_UP": true, "HOLD:ALT": true, "RELEASE": true, "WAIT": true,
      "TEXT:a;b": false, "VOL_UP": true, "F24": true, "CTRL+!": true, "": true, "CTRL+VOL_UP": false,
      "CTRLL+L": false, "A+B+C+D": false, "TEXT:": false, "F25": false, "ALT+TAB": true,
      // The pad refuses an unfinished combination and drops the step.
      "CTRL+": false, "HOLD:SHIFT+": false, "+": true, "CTRL+,": true,
    });
    assert.equal(await page.evaluate("normaliseAction(' ctrl + shift + t ')"), "CTRL+SHIFT+T");
    assert.equal(await page.evaluate("normaliseAction('text:Hello there')"), "TEXT:Hello there");
    // Suggestions finish the word being typed, and a modifier brings its "+".
    const sug = await page.evaluate("suggestionsFor('ct').map(s => s.value)");
    assert.equal(sug[0], "CTRL+");
    assert.ok((await page.evaluate("suggestionsFor('ctrl+shift+pg').map(s => s.value)")).includes("CTRL+SHIFT+PGUP"));
    assert.ok((await page.evaluate("suggestionsFor('vol').map(s => s.name)")).includes("VOL_UP"));
    assert.deepEqual(await page.evaluate("suggestionsFor('TEXT:hi')"), []);
  });

  await t.test("a key's steps are counted, tried and typed as the pad runs them", async () => {
    // A profile of the page's own, with no pad: nothing is saved, and Try
    // it's calls are caught instead of sent.
    await page.evaluate(`(() => {
      state.vocab = Object.assign({}, state.vocab, {max_steps: 8});
      state.profile = blankProfile();
      state.sel = {kind: "key", i: 0};
      window.__sent = [];
      window.__realApi = api;
      api = async (path, body) => { if (path === "/api/test") { __sent.push(body.action); return {}; } return __realApi(path, body); };
    })()`);
    const steps = (list) => page.evaluate(`state.profile.buttons[0].steps = ${JSON.stringify(list)}`);
    const toast = () => page.evaluate("$('toast').textContent");

    // Adding a step after typed text leaves the text without a wait, which
    // would cost a step of its own; after a shortcut it leaves 100 ms.
    await steps([{action: "TEXT:hello", delay: 0}]);
    await page.evaluate("ACTIONS['add-step']()");
    assert.deepEqual(await page.evaluate("state.profile.buttons[0].steps"),
      [{action: "TEXT:hello", delay: 0}, {action: "", delay: 0}]);
    await steps([{action: "CTRL+C", delay: 0}]);
    await page.evaluate("ACTIONS['add-step']()");
    assert.equal(await page.evaluate("state.profile.buttons[0].steps[0].delay"), 100);

    // What is saved splits on the pad as it was meant.
    await steps([{action: "TEXT:a, b", delay: 250}, {action: "ENTER", delay: 0}]);
    const saved = await page.evaluate("import('./profiles.js').then(P => P.actionText(toServer(state.profile).buttons[0]))");
    assert.equal(saved, "TEXT:a, b;WAIT,250;ENTER");

    // A typed text's wait counts as a step; a full key refuses one more.
    assert.equal(await page.evaluate("padSlots(state.profile.buttons[0].steps)"), 3);
    await steps(Array.from({length: 7}, (_, k) => ({action: "F" + (k + 1), delay: 0})).concat([{action: "TEXT:x", delay: 0}]));
    await page.evaluate(`onPanelInput({target: {dataset: {field: "delay", j: "7"}, value: "100"}})`);
    assert.equal(await page.evaluate("state.profile.buttons[0].steps[7].delay"), 0);
    assert.match(await toast(), /step of its own/);
    assert.match(await page.evaluate("keyPanel(0)"), /data-act="add-step" disabled/);

    // The Types box refuses what the pad would not type as written.
    await steps([{action: "TEXT:ok", delay: 0}]);
    for (const value of ["a;b", "x".repeat(64)]) {
      const target = {dataset: {field: "text", j: "0"}, value};
      await page.evaluate(`(() => { const t = ${JSON.stringify(target)}; onPanelInput({target: t}); return t.value; })()`)
        .then((left) => assert.equal(left, "ok", value));
      assert.equal(await page.evaluate("state.profile.buttons[0].steps[0].action"), "TEXT:ok", value);
    }
    await page.evaluate(`onPanelInput({target: {dataset: {field: "text", j: "0"}, value: "fine, thanks"}})`);
    assert.equal(await page.evaluate("state.profile.buttons[0].steps[0].action"), "TEXT:fine, thanks");

    // Try it sends what the pad runs: refused steps are skipped without
    // counting, a text's wait takes a step, and nothing past the eighth goes.
    await steps([{action: "NOPE", delay: 0}, {action: "TEXT:", delay: 0}, {action: "TEXT:hi", delay: 1},
                 ...["A", "B", "C", "D", "E", "F", "G"].map((a) => ({action: a, delay: 0}))]);
    await page.evaluate("__sent.length = 0; tryKey(0)");
    for (let i = 0; i < 50 && !/^Sent/.test(await toast()); i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(await page.evaluate("__sent"), ["TEXT:hi", "A", "B", "C", "D", "E", "F"]);
    assert.match(await toast(), /skipped 2 steps the pad can't read and left out 1 step past the pad's 8/);
    assert.match(await page.evaluate("keyPanel(0)"),
      /The pad runs only the first 8 steps.*The pad skips 2 steps it can't read/);

    await page.evaluate("api = __realApi; state.profile = null; state.sel = null");
  });

  await t.test("the demo pad: offered, opened, tried and left", async () => {
    const until = async (expr, what) => {
      for (let i = 0; i < 100; i++) {
        if (await page.evaluate(expr)) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.fail("timed out waiting for " + what);
    };
    assert.equal(await page.evaluate("!!document.querySelector('#panel [data-act=demo]')"), true);
    assert.equal(await page.evaluate("$('demo-bar').hidden"), true);

    await page.evaluate("ACTIONS.demo()");
    await until("state.connected && !state.loading && !!state.profile", "the demo pad's profile");
    assert.equal(await page.evaluate("state.device"), "demo");
    assert.equal(await page.evaluate("$('demo-bar').hidden"), false);
    assert.equal(await page.evaluate("$('conn-button').textContent.trim()"), "Demo pad");
    // It opens on the profile the starter config.txt names.
    const last = /last_profile=(.*)/.exec(readFileSync(join(REPO, "sd-card", "config.txt"), "utf8"))[1].trim();
    assert.equal(await page.evaluate("state.activeFile"), last);
    assert.ok(await page.evaluate("state.profiles.length") > 5);

    // Try it shows what a pad would send, and sends nothing.
    await page.evaluate(`(() => {
      state.sel = {kind: "key", i: 0};
      state.profile.buttons[0].steps = [{action: "CTRL+C", delay: 0}, {action: "TEXT:hello", delay: 0}];
      tryKey(0);
    })()`);
    await until("state.demoSent.length === 2", "Try it on the demo pad");
    assert.deepEqual(await page.evaluate("state.demoSent"), ["CTRL+C", "TEXT:hello"]);
    assert.equal(await page.evaluate("[...document.querySelectorAll('#demo-sent .demo-chip')].map(c => c.textContent).join('|')"),
      "Ctrl + C|hello");
    await until("/^A real pad would send/.test($('toast').textContent)", "the demo's Try it message");

    // The tools that need the hardware are not offered.
    await page.evaluate("state.drawerTab = 'tools'; renderDrawer()");
    const tools = await page.evaluate("$('drawer-body').innerHTML");
    assert.doesNotMatch(tools, /data-act="(bootsel|kitty|reboot)"/);
    assert.match(tools, /data-act="backup"/);

    // Leaving it does not stop a real pad connecting.
    await page.evaluate("ACTIONS.disconnect()");
    await until("!state.connected", "leaving the demo");
    assert.equal(await page.evaluate("$('demo-bar').hidden"), true);
    assert.equal(await page.evaluate("state.manualOff"), false);
  });

  await t.test("no errors on the page", async () => {
    assert.deepEqual(await page.evaluate("window.__errs"), []);
  });
});
