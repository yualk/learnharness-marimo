// Durable visualizer store, file-backed activation/revision claims, and venv environment pointer.
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Type } from "typebox";
import { Check } from "typebox/value";
import {
  DEFAULT_SETTINGS, VISUALIZER_STORE_VERSION, VisualizerRecordSchema,
  errnoCode, isNumber, isValidRouteSlug, isValidVisualizerId, normalizePackageList,
  parseSettings, parseSettingsPatch, slugifyTitle, stripBom,
  type PluginSettings, type VisualizerRecord, type VisualizerWithSource,
} from "./contract.ts";

/* 1. Atomic file writes & venv environment pointer. */
const GENERATION_RE = /^\.venv-g-[a-f0-9]{24}$/;
const PKG_RE = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const ALLOWED_ENV = /^(?:PATH|PATHEXT|SYSTEMROOT|COMSPEC|SYSTEMDRIVE|WINDIR|HOMEDRIVE|HOMEPATH|USERPROFILE|HOME|APPDATA|LOCALAPPDATA|TMP|TEMP|TMPDIR|LANG|LANGUAGE|LC_\w+|TZ|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|SSL_CERT_FILE|SSL_CERT_DIR|PIP_CERT|REQUESTS_CA_BUNDLE|MPLCONFIGDIR|XDG_CACHE_DIR|XDG_CONFIG_HOME|UV_CACHE_DIR|PIP_CACHE_DIR|UV_OFFLINE|UV_PYTHON_INSTALL_DIR|UV_PYTHON_DOWNLOADS|PIP_NO_INDEX)$/i;

export type EnvPointer =
  | { active: string; pending?: undefined; packages?: undefined }
  | { active: string; pending: string; packages: string[] };

const EnvPointerSchema = Type.Union([
  Type.Object({ active: Type.String() }, { additionalProperties: false }),
  Type.Object({ active: Type.String(), pending: Type.String(), packages: Type.Array(Type.String(), { minItems: 1, maxItems: 8 }) }, { additionalProperties: false }),
]);

function validEnv<T>(raw: T): raw is Extract<T, EnvPointer> {
  if (!Check(EnvPointerSchema, raw)) return false;
  if (raw.active !== ".venv" && !GENERATION_RE.test(raw.active)) return false;
  return !("pending" in raw) || (GENERATION_RE.test(raw.pending) && raw.pending !== raw.active && raw.packages.every(k => PKG_RE.test(k)));
}

/** Windows scanners can briefly lock a destination. Never unlink it as a fallback. */
export function renameWithRetry(
  from: string,
  to: string,
  platform = process.platform,
  rename: (a: string, b: string) => void = fs.renameSync,
  wait: (ms: number) => void = ms => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); },
) {
  for (let i = 0; ; i++) {
    try { return rename(from, to); }
    catch (cause) {
      const code = errnoCode(cause) ?? "";
      if (platform !== "win32" || i >= 3 || !["EPERM", "EACCES", "EBUSY"].includes(code)) throw cause;
      wait(5 << i);
    }
  }
}

function rollback(file: string) {
  try { fs.rmSync(file, { force: true }); }
  catch (cause) { console.warn("Could not remove uncommitted file", file, cause); }
}

function writeAtomic(file: string, content: string, mode?: number) {
  const tmp = join(dirname(file), `.tmp-${randomUUID()}`);
  try {
    fs.writeFileSync(tmp, content, mode === undefined ? { flag: "wx", flush: true } : { flag: "wx", mode, flush: true });
    renameWithRetry(tmp, file);
  } catch (cause) {
    rollback(tmp);
    throw cause;
  }
}

export function readEnvPointer(dir: string): EnvPointer {
  const file = join(dir, ".lh-env.json");
  let st: fs.Stats;
  try { st = fs.lstatSync(file); }
  catch (cause) {
    if (errnoCode(cause) === "ENOENT") return { active: ".venv" };
    throw cause;
  }
  if (!st.isFile() || st.size > 2048) throw new Error("Invalid marimo environment pointer");
  const parsed: EnvPointer | null = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!validEnv(parsed)) throw new Error("Invalid marimo environment pointer");
  return parsed;
}

