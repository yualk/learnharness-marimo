import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Store } from "../src/store.ts";
import { activation, writer } from "../src/storage/claims.ts";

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
test("live child blocks takeover; dead leaders and launch intent require a clean OS scan", t=>{
  for (const state of ["orphan","dead-leader","launching"] as const) {
    const {dir,claims,store}=setup(t); abandon(dir,state);
    const file=claimFile(claims);
    if (state === "orphan") {
      assert.throws(()=>store.acquireActivationLease(),/live orphaned Python/);
      assert.ok(fs.existsSync(file));
    } else {
      store.acquireActivationLease()();
      assert.ok(!fs.existsSync(file));
    }
  }
});

test("a process referencing a staged environment blocks recovery even without a published child PID", async t=>{
  const {dir,store} = setup(t);
  abandon(dir,"launching");
  const child = spawn(process.execPath, ["-e","process.stdin.resume()",join(dir,".venv-g-staging","python")],{windowsHide:true});
  t.after(()=>{child.kill();});
  await once(child,"spawn");
  assert.throws(()=>store.acquireActivationLease(),/live orphaned Python/);
  const exit = once(child,"exit");
  child.stdin.end();
  await exit;
  store.acquireActivationLease()();
});

const stamp = { machine: "win32:test", boot: "win:96" };
const probe = {
  stamp, state: () => "dead" as const, createdAt: () => "1760000000789", inspect: () => "clear" as const,
};
function fixture(t: TestContext, record: object) {
  const {dir,claims} = setup(t);
  fs.mkdirSync(claims,{recursive:true});
  const file = join(claims, `host-28284-${randomUUID()}`);
  fs.writeFileSync(file,JSON.stringify({...stamp,version:1,owner:28284,child:28180,...record}));
  return {dir,file};
}

test("v1 Windows recovery verifies both PIDs and canonical directory before replacing the claim", t=>{
  const {dir,file}=fixture(t,{});
  const seen: number[] = [];
  const release = activation(dir,{...probe,state(pid) { seen.push(pid); return "dead"; },
    inspect(path) { assert.equal(path,fs.realpathSync.native(dir)); return "clear"; }});
  assert.deepEqual(seen,[28284,28180]);
  assert.ok(!fs.existsSync(file)); release();
});

test("v1 live owner, surviving descendant, unavailable PID and failed inspection keep the claim", t=>{
  for (const child of [28180,"launching"]) {
    const {dir,file}=fixture(t,{child});
    for (const state of ["live","unknown"] as const) {
      assert.throws(()=>activation(dir,{...probe,state:()=>state}),state==="live" ? /other LearnHarness/ : /Could not verify/);
    }
    for (const inspect of [()=>"orphan" as const,()=>"unknown" as const,()=>{throw Error("timeout");}]) {
      assert.throws(()=>activation(dir,{...probe,inspect}),/live orphaned Python|Could not verify/);
      assert.ok(fs.existsSync(file));
    }
  }
});
test("malformed creation times cannot turn a live owner into a recycled PID", t=>{
  const {claims,store}=setup(t);
  const release=store.acquireActivationLease();
  const file=claimFile(claims), record=JSON.parse(fs.readFileSync(file,"utf8"));
  assert.equal(record.owner,process.pid);
  for (const createdAt of ["corrupt","123"," 1760000000123","0176000000123","1760000000123x",1760000000123]) {
    const raw=JSON.stringify({...record,createdAt});
    fs.writeFileSync(file,raw);
    assert.throws(()=>store.acquireActivationLease(),/Invalid or foreign/);
    assert.equal(fs.readFileSync(file,"utf8"),raw);
  }
  release();
});

test("creation times distinguish live and recycled owner and child PIDs", t=>{
  const {dir,file}=fixture(t,{version:2,child:undefined,createdAt:"1760000000123",server:{state:"running",generation:1,pid:28180,createdAt:"1760000000456"},
    installer:{state:"none",generation:0}});
  const live={...probe,state:()=>"live" as const};
  assert.throws(()=>activation(dir,{...live,createdAt:()=>"1760000000123"}),/other LearnHarness/);
  assert.throws(()=>activation(dir,{...live,createdAt:()=>"1760000000456"}),/live orphaned Python/);
  assert.throws(()=>activation(dir,{...live,createdAt:()=>"bad probe"}),/Could not verify/);
  assert.throws(()=>activation(dir,{...live,createdAt:()=>undefined}),/Could not verify/);
  activation(dir,live)(); assert.ok(!fs.existsSync(file));
});

function syntheticPriorBoot(boot: string | null) {
  if (!boot) return null;
  return boot.startsWith("win:") ? Number(boot.slice(4)) > 0 ? "win:0" : null : boot.split(":")[0]+":"+randomUUID();
}
test("a verified change of OS boot identity permits takeover even after a launch", t=>{
  const {dir,file}=fixture(t,{boot:"win:95"});
  const release=activation(dir,{...probe,inspect:()=>"unknown"}); assert.ok(!fs.existsSync(file)); release();
});
test("legacy empty claim requires a witnessed reboot; unknown and foreign records stay closed",t=>{
  const {dir,claims,store}=setup(t); const pid=abandon(dir,"orphan"), file=claimFile(claims);
  const rec=JSON.parse(fs.readFileSync(file,"utf8"));
  for (const invalid of [{...rec,owner:pid+1},{...rec,version:3},
    {...rec,machine:"different-machine"},{...rec,server:{state:"running",generation:1}}]) {
    fs.writeFileSync(file,JSON.stringify(invalid));
    assert.throws(()=>store.acquireActivationLease(),/Invalid or foreign/);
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
