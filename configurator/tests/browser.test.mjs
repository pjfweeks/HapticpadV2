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

  await t.test("no errors on the page", async () => {
    assert.deepEqual(await page.evaluate("window.__errs"), []);
  });
});