export function writeEnvPointer(dir: string, value: EnvPointer) {
  if (!validEnv(value)) throw new Error("Invalid marimo environment pointer");
  writeAtomic(join(dir, ".lh-env.json"), JSON.stringify(value), 0o600);
}

export function envPython(dir: string, name: string) {
  return join(dir, name, process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
}

export function childEnvironment(base: NodeJS.ProcessEnv, installer = false): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(base).filter(([key, val]) => {
    if (!val) return false;
    if (ALLOWED_ENV.test(key)) return true;
    if (!installer) return false;
    if (/^NO_PROXY$/i.test(key)) return true;
    if (!/^(?:HTTPS?_PROXY|PIP_PROXY)$/i.test(key)) return false;
    try {
      const url = new URL(val);
      return ["http:", "https:"].includes(url.protocol) && !url.password && !url.username;
    } catch { return false; }
  }));
}

/* 2. Cross-process writer locks, activation claims, and revision leases. */
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const CREATION_RE = /^[1-9]\d{12}$/;
const UNKNOWN_STATE = "Could not verify activation process state. Stop all notebook hosts or restart the computer before reopening.";
const ORPHAN_MSG = "A live orphaned Python or installer process may still be using this store. Stop it before reopening LearnHarness.";

type HostStamp = { machine: string; boot: string | null };
type Role = "server" | "installer";
type Slot =
  | { state: "none" | "launching"; generation: number }
  | { state: "running"; generation: number; pid: number; createdAt?: string | undefined };
type HostRecord = HostStamp & {
  version: 2;
  owner: number;
  createdAt?: string | undefined;
  server: Slot;
  installer: Slot;
};
type SpawnReceipt = ((pid?: number) => void) & { clear(): void };
export type ActivationLease = (() => void) & { beforeSpawn(role?: Role): SpawnReceipt; verifyChildren(): void };
type ProcessState = "dead" | "live" | "unknown";
type Inspection = "clear" | "orphan" | "unknown";
type Probe = { stamp: HostStamp; createdAt(pid: number): string | undefined; state(pid: number): ProcessState; inspect(root: string): Inspection };

const HostStampSchema = Type.Object({ machine: Type.String(), boot: Type.Union([Type.String(), Type.Null()]) });
const SlotSchema = Type.Union([
  Type.Object({ state: Type.Union([Type.Literal("none"), Type.Literal("launching")]), generation: Type.Integer({ minimum: 0 }) }, { additionalProperties: false }),
  Type.Object({ state: Type.Literal("running"), generation: Type.Integer({ minimum: 0 }), pid: Type.Integer({ minimum: 1, maximum: 0x7fffffff }), createdAt: Type.Optional(Type.String()) }, { additionalProperties: false }),
]);
const V1RecordSchema = Type.Object({
  machine: Type.String(), boot: Type.Union([Type.String(), Type.Null()]), version: Type.Literal(1),
  owner: Type.Integer({ minimum: 1 }),
  child: Type.Union([Type.Literal("none"), Type.Literal("launching"), Type.Integer({ minimum: 1, maximum: 0x7fffffff })]),
}, { additionalProperties: false });
const V2RecordSchema = Type.Object({
  machine: Type.String(), boot: Type.Union([Type.String(), Type.Null()]), version: Type.Literal(2),
  owner: Type.Integer({ minimum: 1 }), createdAt: Type.Optional(Type.String()), server: SlotSchema, installer: SlotSchema,
}, { additionalProperties: false });
const WinProcessRowsSchema = Type.Array(Type.Object({
  ProcessId: Type.Integer(), Name: Type.String(),
  CommandLine: Type.Union([Type.String(), Type.Null()]), ExecutablePath: Type.Union([Type.String(), Type.Null()]),
}));

export const system32 = join(process.env.SystemRoot || "C:\\Windows", "System32");
const powershell = join(system32, "WindowsPowerShell", "v1.0", "powershell.exe");
const probeOptions = {
  encoding: "utf8", windowsHide: true, timeout: 8000, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
} satisfies ExecFileSyncOptionsWithStringEncoding;

