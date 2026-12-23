import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";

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
// Called within writer(). Do not reclaim a prior activation by PID: its Python child may survive.
export function activation(root: string) {
  const dir = claimDir(root);
  if (fs.readdirSync(dir).some(name => name.startsWith("host-")))
    throw new Error("Another plugin activation owns this store. After a crash, stop all notebook hosts before clearing the stale host claim.");
  return claim(dir, "host-");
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
