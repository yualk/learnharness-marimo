import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { hostname } from "node:os";
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import { renameWithRetry } from "../runtime/environment.ts";

// Every process publishes its own unique local-filesystem writer claim before checking peers.
// A later writer observes the earlier claim until its transaction ends. Contention may reject both;
// retry in caller. Dead PIDs are recoverable without unlinking any *successor's* unique claim.
function claimDir(root: string) {
  const dir = join(root, ".visualizer-claims");
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.lstatSync(dir).isDirectory()) throw new Error("Unsafe visualizer claims directory");
  return dir;
}
function claim(dir: string, prefix: string) {
  const file = join(dir, prefix + process.pid + "-" + randomUUID());
  fs.closeSync(fs.openSync(file, "wx", 0o600));
  return () => fs.rmSync(file, { force: true });
}
function stale(dir: string, name: string, pid: string) {
  try { process.kill(Number(pid), 0); return false; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") return false; }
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
// Local, single-machine store only (not for network shares/containers with different PID namespaces).
// Never infer a reboot from wall-clock time or a closed port. The latter can precede bind or
// follow a dead runtime whose detached kernel, validator or installer is still alive.
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type HostStamp = { machine: string; boot: string | null };
let bootStamp: HostStamp | undefined;
function localHost(): HostStamp {
  if (bootStamp) return bootStamp;
  let boot: string | null = null;
  try {
    if (process.platform === "win32") {
      const key = "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Memory Management\\PrefetchParameters";
      const output = execFileSync(join(system32, "reg.exe"), ["query", key, "/v", "BootId"],
        { encoding: "utf8", timeout: 2500, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
      const value = /^\s*BootId\s+REG_DWORD\s+(0x[0-9a-f]+)\s*$/im.exec(output);
      if (value) boot = `win:${Number(value[1])}`;
    } else {
      const value = process.platform === "linux" ? fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim() :
        process.platform === "darwin" ? execFileSync("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"],
          { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim() : "";
      if (uuid.test(value)) boot = `${process.platform}:${value.toLowerCase()}`;
    }
  } catch { /* A missing OS signal never means the previous OS session has ended. */ }
  return bootStamp = { machine: `${process.platform}:${hostname()}`, boot };
}
function validStamp(v: unknown): v is HostStamp {
  if (!v || typeof v !== "object" || !("machine" in v) || typeof v.machine !== "string" || !("boot" in v)) return false;
  return v.boot === null || typeof v.boot === "string" &&
    (/^win:(0|[1-9]\d{0,9})$/.test(v.boot) || /^(linux|darwin):/.test(v.boot) && uuid.test(v.boot.split(":")[1] ?? "") && v.boot.split(":").length === 2);
}
function rebooted(a: HostStamp, b: HostStamp) {
  if (a.machine !== b.machine || !a.boot || !b.boot || a.boot.split(":")[0] !== b.boot.split(":")[0]) return false;
  // Windows BootId is a counter; reject reset/decrease rather than assuming it identifies a new boot.
  return a.boot.startsWith("win:") ? Number(b.boot.slice(4)) > Number(a.boot.slice(4)) : a.boot !== b.boot;
}
function readRecord(file: string): unknown {
  const st = fs.lstatSync(file);
  if (!st.isFile() || st.size > 2048) throw new Error("Invalid activation claim; refusing to recover");
  return st.size ? JSON.parse(fs.readFileSync(file,"utf8")) : null;
}
function persistRecord(file: string, value: HostStamp | HostRecord) {
  const tmp = join(file, "..", ".pending-" + randomUUID());
  try {
    fs.writeFileSync(tmp, JSON.stringify(value), { flag: "wx", mode: 0o600, flush: true });
    renameWithRetry(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
}
type Role = "server" | "installer";
type Slot = { generation: number } & ({ state: "none" | "launching" } |
  { state: "running"; pid: number; createdAt?: string });
type HostRecord = HostStamp & { version: 2; owner: number; createdAt?: string; server: Slot; installer: Slot };
type SpawnReceipt = ((pid?: number) => void) & { clear(): void };
export type ActivationLease = (() => void) & {
  beforeSpawn(role?: Role): SpawnReceipt;
  verifyChildren(): void;
};
export const system32 = join(process.env.SystemRoot || "C:\\Windows", "System32");
const powershell = join(system32, "WindowsPowerShell", "v1.0", "powershell.exe");
const probeOptions = { encoding: "utf8", windowsHide: true, timeout: 8000, maxBuffer: 8 * 1024 * 1024,
  stdio: ["ignore", "pipe", "ignore"] } satisfies ExecFileSyncOptionsWithStringEncoding;
type ProcessState = "dead" | "live" | "unknown";
type Inspection = "clear" | "orphan" | "unknown";
type Probe = {
  stamp: HostStamp;
  createdAt(pid: number): string | undefined;
  state(pid: number): ProcessState;
  inspect(root: string): Inspection;
};
let ownerCreation: string | undefined;
function creation(pid: number): string | undefined {
  if (pid === process.pid && ownerCreation) return ownerCreation;
  try {
    let value: string;
    if (process.platform === "win32") {
      value = execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-Command",
        `[DateTimeOffset]::new([System.Diagnostics.Process]::GetProcessById(${pid}).StartTime).ToUnixTimeMilliseconds()`],
        probeOptions).trim();
    } else {
      const start = execFileSync("/bin/ps", ["-p", String(pid), "-o", "lstart="],
        { ...probeOptions, env: { LC_ALL: "C", TZ: "UTC" } }).trim();
      value = String(Date.parse(start + " UTC"));
    }
    if (!validCreation(value)) return undefined;
    if (pid === process.pid) ownerCreation = value;
    return value;
  } catch { return undefined; }
}
export function processState(pid: number): ProcessState {
  try { process.kill(pid, 0); return "live"; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH" ? "dead" : "unknown"; }
}
function inspect(root: string, attempt = 0): Inspection {
  // Require a complete, parseable table including our own process. Never put
  // the search path on the inspector's command line or log process arguments.
  if (process.platform === "win32") {
    const output = execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-Command", `
      $ErrorActionPreference='Stop'
      [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
      $rows=@(Get-CimInstance Win32_Process -Property ProcessId,Name,CommandLine,ExecutablePath |
        Select-Object ProcessId,Name,CommandLine,ExecutablePath)
      ConvertTo-Json -InputObject $rows -Compress`], probeOptions);
    const rows: unknown = JSON.parse(output);
    if (!Array.isArray(rows) || !rows.some(row => row?.ProcessId === process.pid)) return "unknown";
    const needle = root.replaceAll("/", "\\").toLowerCase();
    let ambiguousLivePython = false;
    for (const row of rows) {
      if (!Number.isInteger(row?.ProcessId) || typeof row.Name !== "string") return "unknown";
      for (const field of [row.CommandLine, row.ExecutablePath]) {
        if (field === null) continue; // protected/exiting/other-user processes
        if (typeof field !== "string") return "unknown";
        if (field.replaceAll("/", "\\").toLowerCase().includes(needle)) return "orphan";
      }
      // On Windows, CommandLine is null for exiting zombies and elevated/other-user
      // processes we could not have spawned. Only fail closed if a same-user live
      // Python/installer process still lacks CommandLine on retry.
      if (!row.CommandLine && /^(pythonw?[\d.]*|uv|py|pip[\d.]*)\.exe$/i.test(row.Name)) {
        if (processState(row.ProcessId) === "live") ambiguousLivePython = true;
      }
    }
    if (ambiguousLivePython) return attempt === 0 ? inspect(root, 1) : "unknown";
    return "clear";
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

function validPid(pid: unknown): pid is number {
  return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 && pid <= 0x7fffffff;
}
function validCreation(value: unknown) {
  // Both probes emit canonical decimal Unix milliseconds, never ticks,
  // local date strings or partially parsed numbers.
  return value === undefined || typeof value === "string" && /^[1-9]\d{12}$/.test(value);
}
function validSlot(v: unknown): v is Slot {
  if (!v || typeof v !== "object" || !("generation" in v) || typeof v.generation !== "number" ||
      !Number.isSafeInteger(v.generation) || v.generation < 0 || !("state" in v)) return false;
  if (v.state === "running") return "pid" in v && validPid(v.pid) && validCreation("createdAt" in v ? v.createdAt : undefined);
  return (v.state === "none" || v.state === "launching") && !("pid" in v) && !("createdAt" in v);
}
function parseRecord(v: unknown, owner: number): HostRecord | undefined {
  if (!validStamp(v) || !("owner" in v) || v.owner !== owner || !("version" in v)) return;
  if (v.version === 1 && "child" in v && !("server" in v) && !("installer" in v)) {
    const child = v.child;
    if (child !== "none" && child !== "launching" && !validPid(child)) return;
    return { machine: v.machine, boot: v.boot, version: 2, owner, installer: { state: "none", generation: 0 },
      server: typeof child === "number" ? { state: "running", pid: child, generation: 0 } : { state: child, generation: 0 } };
  }
  if (v.version === 2 && !("child" in v) && "server" in v && validSlot(v.server) &&
      "installer" in v && validSlot(v.installer) && validCreation("createdAt" in v ? v.createdAt : undefined)) return v as HostRecord;
}
const unknownState = "Could not verify activation process state. Stop all notebook hosts or restart the computer before reopening.";
const orphan = "A live orphaned Python or installer process may still be using this store. Stop it before reopening LearnHarness.";
function requireDead(state: ProcessState, current: string | undefined, createdAt: string | undefined, message: string) {
  if (state === "dead") return;
  if (state !== "live") throw new Error(unknownState);
  if (createdAt) {
    if (!current || !validCreation(current)) throw new Error(unknownState);
    if (current !== createdAt) return;
  }
  throw new Error(message);
}
function verifyChildren(root: string, record: HostRecord, probe: Probe) {
  for (const slot of [record.server, record.installer]) {
    if (slot.state === "running") {
      const state = probe.state(slot.pid);
      requireDead(state, state === "live" && slot.createdAt ? probe.createdAt(slot.pid) : undefined, slot.createdAt, orphan);
    }
  }
  let result;
  try { result = probe.inspect(fs.realpathSync.native(root)); }
  catch { throw new Error(unknownState); }
  if (result === "orphan") throw new Error(orphan);
  if (result !== "clear") throw new Error(unknownState);
}

// Called under writer(). Unique names prevent an old disposer from deleting a newer owner.
export function activation(root: string, probe: Probe = { stamp: localHost(), state: processState, createdAt: creation, inspect }): ActivationLease {
  const dir = claimDir(root), stamp = probe.stamp;
  for (const name of fs.readdirSync(dir).filter(n => n.startsWith("host-"))) {
    const match = /^host-([1-9]\d*)-(.+)$/.exec(name);
    const pid = Number(match?.[1]);
    if (!match || !uuid.test(match[2]!) || !validPid(pid))
      throw new Error("Invalid activation claim: stop all notebook hosts before manual recovery.");
    // Probe before reading intent. A still-live owner could publish a new
    // launch and die between reading a stale "none" and checking its PID.
    const state = probe.state(pid);
    const current = state === "live" ? probe.createdAt(pid) : undefined;
    const file = join(dir,name), raw = readRecord(file), witness = join(dir,"seen-" + name);
    if (raw === null) {
      if (!fs.existsSync(witness)) persistRecord(witness, stamp);
      const observed = readRecord(witness);
      if (!validStamp(observed) || !rebooted(observed, stamp)) throw new Error(unknownState);
    } else {
      const previous = parseRecord(raw, pid);
      if (!previous || previous.machine !== stamp.machine) throw new Error("Invalid or foreign activation claim; refusing recovery.");
      if (!rebooted(previous, stamp)) {
        requireDead(state, current, previous.createdAt, "Another plugin activation is live. Close the other LearnHarness instance before reopening.");
        if (previous.server.state !== "none" || previous.installer.state !== "none") verifyChildren(root, previous, probe);
      }
    }
    fs.unlinkSync(file); fs.rmSync(witness,{force:true});
  }
  const file = join(dir, `host-${process.pid}-${randomUUID()}`);
  const record: HostRecord = { ...stamp, version: 2, owner: process.pid, createdAt: probe.createdAt(process.pid),
    server: { state: "none", generation: 0 }, installer: { state: "none", generation: 0 } };
  persistRecord(file, record);
  let released = false;
  const release = () => { if (!released) { fs.rmSync(file,{force:true}); released=true; } };
  return Object.assign(release, {
    verifyChildren() { verifyChildren(root, record, probe); },
    beforeSpawn(role: Role = "server") {
      if (released) throw new Error("Visualizer activation already closed");
      const generation = record[role].generation + 1;
      record[role] = { state: "launching", generation };
      persistRecord(file, record);
      const spawned = (pid?: number) => {
        if (!released && pid && record[role].generation === generation && record[role].state === "launching") {
          record[role] = { state: "running", generation, pid, createdAt: probe.createdAt(pid) };
          persistRecord(file, record);
        }
      };
      return Object.assign(spawned, { clear() {
        if (released || record[role].generation !== generation) return;
        record[role] = { state: "none", generation };
        persistRecord(file, record);
      } });
    },
  });
}
export function lease(root: string, id: string, revision: number) {
  return claim(claimDir(root), `r-${id}-${revision}-`);
}
export function liveLeases(root: string) {
  const dir = claimDir(root), found = new Set<string>();
  for (const name of fs.readdirSync(dir)) {
    if (!name.startsWith("r-")) continue;
    const m = /^r-([a-z0-9][a-z0-9-]{2,63})-([1-9]\d*)-([1-9]\d*)-[0-9a-f-]{36}$/.exec(name);
    if (!m) throw new Error("Invalid lease record; refusing notebook cleanup");
    if (!stale(dir, name, m[3]!)) found.add(`${m[1]}:${m[2]}`);
  }
  return found;
}