function claimDir(root: string) {
  const dir = join(root, ".visualizer-claims");
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.lstatSync(dir).isDirectory()) throw new Error("Unsafe visualizer claims directory");
  return dir;
}

function stale(dir: string, name: string, pid: string) {
  if (processState(Number(pid)) !== "dead") return false;
  fs.rmSync(join(dir, name), { force: true });
  return true;
}

export function writer<T>(root: string, operation: () => T): T {
  const dir = claimDir(root), me = `w-${process.pid}-${randomUUID()}`, file = join(dir, me);
  fs.closeSync(fs.openSync(file, "wx", 0o600));
  try {
    for (const other of fs.readdirSync(dir)) {
      if (other === me || !other.startsWith("w-")) continue;
      const m = /^w-([1-9]\d*)-[0-9a-f-]{36}$/.exec(other);
      if (!m || !stale(dir, other, m[1]!)) throw new Error("Visualizer store busy; retry the change");
    }
    return operation();
  } finally { fs.rmSync(file, { force: true }); }
}

let bootStamp: HostStamp | undefined;
function localHost(): HostStamp {
  if (bootStamp) return bootStamp;
  let boot: string | null = null;
  try {
    if (process.platform === "win32") {
      const key = "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Memory Management\\PrefetchParameters";
      const out = execFileSync(join(system32, "reg.exe"), ["query", key, "/v", "BootId"], { encoding: "utf8", timeout: 2500, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
      const val = /^\s*BootId\s+REG_DWORD\s+(0x[0-9a-f]+)\s*$/im.exec(out);
      if (val) boot = `win:${Number(val[1])}`;
    } else {
      const val = process.platform === "linux" ? fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim()
        : process.platform === "darwin" ? execFileSync("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim() : "";
      if (UUID_RE.test(val)) boot = `${process.platform}:${val.toLowerCase()}`;
    }
  } catch { /* missing OS signal never proves reboot */ }
  return bootStamp = { machine: `${process.platform}:${hostname()}`, boot };
}

function validBoot(boot: string | null): boolean {
  if (boot === null || /^win:(0|[1-9]\d{0,9})$/.test(boot)) return true;
  const parts = boot.split(":");
  return parts.length === 2 && (parts[0] === "linux" || parts[0] === "darwin") && UUID_RE.test(parts[1] ?? "");
}

function validStamp<T>(v: T): v is Extract<T, HostStamp> {
  return Check(HostStampSchema, v) && validBoot(v.boot);
}

function rebooted(a: HostStamp, b: HostStamp) {
  if (a.machine !== b.machine || !a.boot || !b.boot || a.boot.split(":")[0] !== b.boot.split(":")[0]) return false;
  return a.boot.startsWith("win:") ? Number(b.boot.slice(4)) > Number(a.boot.slice(4)) : a.boot !== b.boot;
}

function readRecordText(file: string): string | null {
  const st = fs.lstatSync(file);
  if (!st.isFile() || st.size > 2048) throw new Error("Invalid activation claim; refusing to recover");
  return st.size ? fs.readFileSync(file, "utf8") : null;
}

let ownerCreation: string | undefined;
const validCreation = (v: string | undefined) => v === undefined || CREATION_RE.test(v);

function creation(pid: number): string | undefined {
  if (pid === process.pid && ownerCreation) return ownerCreation;
  try {
    const val = process.platform === "win32"
      ? execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-Command",
          `[DateTimeOffset]::new([System.Diagnostics.Process]::GetProcessById(${pid}).StartTime).ToUnixTimeMilliseconds()`], probeOptions).trim()
      : String(Date.parse(execFileSync("/bin/ps", ["-p", String(pid), "-o", "lstart="], { ...probeOptions, env: { LC_ALL: "C", TZ: "UTC" } }).trim() + " UTC"));
    if (!validCreation(val)) return undefined;
    if (pid === process.pid) ownerCreation = val;
    return val;
  } catch { return undefined; }
}

export function processState(pid: number): ProcessState {
  try { process.kill(pid, 0); return "live"; }
  catch (cause) { return errnoCode(cause) === "ESRCH" ? "dead" : "unknown"; }
}

function inspect(root: string, attempt = 0): Inspection {
  if (process.platform === "win32") {
    const output = execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-Command",
      "$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$rows=@(Get-CimInstance Win32_Process -Property ProcessId,Name,CommandLine,ExecutablePath|Select-Object ProcessId,Name,CommandLine,ExecutablePath);ConvertTo-Json -InputObject $rows -Compress"], probeOptions);
    const parsed: { ProcessId: number; Name: string; CommandLine: string | null; ExecutablePath: string | null }[] | null = JSON.parse(output);
    if (!Check(WinProcessRowsSchema, parsed) || !parsed.some(row => row.ProcessId === process.pid)) return "unknown";
    const needle = root.replaceAll("/", "\\").toLowerCase();
    let ambiguous = false;
    for (const row of parsed) {
      for (const field of [row.CommandLine, row.ExecutablePath]) {
        if (field !== null && field.replaceAll("/", "\\").toLowerCase().includes(needle)) return "orphan";
      }
      if (!row.CommandLine && /^(pythonw?[\d.]*|uv|py|pip[\d.]*)\.exe$/i.test(row.Name) && processState(row.ProcessId) === "live") ambiguous = true;
    }
    return ambiguous ? (attempt === 0 ? inspect(root, 1) : "unknown") : "clear";
  }
  const output = execFileSync("/bin/ps", ["-eo", "pid=,args=", "-ww"], probeOptions);
  let self = false;
  for (const line of output.trimEnd().split("\n")) {
    const row = /^\s*(\d+)\s+(.+)$/.exec(line);
    if (!row) return "unknown";
    if (Number(row[1]) === process.pid) self = true;
    if (row[2]!.includes(root)) return "orphan";
  }
  return self ? "clear" : "unknown";
}

