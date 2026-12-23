import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Store } from "../src/store.ts";
function home(t: TestContext) {
  const dir = fs.mkdtempSync(join(tmpdir(), "lh-store-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const draft = { title: "Loss", summary: "Read the plot", packages: [], code: "# v1", sessionId: "chat" };
test("stale writers and deletes cannot change source; reads target immutable revisions", t => {
  const dir = home(t), a = new Store(dir), b = new Store(dir), r = a.createVisualizer(draft);
  const two = b.updateVisualizer(r.id, { title: "Rename", code: "# v2" }, 1);
  assert.throws(() => a.updateVisualizer(r.id, { code: "# stale" }, 1), /changed/);
  assert.throws(() => a.deleteVisualizer(r.id, 1), /changed/);
  assert.deepEqual(a.readRevisionSource(r.id, 1), { id: r.id, revision: 1, routeSlug: r.routeSlug, file: r.file, code: "# v1" });
  assert.equal(a.readRevisionSource(r.id, 2).file, two.file);
  for (const n of [0, 1.5, Infinity, 3]) assert.throws(() => a.readRevisionSource(r.id, n), /revision/);
  assert.equal(b.getVisualizerWithSource(r.id).code, "# v2");
});
test("quiescent maintenance preserves active leases, head and non-owned files", t => {
  const dir = home(t), store = new Store(dir), reader = new Store(dir), { id, file } = store.createVisualizer(draft);
  const release = reader.leaseRevision(id, 1), release2 = reader.leaseRevision(id, 1);
  for (let i = 2; i <= 5; i++) store.updateVisualizer(id, { code: String(i) }, i - 1);
  fs.writeFileSync(join(store.notebooks, file.replace("-v1.", "-v6.")), "orphan");
  fs.writeFileSync(join(store.notebooks, "mine.py"), "user file");
  assert.throws(() => store.readRevisionSource(id, 6), /uncommitted/);
  assert.throws(() => store.pruneRevisions({ keep: 2, quiescent: false }), /Stop/);
  assert.throws(() => store.pruneRevisions({ keep: 0, quiescent: true }), /Keep/);
  assert.deepEqual(store.pruneRevisions({ keep: 2, quiescent: true }), { removed: 3, retained: 3, errors: 0 });
  assert.throws(() => reader.readRevisionSource(id, 2), /no longer available/);
  assert.equal(reader.readRevisionSource(id, 1).code, "# v1");
  release(); release();
  assert.throws(() => store.deleteVisualizer(id, 5), /leases/);
  release2();
  assert.deepEqual(store.pruneRevisions({ keep: 2, quiescent: true }), { removed: 1, retained: 2, errors: 0 });
  assert.deepEqual(store.pruneRevisions({ keep: 2, quiescent: true }), { removed: 0, retained: 2, errors: 0 });
  assert.equal(reader.readRevisionSource(id, 4).code, "4");
  assert.deepEqual(store.deleteVisualizer(id, 5), { errors: 0 });
  assert.deepEqual(fs.readdirSync(store.notebooks), ["mine.py"]);
});
test("two independent processes cannot both win with expected revision one", async t => {
  const dir = home(t), store = new Store(dir), { id } = store.createVisualizer(draft);
  const program = `
    import { Store } from ${JSON.stringify(new URL("../src/store.ts", import.meta.url).href)};
    const [dir,id,code]=process.argv.slice(1), s=new Store(dir);
    s.getVisualizer(id); process.stdout.write("ready\\n");
    for await(const _ of process.stdin) break;
    for(let n=0;n<30;n++) {
      try{s.updateVisualizer(id,{code},1);process.stdout.write("won");break;}
      catch(e){if(e.message.includes("changed")) {process.stdout.write("stale");break;}
        if(!e.message.includes("busy")) throw e;await new Promise(r=>setTimeout(r,5+Math.random()*10));}
    }`;
  // Inherit the current TS loader/transform flags; works with tsx CLI and native Node type transforms.
  const loader = process.execArgv.filter((arg, i, all) => ["--require", "--import", "--experimental-transform-types"].includes(arg) ||
    ["--import", "--require"].includes(all[i-1] ?? ""));
  const children = ["a","b"].map(v => spawn(process.execPath, [...loader, "--input-type=module", "-e", program, dir, id, v],
    { stdio: ["pipe","pipe","pipe"], windowsHide: true }));
  t.after(() => children.forEach(c => c.kill()));
  const done = children.map(c => once(c, "close")), outputs = ["", ""];
  await Promise.all(children.map((c,i) => new Promise<void>((resolve,reject) => {
    c.once("error",reject);
    c.once("exit",() => { if(!outputs[i]!.includes("ready")) reject(new Error("test child did not start")); });
    c.stdout.on("data", x => { outputs[i]+=x; if(outputs[i]!.includes("ready\n")) resolve(); });
  })));
  children.forEach(c => c.stdin.end("go"));
  assert.ok((await Promise.all(done)).every(([status]) => status === 0));
  assert.deepEqual(outputs.map(o => o.trim().split("\n").at(-1)).sort(), ["stale","won"]);
  assert.equal(store.readRevisionSource(id, 1).code, "# v1");
  assert.equal(store.getVisualizer(id).revision, 2);
});
test("installer completion and stale callbacks cannot erase an active server or newer installer", t => {
  const dir = home(t), store = new Store(dir), release = store.acquireActivationLease();
  const claims = join(dir, ".visualizer-claims");
  const file = join(claims, fs.readdirSync(claims).find(name=>name.startsWith("host-"))!);
  const server = release.beforeSpawn("server");
  server(process.pid);
  const installer = release.beforeSpawn("installer");
  installer(process.pid); installer.clear();
  const rec = JSON.parse(fs.readFileSync(file,"utf8"));
  assert.equal(rec.version,2);
  assert.equal(rec.server.pid,process.pid);
  assert.equal(rec.installer.state,"none");
  const next = release.beforeSpawn("installer");
  installer.clear(); installer(process.pid);
  const active = JSON.parse(fs.readFileSync(file,"utf8"));
  assert.equal(active.installer.state,"launching");
  assert.equal(active.installer.generation,2);
  assert.throws(()=>release.verifyChildren(),/live orphaned Python/);
  next.clear(); server.clear(); release();
});
test("stale activation fails closed; prior release cannot remove next activation", t => {
  const dir = home(t), a = new Store(dir), b = new Store(dir);
  const r1 = a.acquireActivationLease();
  assert.throws(() => b.acquireActivationLease(), /Another plugin activation/);
  r1(); const r2 = b.acquireActivationLease(); r1();
  assert.throws(() => a.acquireActivationLease(), /Another plugin activation/);
  r2(); fs.writeFileSync(join(dir,".visualizer-claims","host-2147483647-orphan"), "");
  assert.throws(() => a.acquireActivationLease(), /stop all notebook hosts/i);
});
