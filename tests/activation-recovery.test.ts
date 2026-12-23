import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Store } from "../src/store.ts";
import { writer } from "../src/storage/claims.ts";

function setup(t: TestContext) {
  const dir = fs.mkdtempSync(join(tmpdir(), "lh-activation-")), claims = join(dir, ".visualizer-claims");
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  return {dir, claims, store: new Store(dir)};
}
// Process exits without calling release/dispose. The test process is the live unowned PID
// sentinel for the "orphan" fixture; recovery must neither kill it nor claim its descendants.
function abandon(dir: string, state: "none" | "launching" | "orphan" | "dead-leader") {
  const args = process.execArgv.filter((v,i,all) =>
    ["--require","--import","--experimental-transform-types"].includes(v) || ["--require","--import"].includes(all[i-1] ?? ""));
  const code = `import { Store } from ${JSON.stringify(new URL("../src/store.ts",import.meta.url).href)};
    const lease = new Store(process.argv[1]).acquireActivationLease();
    if (process.argv[2] !== "none") {
      const spawned = lease.beforeSpawn();
      if (process.argv[2] !== "launching") spawned(process.argv[2] === "orphan" ? process.ppid : process.pid);
    }`;
  const child = spawnSync(process.execPath,[...args,"--input-type=module","-e",code,dir,state],
    { encoding:"utf8",timeout:10_000,windowsHide:true });
  assert.equal(child.status,0,String(child.error ?? child.stderr)); return child.pid!;
}
function claimFile(dir: string) {
  const matches=fs.readdirSync(dir).filter(n=>n.startsWith("host-"));
  assert.equal(matches.length,1); return join(dir,matches[0]!);
}
test("a crashed activation that never launched anything is reclaimed, but not during a live writer", t=>{
  const {dir,claims,store}=setup(t);
  const pid=abandon(dir,"none");
  const claim=claimFile(claims);
  assert.equal(JSON.parse(fs.readFileSync(claim,"utf8")).owner,pid);
  writer(dir,()=>assert.throws(()=>store.acquireActivationLease(),/store busy/));
  assert.ok(fs.existsSync(claim));
  const release=store.acquireActivationLease();
  assert.ok(!fs.existsSync(claim)); assert.throws(()=>store.acquireActivationLease(),/Another plugin activation/);
  release(); assert.throws(()=>release.beforeSpawn(),/closed/);
});
test("same-boot orphan, disappeared leader and spawn-intent ambiguity all block takeover", t=>{
  for (const state of ["orphan","dead-leader","launching"] as const) {
    const {dir,claims,store}=setup(t); abandon(dir,state);
    const file=claimFile(claims), before=fs.readFileSync(file,"utf8");
    assert.throws(()=>store.acquireActivationLease(),/restart the computer/);
    assert.equal(fs.readFileSync(file,"utf8"),before);
  }
});
function syntheticPriorBoot(boot: string | null) {
  if (!boot) return null;
  return boot.startsWith("win:") ? Number(boot.slice(4)) > 0 ? "win:0" : null : boot.split(":")[0]+":"+randomUUID();
}
test("a verified change of OS boot identity permits takeover even after a launch", t=>{
  const {dir,claims,store}=setup(t); abandon(dir,"dead-leader");
  const file=claimFile(claims), rec=JSON.parse(fs.readFileSync(file,"utf8")), prior=syntheticPriorBoot(rec.boot);
  if (!prior) {t.skip("OS boot identity unavailable");return;}
  fs.writeFileSync(file,JSON.stringify({...rec,boot:prior}));
  const release=store.acquireActivationLease(); assert.ok(!fs.existsSync(file)); release();
});
test("legacy empty claim requires a witnessed reboot; unknown and foreign records stay closed",t=>{
  const {dir,claims,store}=setup(t); const pid=abandon(dir,"orphan"), file=claimFile(claims);
  const rec=JSON.parse(fs.readFileSync(file,"utf8"));
  for (const invalid of [{...rec,owner:pid+1,child:"none"},{...rec,version:2,child:"none"},
    {...rec,machine:"different-machine",child:"none"},{...rec,boot:null,child:"launching"}]) {
    fs.writeFileSync(file,JSON.stringify(invalid));
    assert.throws(()=>store.acquireActivationLease(),/Another plugin activation/);
    assert.ok(fs.existsSync(file));
  }
  fs.writeFileSync(file,"");
  assert.throws(()=>store.acquireActivationLease(),/restart the computer/);
  assert.throws(()=>store.acquireActivationLease(),/restart the computer/);
  const witness=join(claims,fs.readdirSync(claims).find(n=>n.startsWith("seen-host-"))!);
  const seen=JSON.parse(fs.readFileSync(witness,"utf8")), prior=syntheticPriorBoot(seen.boot);
  if (!prior) return;
  fs.writeFileSync(witness,JSON.stringify({...seen,boot:prior}));
  store.acquireActivationLease()(); assert.ok(!fs.existsSync(file)); assert.ok(!fs.existsSync(witness));
});