function parseRecordText(rawText: string, owner: number): HostRecord | undefined {
  const parsed = JSON.parse(rawText);
  if (Check(V1RecordSchema, parsed) && parsed.owner === owner && validBoot(parsed.boot)) {
    const server: Slot = isNumber(parsed.child) ? { state: "running", pid: parsed.child, generation: 0 } : { state: parsed.child, generation: 0 };
    return { machine: parsed.machine, boot: parsed.boot, version: 2, owner, installer: { state: "none", generation: 0 }, server };
  }
  const slotOk = (s: Slot) => s.state !== "running" || validCreation(s.createdAt);
  if (Check(V2RecordSchema, parsed) && parsed.owner === owner && validBoot(parsed.boot) &&
      validCreation(parsed.createdAt) && slotOk(parsed.server) && slotOk(parsed.installer)) {
    return parsed;
  }
  return undefined;
}

function requireDead(state: ProcessState, current: string | undefined, createdAt: string | undefined, msg: string) {
  if (state === "dead") return;
  if (state !== "live") throw new Error(UNKNOWN_STATE);
  if (createdAt) {
    if (!current || !validCreation(current)) throw new Error(UNKNOWN_STATE);
    if (current !== createdAt) return;
  }
  throw new Error(msg);
}

function verifyChildren(root: string, record: HostRecord, probe: Probe) {
  for (const slot of [record.server, record.installer]) {
    if (slot.state === "running") {
      const state = probe.state(slot.pid);
      requireDead(state, state === "live" && slot.createdAt ? probe.createdAt(slot.pid) : undefined, slot.createdAt, ORPHAN_MSG);
    }
  }
  let result: Inspection;
  try { result = probe.inspect(fs.realpathSync.native(root)); }
  catch { throw new Error(UNKNOWN_STATE); }
  if (result === "orphan") throw new Error(ORPHAN_MSG);
  if (result !== "clear") throw new Error(UNKNOWN_STATE);
}

