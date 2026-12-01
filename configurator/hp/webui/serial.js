/* serial.js - talks to a HapticPad from the browser, over Web Serial.
 *
 * The browser counterpart of hp/transport.py and hp/protocol.py: the same
 * line protocol (docs/serial-protocol.md), the same calls.  Lines from the
 * pad are one of
 *   #...      a log line, at any time
 *   +...      a data line belonging to the reply in progress
 *   OK ...    the reply ends, successfully
 *   ERR ...   the reply ends with an error
 *
 * PadLink is the protocol and knows nothing about Web Serial, so the tests
 * can drive it with a simulated pad; connectWebSerial() wires it to a real
 * port.  Commands go one at a time: each waits for the previous reply.
 */

export const PAD_FILTER = {usbVendorId: 0xCAFE, usbProductId: 0x4010};
export const DEFAULT_TIMEOUT = 3000;

export class ProtocolError extends Error {}

export class Response {
  constructor(ok, message, data) {
    this.ok = ok;
    this.message = message;
    this.data = data;
  }

  /* Data lines as tab-separated key/value pairs, like protocol.py's pairs(). */
  pairs() {
    const out = {};
    for (const line of this.data) {
      const tab = line.indexOf("\t");
      if (tab < 0) out[line] = "";
      else out[line.slice(0, tab)] = line.slice(tab + 1);
    }
    return out;
  }

  rows() {
    return this.data.map((line) => line.split("\t"));
  }
}

/* --- base64, without the 'binary string' detour where it can be avoided --- */

