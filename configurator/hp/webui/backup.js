/* backup.js - every file on the pad as one zip, and back.
 *
 * The port of hp/backup.py.  Zips are written and read with the browser's
 * own compression (CompressionStream, 'deflate-raw'), no library, so a backup
 * made here opens in any zip tool, and one made by the Python configurator
 * restores here.  A restore checks the whole zip before touching the pad,
 * writes every file, removes those not in it, and has the pad reload.
 */

export const PATH_MAX = 63;      // the firmware's HP_PATH_LEN, less its terminator
export const MAX_FILE = 4096;    // the firmware's WRITE buffer
export const MAX_FILES = 512;

export class BackupError extends Error {}

/* --- CRC-32, as zlib.crc32 (value continues a previous result) --- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes, value = 0) {
  let c = (value ^ 0xFFFFFFFF) >>> 0;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/* --- raw deflate through the browser's streams --- */

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
const deflate = (bytes) => pipe(bytes, new CompressionStream("deflate-raw"));
const inflate = (bytes) => pipe(bytes, new DecompressionStream("deflate-raw"));

/* --- the zip container --- */

const enc = new TextEncoder();
const u16 = (v) => [v & 255, (v >>> 8) & 255];
const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];

/* DOS date and time for "now", as zip headers want them. */
function dosTime(d = new Date()) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return [time, date];
}

/* files: [[name in the zip, Uint8Array], ...] -> the zip's bytes. */
export async function writeZip(files) {
  const [time, date] = dosTime();
  const parts = [], central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = enc.encode(name);
    const packed = await deflate(data);
    // Keep whichever is smaller, as zip tools do for tiny files.
    const stored = packed.length >= data.length;
    const body = stored ? data : packed;
    const method = stored ? 0 : 8;
    const crc = crc32(data);
    const common = [...u16(20), ...u16(0x0800), ...u16(method), ...u16(time), ...u16(date),
      ...u32(crc), ...u32(body.length), ...u32(data.length), ...u16(nameBytes.length), ...u16(0)];
    const local = new Uint8Array([...u32(0x04034b50), ...common]);
    parts.push(local, nameBytes, body);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...common,
      ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), nameBytes);
    offset += local.length + nameBytes.length + body.length;
  }
  const centralSize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length),
    ...u32(centralSize), ...u32(offset), ...u16(0)]);
  return new Uint8Array(await new Blob([...parts, ...central, end]).arrayBuffer());
}

/* zip bytes -> [{name, isDir, size, read: async () => Uint8Array}], from the
 * central directory, so data descriptors and odd local headers do not matter. */
export function readZipEntries(zip) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new BackupError("that is not a zip file");
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > zip.length || view.getUint32(p, true) !== 0x02014b50) throw new BackupError("that zip file is damaged");
    const method = view.getUint16(p + 10, true);
    const packedSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true), extraLen = view.getUint16(p + 30, true), commentLen = view.getUint16(p + 32, true);
    const localAt = view.getUint32(p + 42, true);
    const name = dec.decode(zip.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    entries.push({
      name, size, isDir: name.endsWith("/"),
      read: async () => {
        const start = localAt + 30 + view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true);
        const body = zip.subarray(start, start + packedSize);
        if (method === 0) return body.slice();
        if (method === 8) return inflate(body);
        throw new BackupError(`${name} uses a compression this page cannot read`);
      },
    });
  }
  return entries;
}

/* --- backups --- */

/* [{path, size}, ...] for every file on the pad, depth first. */
export async function padFiles(link, path = "/") {
  const out = [];
  for (const e of await link.listdir(path)) {
    const full = path.replace(/\/$/, "") + "/" + e.name;
    if (e.dir) out.push(...(await padFiles(link, full)));
    else out.push({path: full, size: e.size});
  }
  return out;
}

export async function makeZip(link) {
  const files = await padFiles(link);
  const entries = [];
  for (const f of files) entries.push([f.path.replace(/^\/+/, ""), await link.readFile(f.path)]);
  return {zip: await writeZip(entries), count: files.length};
}

export function filename(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `hapticpad-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.zip`;
}

/* Checks a backup and returns {path on the pad: bytes}.  Refuses anything the
 * pad could not hold or that points outside it, so a bad zip changes nothing. */
export async function readZip(data) {
  let entries;
  try { entries = readZipEntries(data); } catch (err) {
    throw err instanceof BackupError ? err : new BackupError("that is not a zip file");
  }
  const files = {};
  for (const e of entries) {
    if (e.isDir) continue;
    const name = e.name.replace(/\\/g, "/");
    const parts = name.split("/").filter(Boolean);
    if (!parts.length || parts.some((p) => p === "." || p === "..") || name.startsWith("/")) {
      throw new BackupError(`unsafe path in the backup: ${e.name}`);
    }
    const last = parts[parts.length - 1];
    if (parts[0] === "__MACOSX" || last.startsWith("._") || last === ".DS_Store") continue;   // macOS's zip debris
    const path = "/" + parts.join("/");
    if (path.length > PATH_MAX) throw new BackupError(`path too long for the pad: ${path}`);
    if (e.size > MAX_FILE) throw new BackupError(`${path} is ${e.size} bytes; the pad takes files up to ${MAX_FILE}`);
    files[path] = await e.read();
  }
  const count = Object.keys(files).length;
  if (!count) throw new BackupError("the backup has no files");
  if (count > MAX_FILES) throw new BackupError(`the backup has ${count} files; more than a pad holds`);
  if (!("/config.txt" in files)) throw new BackupError("no config.txt: this does not look like a HapticPad backup");
  return files;
}

/* Makes the pad match the backup.  Returns {written, removed}. */
export async function restore(link, data) {
  const files = await readZip(data);
  const paths = Object.keys(files).sort();

  const dirs = [...new Set(paths.filter((p) => p.split("/").length > 2).map((p) => p.slice(0, p.lastIndexOf("/"))))]
    .sort((a, b) => a.length - b.length);
  for (const d of dirs) {
    const parts = d.replace(/^\/|\/$/g, "").split("/");
    for (let i = 1; i <= parts.length; i++) await link.mkdir("/" + parts.slice(0, i).join("/"));
  }
  for (const p of paths) await link.writeFile(p, files[p]);

  // The pad matches names regardless of case, so compare them that way.
  const keep = new Set(paths.map((p) => p.toLowerCase()));
  let removed = 0;
  for (const f of await padFiles(link)) {
    if (!keep.has(f.path.toLowerCase())) { await link.delete(f.path); removed++; }
  }
  await link.reload();
  return {written: paths.length, removed};
}