export function activation(root: string, probe: Probe = { stamp: localHost(), state: processState, createdAt: creation, inspect }): ActivationLease {
  const dir = claimDir(root), stamp = probe.stamp;
  for (const name of fs.readdirSync(dir).filter(n => n.startsWith("host-"))) {
    const match = /^host-([1-9]\d*)-(.+)$/.exec(name);
    const pid = Number(match?.[1]);
    if (!match || !UUID_RE.test(match[2]!) || !Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) {
      throw new Error("Invalid activation claim: stop all notebook hosts before manual recovery.");
    }
    const state = probe.state(pid);
    const current = state === "live" ? probe.createdAt(pid) : undefined;
    const file = join(dir, name), rawText = readRecordText(file), witness = join(dir, "seen-" + name);
    if (rawText === null) {
      if (!fs.existsSync(witness)) writeAtomic(witness, JSON.stringify(stamp), 0o600);
      const witnessText = readRecordText(witness);
      const observed: HostStamp | null = witnessText ? JSON.parse(witnessText) : null;
      if (!validStamp(observed) || !rebooted(observed, stamp)) throw new Error(UNKNOWN_STATE);
    } else {
      const previous = parseRecordText(rawText, pid);
      if (!previous || previous.machine !== stamp.machine) throw new Error("Invalid or foreign activation claim; refusing recovery.");
      if (!rebooted(previous, stamp)) {
        requireDead(state, current, previous.createdAt, "Another plugin activation is live. Close the other LearnHarness instance before reopening.");
        if (previous.server.state !== "none" || previous.installer.state !== "none") verifyChildren(root, previous, probe);
      }
    }
    fs.unlinkSync(file);
    fs.rmSync(witness, { force: true });
  }
  const file = join(dir, `host-${process.pid}-${randomUUID()}`);
  const record: HostRecord = {
    ...stamp, version: 2, owner: process.pid, createdAt: probe.createdAt(process.pid),
    server: { state: "none", generation: 0 }, installer: { state: "none", generation: 0 },
  };
  writeAtomic(file, JSON.stringify(record), 0o600);
  let released = false;
  const release = () => { if (!released) { fs.rmSync(file, { force: true }); released = true; } };
  return Object.assign(release, {
    verifyChildren() { verifyChildren(root, record, probe); },
    beforeSpawn(role: Role = "server") {
      if (released) throw new Error("Visualizer activation already closed");
      const generation = record[role].generation + 1;
      record[role] = { state: "launching", generation };
      writeAtomic(file, JSON.stringify(record), 0o600);
      const spawned = (pid?: number) => {
        if (!released && pid && record[role].generation === generation && record[role].state === "launching") {
          record[role] = { state: "running", generation, pid, createdAt: probe.createdAt(pid) };
          writeAtomic(file, JSON.stringify(record), 0o600);
        }
      };
      return Object.assign(spawned, {
        clear() {
          if (released || record[role].generation !== generation) return;
          record[role] = { state: "none", generation };
          writeAtomic(file, JSON.stringify(record), 0o600);
        },
      });
    },
  });
}

function lease(root: string, id: string, revision: number) {
  const file = join(claimDir(root), `r-${id}-${revision}-${process.pid}-${randomUUID()}`);
  fs.closeSync(fs.openSync(file, "wx", 0o600));
  return () => fs.rmSync(file, { force: true });
}

function liveLeases(root: string) {
  const dir = claimDir(root), found = new Set<string>();
  for (const name of fs.readdirSync(dir)) {
    if (!name.startsWith("r-")) continue;
    const m = /^r-([a-z0-9][a-z0-9-]{2,63})-([1-9]\d*)-([1-9]\d*)-[0-9a-f-]{36}$/.exec(name);
    if (!m) throw new Error("Invalid lease record; refusing notebook cleanup");
    if (!stale(dir, name, m[3]!)) found.add(`${m[1]}:${m[2]}`);
  }
  return found;
}

/* 3. Visualizer metadata & notebook source store. */
type Draft = Pick<VisualizerWithSource, "title" | "summary" | "code" | "packages" | "sessionId"> & {
  forkOf?: { id: string; revision: number } | undefined;
};
type RestoreRecord = Pick<VisualizerWithSource, "id" | "revision" | "slug" | "title" | "summary" | "packages" | "sessionId" | "routeSlug" | "file" | "code">;

const MAX_DELETED_IDS = 256;
const StoreIndexSchema = Type.Object({
  version: Type.Literal(VISUALIZER_STORE_VERSION),
  items: Type.Array(VisualizerRecordSchema),
  deletedIds: Type.Optional(Type.Array(Type.String())),
});
const RawSettingsRevSchema = Type.Object({ revision: Type.Number() });