export function toBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function fromBase64(text) {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/* --- the protocol ------------------------------------------------------- */

export class PadLink {
  /* write(Uint8Array) -> Promise sends bytes to the pad.  Feed whatever the
   * pad sends to feed(Uint8Array). */
  constructor(write, {onLog = null} = {}) {
    this._write = write;
    this.onLog = onLog;
    this._decoder = new TextDecoder();
    this._encoder = new TextEncoder();
    this._buffer = "";
    this._waiter = null;            // the reply in progress
    this._queue = Promise.resolve();
    this.closed = false;
  }

  feed(chunk) {
    this._buffer += this._decoder.decode(chunk, {stream: true});
    let nl;
    while ((nl = this._buffer.indexOf("\n")) >= 0) {
      const line = this._buffer.slice(0, nl).replace(/\r$/, "");
      this._buffer = this._buffer.slice(nl + 1);
      this._line(line);
    }
  }

  /* The port went away: fail whatever is waiting, refuse what comes. */
  close(reason = "the pad disconnected") {
    this.closed = true;
    if (this._waiter) this._waiter.fail(new ProtocolError(reason));
  }

  _line(line) {
    if (line.startsWith("#")) {
      if (this.onLog) this.onLog(line.slice(1));
      return;
    }
    const w = this._waiter;
    if (!w) return;                 // nobody asked: a stray reply, dropped
    if (line.startsWith("+")) w.data.push(line.slice(1));
    else if (line.startsWith("OK")) w.done(new Response(true, line.slice(2).trim(), w.data));
    else if (line.startsWith("ERR")) w.done(new Response(false, line.slice(3).trim(), w.data));
    // Blank or unrecognised lines are ignored, as protocol.py does.
  }

  /* Runs fn with the link to itself: one exchange at a time. */
  _exclusive(fn) {
    const run = this._queue.then(fn, fn);
    this._queue = run.catch(() => {});
    return run;
  }

  _awaitReply(timeout, what) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._waiter = null;
        reject(new ProtocolError(`no reply to ${JSON.stringify(what)} within ${timeout / 1000} s`));
      }, timeout);
      const w = {
        data: [],
        done: (resp) => { clearTimeout(timer); this._waiter = null; resolve(resp); },
        fail: (err) => { clearTimeout(timer); this._waiter = null; reject(err); },
      };
      this._waiter = w;
    });
  }

  /* Sends text and resolves with the reply that follows.  A send that fails
   * settles its own wait, so no timer is left to reject unheard later. */
  async _exchange(text, timeout, what) {
    if (this.closed) throw new ProtocolError("not connected to a pad");
    const reply = this._awaitReply(timeout, what);
    try {
      await this._write(this._encoder.encode(text));
    } catch (err) {
      if (this._waiter) this._waiter.fail(new ProtocolError(err.message || "write failed"));
    }
    return reply;
  }

  command(text, timeout = DEFAULT_TIMEOUT) {
    return this._exclusive(() => this._exchange(text + "\n", timeout, text));
  }

  async expect(text, timeout) {
    const reply = await this.command(text, timeout);
    if (!reply.ok) throw new ProtocolError(reply.message || "command failed");
    return reply;
  }

  /* --- the calls the configurator uses, as in protocol.py --- */

  ping() { return this.expect("PING").then((r) => r.message); }
  info() { return this.expect("INFO").then((r) => r.pairs()); }
  status() { return this.expect("STATUS").then((r) => r.pairs()); }
  settingsText() { return this.expect("CONFIG").then((r) => new TextDecoder().decode(fromBase64(r.data.join("")))); }
  set(key, value) { return this.expect(`SET ${key} ${value}`); }
  save() { return this.expect("SAVE"); }
  mkdir(path) { return this.expect(`MKDIR ${path}`, 5000); }
  delete(path) { return this.expect(`DELETE ${path}`, 5000); }
  rescan() { return this.expect("RESCAN", 10000); }
  reload() { return this.expect("RELOAD", 10000); }

  /* The pad takes one TEST at a time: while a long TEXT: from the step
   * before is still being typed it answers "ERR busy", so wait for it. */
  async testAction(action, wait = 5000) {
    const deadline = Date.now() + wait;
    for (;;) {
      const reply = await this.command(`TEST ${action}`);
      if (reply.ok) return reply;
      if (!(reply.message || "").startsWith("busy") || Date.now() > deadline) {
        throw new ProtocolError(reply.message || "command failed");
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async profiles() {
    const r = await this.expect("PROFILES");
    return r.rows().filter((row) => row.length >= 2)
      .map((row) => ({index: Number(row[0]), file: row[1], active: row[2] === "active"}));
  }

  async listdir(path = "/") {
    const r = await this.expect(`LIST ${path}`, 5000);
    return r.rows().map(([name, size, kind]) => ({name, size: Number(size), dir: (kind || "").toLowerCase().startsWith("d")}));
  }

  async readFile(path) {
    const r = await this.expect(`READ ${path}`, 8000);
    return fromBase64(r.data.join(""));
  }

  /* WRITE <path>, base64 in 76-character lines, then a lone '.'.  The pad
   * answers OK <bytes stored>. */
  writeFile(path, bytes) {
    return this._exclusive(async () => {
      const opened = await this._exchange(`WRITE ${path}\n`, 5000, `WRITE ${path}`);
      if (!opened.ok) throw new ProtocolError(opened.message || "write refused");

      const encoded = toBase64(bytes);
      let body = "";
      for (let i = 0; i < encoded.length; i += 76) body += encoded.slice(i, i + 76) + "\n";
      const stored = await this._exchange(body + ".\n", 10000, `WRITE ${path} (data)`);
      if (!stored.ok) throw new ProtocolError(stored.message || "write failed");
      return Number(stored.message) || 0;
    });
  }
}

/* --- Web Serial ---------------------------------------------------------- */

export function webSerialSupported() {
  return typeof navigator !== "undefined" && "serial" in navigator;
}

/* Ports this site was already given: no chooser needed.  On a later visit
 * this reconnects without a click. */
export async function grantedPads() {
  const ports = await navigator.serial.getPorts();
  return ports.filter((p) => {
    const i = p.getInfo();
    return i.usbVendorId === PAD_FILTER.usbVendorId && i.usbProductId === PAD_FILTER.usbProductId;
  });
}

/* Asks the user to pick the pad; must run from a click. */
export function choosePad() {
  return navigator.serial.requestPort({filters: [PAD_FILTER]});
}

/* Opens a port and returns {link, port, close()}.  onClose(reason) runs once
 * when the pad goes away or close() is called. */
export async function connectWebSerial(port, {onLog = null, onClose = null} = {}) {
  await port.open({baudRate: 115200});
  // The pad streams its log only while DTR is set (TinyUSB's "connected").
  try { await port.setSignals({dataTerminalReady: true}); } catch (err) { /* not fatal */ }

  const writer = port.writable.getWriter();
  const link = new PadLink((bytes) => writer.write(bytes), {onLog});
  let reader = port.readable.getReader();
  let ended = false;

  const finish = async (reason) => {
    if (ended) return;
    ended = true;
    link.close(reason);
    try { await reader.cancel(); } catch (err) { /* already gone */ }
    try { reader.releaseLock(); } catch (err) { /* already released */ }
    try { writer.releaseLock(); } catch (err) { /* already released */ }
    try { await port.close(); } catch (err) { /* already closed */ }
    if (onClose) onClose(reason);
  };

  (async () => {
    try {
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        if (value) link.feed(value);
      }
      finish("the pad disconnected");
    } catch (err) {
      finish(err.message || "the pad disconnected");
    }
  })();

  return {link, port, close: () => finish("disconnected")};
}
