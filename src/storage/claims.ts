import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { hostname } from "node:os";
import { execFileSync } from "node:child_process";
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
      const output = execFileSync(join(process.env.SystemRoot!, "System32", "reg.exe"), ["query", key, "/v", "BootId"],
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
type HostRecord = HostStamp & { version: 1; owner: number; child: "none" | "launching" | number };
export type ActivationLease = (() => void) & { beforeSpawn(): (pid?: number) => void };
function knownRecord(v: unknown, pid: number): v is HostRecord {
  return validStamp(v) && "version" in v && v.version === 1 && "owner" in v && v.owner === pid && "child" in v &&
    (v.child === "none" || v.child === "launching" || typeof v.child === "number" && Number.isSafeInteger(v.child) && v.child > 0);
}
function absent(pid: number) {
  try { process.kill(pid, 0); return false; }
  catch (e) { return (e as NodeJS.ErrnoException).code === "ESRCH"; }
}
// Called under writer(). Unique names prevent an old disposer from deleting a newer owner.
export function activation(root: string): ActivationLease {
  const dir = claimDir(root), stamp = localHost();
  for (const name of fs.readdirSync(dir).filter(n => n.startsWith("host-"))) {
    const match = /^host-([1-9]\d*)-(.+)$/.exec(name);
    const pid = Number(match?.[1]);
    if (!match || !uuid.test(match[2]!) || !Number.isSafeInteger(pid) || pid > 0x7fffffff)
      throw new Error("Invalid activation claim: stop all notebook hosts before manual recovery.");
    // Check ESRCH *before* reading intent. A live owner could record a launch and die between
    // two probes; using a pre-crash "none" snapshot after observing death would admit an orphan.
    const ownerGone = absent(pid);
    const file = join(dir,name), record = readRecord(file), witness = join(dir,"seen-" + name);
    let safe = false;
    if (knownRecord(record,pid)) {
      safe = rebooted(record,stamp) || (record.machine === stamp.machine && record.child === "none" && ownerGone);
    } else if (record === null) {
      // Empty records from v0.1 cannot distinguish an orphan. Witness a full reboot after discovery.
      if (!fs.existsSync(witness)) persistRecord(witness,stamp);
      const observed = readRecord(witness);
      safe = validStamp(observed) && rebooted(observed,stamp);
    }
    if (!safe) throw new Error("Another plugin activation may own this store. Close LearnHarness, restart the computer, and reopen. If the OS boot identity is unavailable, stop all notebook hosts before manual recovery.");
    fs.unlinkSync(file); fs.rmSync(witness,{force:true});
  }
  const file = join(dir, `host-${process.pid}-${randomUUID()}`);
  const record: HostRecord = { ...stamp, version: 1, owner: process.pid, child: "none" };
  persistRecord(file,record);
  let released = false;
  const release = () => { if (!released) { fs.rmSync(file,{force:true}); released=true; } };
  return Object.assign(release,{ beforeSpawn() {
    if (released) throw new Error("Visualizer activation already closed");
    // Persist intent BEFORE spawn. If the host dies before recording the PID, never infer no child.
    record.child = "launching"; persistRecord(file,record);
    return (pid?: number) => {
      if (!released && pid) { record.child=pid; persistRecord(file,record); }
    };
  } });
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