interface StoreIndex { version: number; items: VisualizerRecord[]; deletedIds?: string[] }
interface ParsedIndex { items: VisualizerRecord[]; deletedIds: string[] }

function checkProvenance({ id, sessionId, forkOf }: VisualizerRecord) {
  if (forkOf !== undefined && (sessionId !== null || !isValidVisualizerId(forkOf.id) || forkOf.id === id ||
      !Number.isSafeInteger(forkOf.revision) || forkOf.revision < 1)) {
    throw new Error("Invalid learner fork provenance");
  }
}

export class Store {
  private readonly settingsFile: string;
  private readonly indexFile: string;
  readonly notebooks: string;

  constructor(private readonly dataDirectory: string) {
    this.settingsFile = join(dataDirectory, "settings.json");
    this.indexFile = join(dataDirectory, "visualizers.json");
    this.notebooks = resolve(dataDirectory, "notebooks");
    fs.mkdirSync(this.notebooks, { recursive: true });
    this.checkDirectory();
  }

  private checkDirectory() {
    if (!fs.lstatSync(this.notebooks).isDirectory()) throw new Error("Unsafe notebooks directory");
  }

  private notebookPath(file: string) {
    this.checkDirectory();
    const full = resolve(this.notebooks, file);
    if (!file.endsWith(".py") || !isValidRouteSlug(file.slice(0, -3)) || dirname(full) !== this.notebooks ||
        fs.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error("Unsafe notebook path");
    }
    return full;
  }

  loadSettings(): PluginSettings {
    if (!fs.existsSync(this.settingsFile)) return { ...DEFAULT_SETTINGS };
    const raw: PluginSettings | null = JSON.parse(stripBom(fs.readFileSync(this.settingsFile, "utf8")));
    const settings = parseSettings(raw);
    parseSettingsPatch(raw);
    if (!Check(RawSettingsRevSchema, raw) || raw.revision !== settings.revision) throw new Error("Invalid settings revision");
    return settings;
  }

  saveSettings<T>(patch: T): PluginSettings {
    return writer(this.dataDirectory, () => {
      const previous = this.loadSettings();
      const next: PluginSettings = { ...previous, ...parseSettingsPatch(patch), revision: previous.revision + 1 };
      writeAtomic(this.settingsFile, JSON.stringify(next, null, 2));
      return next;
    });
  }

  private readIndex(): ParsedIndex {
    if (!fs.existsSync(this.indexFile)) return { items: [], deletedIds: [] };
    const parsed: StoreIndex | null = JSON.parse(stripBom(fs.readFileSync(this.indexFile, "utf8")));
    if (!Check(StoreIndexSchema, parsed)) throw new Error("Invalid or unsupported visualizer store");
    const ids = new Set<string>();
    for (const item of parsed.items) {
      if (!isValidVisualizerId(item.id) || ids.has(item.id) ||
          !isValidRouteSlug(item.routeSlug) || item.routeSlug !== `${item.slug}-${item.id}-v${item.revision}` ||
          item.file !== `${item.routeSlug}.py`) {
        throw new Error("Invalid visualizer record or unsafe notebook path");
      }
      checkProvenance(item);
      normalizePackageList(item.packages);
      ids.add(item.id);
    }
    const deletedIds: string[] = [];
    if (parsed.deletedIds !== undefined) {
      const seen = new Set<string>();
      for (const rawId of parsed.deletedIds) {
        if (!isValidVisualizerId(rawId)) throw new Error("Invalid or unsupported visualizer store");
        if (!seen.has(rawId) && !ids.has(rawId)) { seen.add(rawId); deletedIds.push(rawId); }
      }
    }
    return { items: parsed.items, deletedIds: deletedIds.slice(-MAX_DELETED_IDS) };
  }

  private writeIndex(items: VisualizerRecord[], deletedIds: string[]) {
    const cleanDeleted = deletedIds.slice(-MAX_DELETED_IDS);
    const payload: StoreIndex = cleanDeleted.length
      ? { version: VISUALIZER_STORE_VERSION, items, deletedIds: cleanDeleted }
      : { version: VISUALIZER_STORE_VERSION, items };
    writeAtomic(this.indexFile, JSON.stringify(payload, null, 2));
  }

