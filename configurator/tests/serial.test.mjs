// Tests for hp/webui/serial.js against a simulated pad.  Run:
//   node --test configurator/tests/
import {test} from "node:test";
import assert from "node:assert/strict";
import {PadLink, ProtocolError, toBase64, fromBase64} from "../hp/webui/serial.js";

/* A pad that answers the line protocol the way the firmware does.  replies
 * maps a command line to the text the pad sends back; WRITE is handled
 * properly: it collects the base64 lines up to '.' and stores the file. */
function fakePad({replies = {}, chunk = 0, logs = []} = {}) {
  const enc = new TextEncoder();
  const files = {};
  let pending = "", writing = null, link;
  const send = (text) => {
    const bytes = enc.encode(text);
    // Deliver in small pieces when asked, to test lines split across reads.
    const step = chunk || bytes.length;
    for (let i = 0; i < bytes.length; i += step) link.feed(bytes.subarray(i, i + step));
  };
  const handle = (line) => {
    if (writing) {
      if (line === ".") {
        const data = fromBase64(writing.b64);
        files[writing.path] = data;
        writing = null;
        send(`OK ${data.length}\r\n`);
      } else writing.b64 += line;
      return;
    }
    if (line.startsWith("WRITE ")) {
      writing = {path: line.slice(6), b64: ""};
      send("OK send base64, end with a single dot\r\n");
      return;
    }
    if (line.startsWith("READ ")) {
      const data = files[line.slice(5)];
      if (!data) return send(`ERR open ${line.slice(5)}: not found\r\n`);
      const b64 = toBase64(data);
      let out = "";
      for (let i = 0; i < b64.length; i += 76) out += "+" + b64.slice(i, i + 76) + "\r\n";
      return send(out + `OK ${data.length}\r\n`);
    }
    for (const l of logs) send(`#${l}\r\n`);              // logs interleave with replies
    if (line in replies) send(typeof replies[line] === "function" ? replies[line]() : replies[line]);
    // anything else: silence (lets timeouts be tested)
  };
  const write = async (bytes) => {
    pending += new TextDecoder().decode(bytes);
    let nl;
    while ((nl = pending.indexOf("\n")) >= 0) {
      const line = pending.slice(0, nl);
      pending = pending.slice(nl + 1);
      // The firmware answers asynchronously; so does the simulation.
      queueMicrotask(() => handle(line));
    }
  };
  return {write, files, attach: (l) => { link = l; }};
}

function linkTo(pad, opts) {
  const link = new PadLink(pad.write, opts);
  pad.attach(link);
  return link;
}

test("a reply with data lines, OK message and pairs", async () => {
  const pad = fakePad({replies: {INFO: "+name\tHapticPad\r\n+version\t2.1.0\r\n+storage\tflash\r\nOK\r\n"}});
  const link = linkTo(pad);
  assert.deepEqual(await link.info(), {name: "HapticPad", version: "2.1.0", storage: "flash"});
});

test("lines split across many small reads still parse", async () => {
  const pad = fakePad({chunk: 3, replies: {STATUS: "+foc_hz\t11005\r\n+foc_ready\t1\r\nOK\r\n"}});
  const link = linkTo(pad);
  assert.deepEqual(await link.status(), {foc_hz: "11005", foc_ready: "1"});
});

test("log lines go to onLog, not into the reply", async () => {
  const seen = [];
  const pad = fakePad({logs: ["[ 1.0 I/fs] hello"], replies: {PROFILES: "+0\ta.txt\tactive\r\n+1\tb.txt\t\r\nOK 2\r\n"}});
  const link = linkTo(pad, {onLog: (l) => seen.push(l)});
  assert.deepEqual(await link.profiles(), [{index: 0, file: "a.txt", active: true}, {index: 1, file: "b.txt", active: false}]);
  assert.deepEqual(seen, ["[ 1.0 I/fs] hello"]);
});

test("ERR comes back as ok=false from command and throws from expect", async () => {
  const pad = fakePad({replies: {"FACTORY": "ERR FACTORY erases every profile and setting; send FACTORY YES\r\n"}});
  const link = linkTo(pad);
  const r = await link.command("FACTORY");
  assert.equal(r.ok, false);
  assert.match(r.message, /FACTORY YES/);
  await assert.rejects(link.expect("FACTORY"), ProtocolError);
});

test("a silent pad times out, and the next command still works", async () => {
  const pad = fakePad({replies: {PING: "OK HapticPad 2.1.0 proto=1\r\n"}});
  const link = linkTo(pad);
  await assert.rejects(link.command("NOTHING", 50), /no reply/);
  assert.equal(await link.ping(), "HapticPad 2.1.0 proto=1");
});

test("WRITE then READ round-trips binary data", async () => {
  const pad = fakePad();
  const link = linkTo(pad);
  const data = new Uint8Array(1000).map((_, i) => (i * 37) & 255);   // spans many 76-char lines
  assert.equal(await link.writeFile("/test/blob.bin", data), 1000);
  assert.deepEqual(await link.readFile("/test/blob.bin"), data);
  await assert.rejects(link.readFile("/nope"), /not found/);
});

test("commands sent together are answered in order, one at a time", async () => {
  const pad = fakePad({replies: {"A": "+1\r\nOK a\r\n", "B": "+2\r\nOK b\r\n", "C": "OK c\r\n"}});
  const link = linkTo(pad);
  const [a, b, c] = await Promise.all([link.command("A"), link.command("B"), link.command("C")]);
  assert.deepEqual([a.message, a.data, b.message, b.data, c.message], ["a", ["1"], "b", ["2"], "c"]);
});

test("TEST waits while the pad is busy typing, and other errors still throw", async () => {
  let busy = 2;
  const pad = fakePad({replies: {
    "TEST ENTER": () => (busy-- > 0 ? "ERR busy: the previous TEST is still being sent\r\n" : "OK sent ENTER\r\n"),
    "TEST NOPE": "ERR cannot parse 'NOPE'\r\n",
  }});
  const link = linkTo(pad);
  assert.equal((await link.testAction("ENTER")).message, "sent ENTER");
  assert.equal(busy, -1);
  await assert.rejects(link.testAction("NOPE"), /cannot parse/);
});

test("a closed link fails the waiting command and refuses new ones", async () => {
  const pad = fakePad();
  const link = linkTo(pad);
  const waiting = link.command("NOTHING", 5000);
  await new Promise((r) => setTimeout(r, 10));
  link.close("unplugged");
  await assert.rejects(waiting, /unplugged/);
  await assert.rejects(link.command("PING"), /not connected/);
});
