import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = path.join(root, "dist");
const releaseDir = path.join(root, "release");

const MAX_MANIFEST_BYTES = 32 * 1024;
const MAX_ARCHIVE_BYTES = 16 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 48 * 1024 * 1024;
const MAX_ENTRIES = 768;
const SEMVER_RE = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function collectFiles(dir, prefix = "") {
  const entries = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) throw new Error(`Refusing symlink in dist/: ${prefix}${name}`);
    if (!SEGMENT_RE.test(name) || name.endsWith(".")) throw new Error(`Invalid archive segment name: ${prefix}${name}`);
    if (name === "data" || name === "node_modules" || name === ".git") {
      throw new Error(`Forbidden directory in dist/: ${prefix}${name}`);
    }
    const rel = prefix ? `${prefix}/${name}` : name;
    if (rel.length > 240) throw new Error(`Path exceeds 240 chars: ${rel}`);
    if (stat.isDirectory()) {
      entries.push(...collectFiles(full, rel));
    } else if (stat.isFile()) {
      entries.push({ rel, data: fs.readFileSync(full) });
    } else {
      throw new Error(`Unsupported file type in dist/: ${rel}`);
    }
  }
  return entries;
}

function buildZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const { rel, data } of files) {
    const nameBuf = Buffer.from(rel, "utf8");
    const deflated = deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const body = useDeflate ? deflated : data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(data);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x5421, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x5421, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, body);
    centralParts.push(central);
    offset += local.length + body.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

if (!fs.existsSync(dist)) throw new Error("dist/ does not exist. Run pnpm run build first.");
const hasMathPack = fs.existsSync(path.join(dist, "math.br"));
const files = collectFiles(dist).filter(f => !(hasMathPack && /^math\/.+\.(?:js|mjs|css)$/.test(f.rel)));
if (files.length === 0 || files.length > MAX_ENTRIES) throw new Error(`Invalid entry count: ${files.length}`);

const seenLower = new Set();
let expandedTotal = 0;
for (const f of files) {
  const lower = f.rel.toLowerCase();
  if (seenLower.has(lower)) throw new Error(`Case-colliding archive path: ${f.rel}`);
  seenLower.add(lower);
  expandedTotal += f.data.length;
  if (f.data.length > MAX_ARCHIVE_BYTES) throw new Error(`File exceeds 16 MiB: ${f.rel}`);
}
if (expandedTotal > MAX_EXPANDED_BYTES) throw new Error(`Expanded size exceeds 48 MiB: ${expandedTotal}`);

const manifestFile = files.find(f => f.rel === "manifest.json");
if (!manifestFile) throw new Error("dist/manifest.json is missing.");
if (manifestFile.data.length > MAX_MANIFEST_BYTES) throw new Error("manifest.json exceeds 32 KiB.");
const manifest = JSON.parse(manifestFile.data.toString("utf8"));

if (manifest.apiVersion !== 1) throw new Error(`Expected apiVersion 1, got ${manifest.apiVersion}`);
if (typeof manifest.id !== "string" || !ID_RE.test(manifest.id) || manifest.id.length > 80) {
  throw new Error(`Invalid manifest id: ${manifest.id}`);
}
if (!SEMVER_RE.test(manifest.version)) throw new Error(`Invalid manifest version: ${manifest.version}`);
if (!SEMVER_RE.test(manifest.minAppVersion)) throw new Error(`Invalid manifest minAppVersion: ${manifest.minAppVersion}`);
for (const key of ["main", "backend", "styles"]) {
  if (manifest[key] === undefined) continue;
  const entry = files.find(f => f.rel === manifest[key]);
  if (!entry || entry.data.length === 0) throw new Error(`Declared entry missing or empty: ${manifest[key]}`);
}

const zipBuf = buildZip(files);
if (zipBuf.length > MAX_ARCHIVE_BYTES) throw new Error(`ZIP exceeds 16 MiB: ${zipBuf.length}`);
fs.mkdirSync(releaseDir, { recursive: true });
const zipName = `${manifest.id}-${manifest.version}.zip`;
const zipPath = path.join(releaseDir, zipName);
fs.writeFileSync(zipPath, zipBuf);

console.log(`[pack-release] Created ${zipPath}`);
console.log(`[pack-release] Entries (${files.length}): ${files.map(f => `${f.rel} (${f.data.length} B)`).join(", ")}`);
console.log(`[pack-release] Expanded: ${expandedTotal} B | Compressed ZIP: ${zipBuf.length} B`);