  listVisualizers(): VisualizerRecord[] { return this.readIndex().items; }
  listDeletedIds(): string[] { return this.readIndex().deletedIds; }
  isDeleted(id: string): boolean { return isValidVisualizerId(id) && this.readIndex().deletedIds.includes(id); }

  getVisualizer(id: string, items = this.listVisualizers()): VisualizerRecord {
    if (!isValidVisualizerId(id)) throw new Error("Invalid visualizer ID");
    const item = items.find(record => record.id === id);
    if (!item) throw new Error(`Visualizer not found: ${id}`);
    return item;
  }

  getVisualizerWithSource(id: string): VisualizerWithSource {
    const item = this.getVisualizer(id);
    return { ...item, code: fs.readFileSync(this.notebookPath(item.file), "utf8") };
  }

  readRevisionSource(id: string, revision: number) {
    const item = this.getVisualizer(id);
    if (!Number.isSafeInteger(revision) || revision < 1 || revision > item.revision) {
      throw new Error("Invalid or uncommitted notebook revision");
    }
    const routeSlug = `${item.slug}-${id}-v${revision}`;
    const file = `${routeSlug}.py`;
    try { return { id, revision, routeSlug, file, code: fs.readFileSync(this.notebookPath(file), "utf8") }; }
    catch (cause) {
      if (errnoCode(cause) === "ENOENT") throw new Error("Notebook revision is no longer available");
      throw cause;
    }
  }

  acquireActivationLease(): ActivationLease { return writer(this.dataDirectory, () => activation(this.dataDirectory)); }
  leaseRevision(id: string, revision: number): () => void {
    return writer(this.dataDirectory, () => { this.readRevisionSource(id, revision); return lease(this.dataDirectory, id, revision); });
  }

  private checkBase(current: VisualizerRecord, expected?: number) {
    if (expected !== undefined && expected !== current.revision) {
      throw new Error(`Visualizer changed: expected revision ${expected}, found ${current.revision}. Read the latest revision and retry.`);
    }
  }

  createVisualizer(draft: Draft) {
    return writer(this.dataDirectory, () => {
      const { items, deletedIds } = this.readIndex();
      return this.persist(items, deletedIds, draft);
    });
  }

  updateVisualizer(id: string, patch: Partial<Omit<Draft, "sessionId" | "forkOf">> & { code: string }, expectedRevision?: number) {
    return writer(this.dataDirectory, () => {
      const { items, deletedIds } = this.readIndex();
      const old = this.getVisualizer(id, items);
      this.checkBase(old, expectedRevision);
      return this.persist(items, deletedIds, { ...old, ...patch, sessionId: old.sessionId, forkOf: old.forkOf }, old);
    });
  }

  restoreVisualizer(restored: RestoreRecord): VisualizerRecord {
    return writer(this.dataDirectory, () => {
      const { items, deletedIds } = this.readIndex();
      if (!isValidVisualizerId(restored.id) || !Number.isSafeInteger(restored.revision) || restored.revision < 1 ||
          !restored.slug || !isValidRouteSlug(restored.routeSlug) ||
          restored.routeSlug !== `${restored.slug}-${restored.id}-v${restored.revision}` ||
          restored.file !== `${restored.routeSlug}.py`) {
        throw new Error("Invalid visualizer record or unsafe notebook path");
      }
      if (deletedIds.includes(restored.id)) throw new Error(`Visualizer was explicitly deleted: ${restored.id}`);
      const existing = items.find(item => item.id === restored.id);
      if (existing && existing.slug !== restored.slug) throw new Error("Restored visualizer slug does not match existing record");
      const file = this.notebookPath(restored.file);
      const now = new Date().toISOString();
      const record: VisualizerRecord = {
        id: restored.id, revision: restored.revision, slug: restored.slug, title: restored.title, summary: restored.summary,
        sessionId: restored.sessionId, packages: normalizePackageList(restored.packages), routeSlug: restored.routeSlug,
        file: restored.file, createdAt: existing?.createdAt ?? now, updatedAt: now,
      };
      writeAtomic(file, stripBom(restored.code));
      if (existing && existing.revision >= record.revision) return existing;
      try { this.writeIndex([record, ...items.filter(item => item !== existing)], deletedIds); }
      catch (cause) { rollback(file); throw cause; }
      return record;
    });
  }

  pruneRevisions(options: { keep: number; quiescent: boolean }) {
    if (!options.quiescent) throw new Error("Stop notebook sessions before pruning revisions");
    if (!Number.isSafeInteger(options.keep) || options.keep < 1) throw new Error("Keep at least one revision");
    return writer(this.dataDirectory, () => {
      const heads = new Map(this.listVisualizers().map(item => [item.id, item]));
      const pinned = liveLeases(this.dataDirectory);
      const result = { removed: 0, retained: 0, errors: 0 };
      this.checkDirectory();
      for (const file of fs.readdirSync(this.notebooks)) {
        const match = /^(.+)-([a-f0-9]{16})-v([1-9]\d*)\.py$/.exec(file);
        const head = match && heads.get(match[2]!);
        if (!match || !head || head.slug !== match[1]) continue;
        const rev = Number(match[3]);
        if (!Number.isSafeInteger(rev)) continue;
        if ((rev <= head.revision && rev > head.revision - options.keep) || pinned.has(`${head.id}:${rev}`)) { result.retained++; continue; }
        try { fs.unlinkSync(this.notebookPath(file)); result.removed++; }
        catch { result.errors++; }
      }
      return result;
    });
  }

  private persist(items: VisualizerRecord[], deletedIds: string[], draft: Draft, old?: VisualizerRecord) {
    const id = old?.id ?? randomUUID().replaceAll("-", "").slice(0, 16);
    const revision = (old?.revision ?? 0) + 1;
    const slug = old?.slug ?? slugifyTitle(draft.title);
    const routeSlug = `${slug}-${id}-v${revision}`;
    const now = new Date().toISOString();
    const record: VisualizerRecord = {
      id, revision, slug, title: draft.title, summary: draft.summary, sessionId: draft.sessionId,
      packages: normalizePackageList(draft.packages), routeSlug, file: `${routeSlug}.py`,
      createdAt: old?.createdAt ?? now, updatedAt: now,
    };
    if (draft.forkOf !== undefined) record.forkOf = draft.forkOf;
    checkProvenance(record);
    if (!old && record.forkOf) {
      const base = this.getVisualizer(record.forkOf.id, items);
      if (base.forkOf || base.revision < record.forkOf.revision) throw new Error("Invalid learner fork base");
    }
    const file = this.notebookPath(record.file);
    writeAtomic(file, stripBom(draft.code));
    try { this.writeIndex([record, ...items.filter(item => item !== old)], deletedIds.filter(deleted => deleted !== id)); }
    catch (cause) { rollback(file); throw cause; }
    return record;
  }

  deleteVisualizer(id: string, expectedRevision?: number) {
    return writer(this.dataDirectory, () => {
      const { items, deletedIds } = this.readIndex();
      const item = this.getVisualizer(id, items);
      this.checkBase(item, expectedRevision);
      if ([...liveLeases(this.dataDirectory)].some(key => key.startsWith(`${id}:`))) {
        throw new Error("Notebook has active revision leases; try again after the sessions close");
      }
      this.checkDirectory();
      const prefix = `${item.slug}-${id}-v`;
      const paths = fs.readdirSync(this.notebooks)
        .filter(file => file.startsWith(prefix) && /^[1-9]\d*\.py$/.test(file.slice(prefix.length)))
        .map(file => this.notebookPath(file));
      this.writeIndex(items.filter(record => record !== item), [...deletedIds.filter(existing => existing !== id), id]);
      let errors = 0;
      for (const file of paths) {
        try { fs.unlinkSync(file); }
        catch (cause) {
          if (errnoCode(cause) !== "ENOENT") { errors++; console.warn("Could not remove notebook revision", file, cause); }
        }
      }
      return { errors };
    });
  }
}
