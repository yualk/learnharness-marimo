import * as assert from "node:assert/strict";
import { ChildProcess, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { Store } from "../src/store.ts";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HOST_POLICY_PY, KERNEL_STARTUP_PY } from "../src/runtime/host-policy.ts";
import { OWNER_SHUTDOWN_PY, VALIDATOR_CLEANUP_PY } from "../src/runtime/owner-shutdown.ts";
import { childEnvironment, readEnvPointer, renameWithRetry, writeEnvPointer } from "../src/runtime/environment.ts";

test("kernel guard serializes traced startup, permits re-entry, and bounds waits off the host loop", () => {
  const code = String.raw`
import asyncio, functools, inspect, sys, threading
from concurrent.futures import ThreadPoolExecutor
${KERNEL_STARTUP_PY}
_serialize_startup(object)
if sys.argv[1] == 'installed':
    from marimo._runtime.runtime import Kernel
    _serialize_startup(Kernel)
    assert inspect.iscoroutinefunction(Kernel.instantiate)

def trace(fn):
    @functools.wraps(fn)
    def wrapped(*args): return fn(*args)
    return wrapped

started, release = threading.Event(), threading.Event()
order = []
class Notebook:
    @trace
    async def instantiate(self, mode):
        if mode == 'block':
            started.set()
            assert release.wait(3)
            order.append('released')
        elif mode == 'nested':
            return await self.instantiate('inner')
        else:
            order.append(mode)
        return mode

def run(mode):
    return asyncio.run(Notebook().instantiate(mode))

_serialize_startup(Notebook, timeout=.5)
with ThreadPoolExecutor(2) as pool:
    first = pool.submit(run, 'block')
    assert started.wait(2)
    second = pool.submit(run, 'nested')
    assert run('main') == 'main'
    assert not second.done()
    release.set()
    assert first.result() == 'block' and second.result() == 'inner'
    assert order == ['main', 'released', 'inner']
    started.clear()
    release.clear()
    first = pool.submit(run, 'block')
    assert started.wait(2)
    try:
        assert pool.submit(run, 'timeout').result(timeout=2) == 'timeout'
    finally:
        release.set()
    first.result()

class Stream:
    @trace
    async def instantiate(self, mode):
        try:
            yield mode
        finally:
            order.append('closed:' + mode)

_serialize_startup(Stream, timeout=.5)
assert inspect.isasyncgenfunction(Stream.instantiate)
async def consume(mode):
    stream = Stream().instantiate(mode)
    try:
        assert await anext(stream) == mode
        if mode == 'first':
            started.set()
            assert release.wait(3)
    finally:
        await stream.aclose()

started.clear()
release.clear()
with ThreadPoolExecutor(2) as pool:
    first = pool.submit(asyncio.run, consume('first'))
    assert started.wait(2)
    second = pool.submit(asyncio.run, consume('second'))
    release.set()
    first.result()
    second.result()
assert order[-2:] == ['closed:first', 'closed:second']
`;
  const python = process.env.LH_CHART_PYTHON;
  const result = spawnSync(python || (process.platform === "win32" ? "python" : "python3"),
    ["-I","-c",code,python ? "installed" : "fixture"],{encoding:"utf8",windowsHide:true,timeout:10000});
  assert.equal(result.error,undefined);
  assert.equal(result.status,0,result.stderr);
  const warnings = result.stderr.split(/\r?\n/).filter(line=>line.includes("kernel startup lock timed out"));
  assert.equal(warnings.length,1);
  assert.ok(warnings[0]!.length < 120);
});

test("private ASGI perimeter enforces exact origin on sockets and referrer policy on HTTP", () => {
  // Exercise the actual embedded policy in isolation from optional runtime
  // packages, rather than starting a second full server just for unit tests.
  const code = [
    "import asyncio, os, sys, threading",
    "class Response:",
    "    def __init__(self,status_code): self.status=status_code",
    "    async def __call__(self,scope,receive,send): await send({'status':self.status})",
    HOST_POLICY_PY.slice(HOST_POLICY_PY.indexOf("class LocalPerimeter:"), HOST_POLICY_PY.indexOf("class _LogTail:")),
    "origin='http://127.0.0.1:8989'",
    "async def fake(scope, receive, send):",
    "    if scope['type']=='http': await send({'type':'http.response.start','status':200, 'headers':[]})",
    "    else: await send({'type':'websocket.accept'})",
    "app=LocalPerimeter(fake, origin)",
    "async def run(kind, origins):",
    "    messages=[]",
    "    async def send(m): messages.append(m)",
    "    await app({'type':kind, 'path':'/r/secret-token/nb/example','query_string':b'key=private', 'headers':[(b'origin',o.encode()) for o in origins]}, None, send)",
    "    return messages",
    "assert asyncio.run(run('websocket',[origin]))==[{'type':'websocket.accept'}]",
    "for origins in [[],['null'],['https://example.invalid'],[origin,origin]]:",
    "    assert asyncio.run(run('websocket',origins))[0]['type']=='websocket.close'",
    "assert (b'referrer-policy',b'no-referrer') in asyncio.run(run('http',[]))[0]['headers']",
    "assert asyncio.run(run('http',['https://private.example']))==[{'status':403}]",
  ].join("\n");
  const options = process.platform === "win32" ? [["py", "-3"], ["python"]] : [["python3"], ["python"]];
  for (const [name, ...prefix] of options) {
    const p = spawnSync(name!, [...prefix, "-I", "-S", "-c", code], {encoding:"utf8",timeout:10000});
    if ((p.error as NodeJS.ErrnoException)?.code==="ENOENT") continue;
    assert.equal(p.error,undefined);
    assert.equal(p.status,0,p.stderr);
    const lines = p.stderr.trim().split(/\r?\n/);
    assert.equal(lines.length,5);
    assert.ok(lines.every(line=>line.length<100 && line.includes("/r/<cap>")));
    assert.match(lines[0]!,/1008.*origin=missing/);
    assert.match(lines.at(-1)!,/403.*origin=mismatched/);
    assert.doesNotMatch(p.stderr,/secret-token|private|example|8989/);
    return;
  }
  assert.fail("A Python 3 interpreter is required for ASGI contract tests");
});

test("atomic environment marker fails closed on path or type errors", () => {
  const dir=fs.mkdtempSync(join(tmpdir(),"marimo-env-policy-"));
  try {
    assert.deepEqual(readEnvPointer(dir), {active:".venv"});
    const next={active:".venv",pending:".venv-g-"+"a".repeat(24),packages:["approved-package"]};
    writeEnvPointer(dir,next);
    assert.deepEqual(readEnvPointer(dir),next);
    assert.throws(()=>writeEnvPointer(dir,{...next,active:"outside/env"}),/Invalid/);
    assert.throws(()=>writeEnvPointer(dir,{...next,active:next.pending}),/Invalid/);
    assert.deepEqual(readEnvPointer(dir),next);
    fs.writeFileSync(join(dir,".lh-env.json"),'{"active":false}');
    assert.throws(()=>readEnvPointer(dir),/Invalid/);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test("installer and notebook environments drop unrelated variables and credentialed proxies", () => {
  const base={PATH:"python",OPENAI_API_KEY:"private",BUSINESS_VALUE:"private",HTTPS_PROXY:"http://proxy.test:80",
    HTTP_PROXY:"http://u:p@proxy.test",NO_PROXY:"localhost"};
  assert.deepEqual(childEnvironment(base),{PATH:"python"});
  assert.deepEqual(childEnvironment(base,true),{PATH:"python",HTTPS_PROXY:base.HTTPS_PROXY,NO_PROXY:base.NO_PROXY});
});

import { DEFAULT_SETTINGS } from "../src/contract.ts";
import { killTree, MarimoRuntime } from "../src/marimo-server.ts";

test("synchronous exit finalizes once, after verified tree cleanup", async t=>{
  const dir = fs.mkdtempSync(join(tmpdir(),"marimo-exit-"));
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true,maxRetries:3}));
  const store = new Store(dir), lease = store.acquireActivationLease();
  const runtime = new MarimoRuntime(dir,undefined,DEFAULT_SETTINGS,{},lease);
  if (process.platform === "win32") {
    const receipt = lease.beforeSpawn("server");
    const child = runtime["server"] = spawn(process.execPath,["-e","process.stdin.resume()"],{windowsHide:true});
    t.after(()=>{child.kill();});
    await once(child,"spawn");
    receipt(child.pid);
  }
  runtime["onExit"]();
  assert.ok(!process.listeners("exit").includes(runtime["onExit"]));
  const next = store.acquireActivationLease();
  await runtime.dispose();
  assert.throws(()=>store.acquireActivationLease(),/other LearnHarness/);
  next();
});

test("an unverified synchronous stop retains the activation and exit listener", async t=>{
  const dir = fs.mkdtempSync(join(tmpdir(),"marimo-failed-stop-"));
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true,maxRetries:3}));
  const store = new Store(dir), lease = store.acquireActivationLease();
  const runtime = new MarimoRuntime(dir,undefined,DEFAULT_SETTINGS,{},lease);
  try {
    lease.beforeSpawn("installer");
    runtime["installer"] = new ChildProcess();
    runtime["onExit"]();
    runtime["installer"] = undefined;
    await runtime.dispose();
    assert.equal(runtime.safeToRelease,false);
    assert.ok(process.listeners("exit").includes(runtime["onExit"]));
    assert.throws(()=>store.acquireActivationLease(),/other LearnHarness/);
  } finally { process.off("exit",runtime["onExit"]); lease(); }
});

test("killTree distinguishes missing PID from a successful Windows tree kill", async t=>{
  const missing = killTree(new ChildProcess(),true);
  assert.equal(missing.status,null);
  assert.ok(!missing.ok && !missing.exited && !missing.timedOut && missing.error);
  if (process.platform !== "win32") return;
  const child = spawn(process.execPath,["-e","process.stdin.resume()"],{windowsHide:true});
  t.after(()=>{child.kill();});
  await once(child,"spawn");
  assert.deepEqual(killTree(child,true), {ok:true,exited:true,timedOut:false,status:0,error:undefined});
});

test("revoked staged packages cannot stop or replace the active generation", async t => {
  const dir = fs.mkdtempSync(join(tmpdir(),"marimo-promote-"));
  try {
    const marker={active:".venv",pending:".venv-g-"+"b".repeat(24),packages:["old-approved"]};
    writeEnvPointer(dir,marker);
    const runtime = new MarimoRuntime(dir);
    try {
      const stop=t.mock.method(runtime as any,"stop",async()=>{});
      const start=t.mock.method(runtime as any,"start",async()=>runtime.status);
      await assert.rejects(runtime.restart({...DEFAULT_SETTINGS,allowedExtraPackages:[]}), /no longer approved/);
      assert.equal(stop.mock.callCount(),0);
      assert.equal(start.mock.callCount(),0);
      assert.deepEqual(readEnvPointer(dir),marker);
    } finally {await runtime.dispose();}
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test("Windows pointer replacement retries sharing errors only, with a fixed bounded budget", () => {
  const lock = (code: string) => Object.assign(new Error("rename"), {code});
  const waits: number[] = [];
  let attempts = 0;
  renameWithRetry("from", "to", "win32", () => {
    const code = ["EPERM","EACCES","EBUSY"][attempts++];
    if (code) throw lock(code);
  }, ms => waits.push(ms));
  assert.equal(attempts,4);
  assert.deepEqual(waits,[5,10,20]);
  for (const [platform, code, count] of [["win32","EBUSY",4],["linux","EBUSY",1],["win32","ENOENT",1]] as const) {
    let calls = 0;
    assert.throws(() => renameWithRetry("from","to",platform,() => { ++calls; throw lock(code); }, () => {}), {code});
    assert.equal(calls,count);
  }
});

test("discard and revocation remove only the known pending generation, including when execution is disabled", async t => {
  const dir = fs.mkdtempSync(join(tmpdir(),"marimo-discard-"));
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true,maxRetries:3}));
  const active = ".venv-g-" + "a".repeat(24), pending = ".venv-g-" + "b".repeat(24), other = ".venv-g-" + "c".repeat(24);
  for (const name of [active,other]) fs.mkdirSync(join(dir,name));
  fs.writeFileSync(join(dir,active,"keep"),"active");
  const marker = {active,pending,packages:["fixture"]};
  for (const mode of ["discard","revoke"]) {
    fs.mkdirSync(join(dir,pending));
    writeEnvPointer(dir,marker);
    const runtime = new MarimoRuntime(dir);
    try {
      const start = t.mock.method(runtime as any,"start",async()=>runtime.status);
      await runtime.suspend();
      const stop = t.mock.method(runtime as any,"stop",async()=>{});
      if (mode === "discard") await runtime.discardStagedPackages();
      else {
        await runtime.updateSettings({...DEFAULT_SETTINGS,allowedExtraPackages:["fixture"]});
        assert.deepEqual(readEnvPointer(dir),marker);
        await runtime.updateSettings(DEFAULT_SETTINGS);
      }
      await runtime.discardStagedPackages(); // idempotent
      assert.equal(start.mock.callCount(),0);
      assert.equal(stop.mock.callCount(),0);
      assert.deepEqual(readEnvPointer(dir),{active});
      assert.deepEqual(runtime.status.pendingPackages,[]);
      assert.equal(fs.existsSync(join(dir,pending)),false);
      assert.equal(fs.readFileSync(join(dir,active,"keep"),"utf8"),"active");
      assert.ok(fs.statSync(join(dir,other)).isDirectory());
    } finally {await runtime.dispose();}
  }
});

test("discard never traverses a redirected candidate or a redirected active environment", async t => {
  const dir = fs.mkdtempSync(join(tmpdir(),"marimo-redirect-"));
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true,maxRetries:3}));
  const n = ".venv-g-" + "d".repeat(24), pending = join(dir,n);
  const active = join(dir,".venv");
  fs.mkdirSync(active);
  fs.writeFileSync(join(active,"keep"),"active");
  fs.symlinkSync(active,pending,"junction");
  const check = async () => {
    writeEnvPointer(dir,{active:".venv",pending:n,packages:["one"]});
    const runtime = new MarimoRuntime(dir);
    try {
      await runtime.discardStagedPackages();
      assert.deepEqual(readEnvPointer(dir),{active:".venv"});
      assert.equal(fs.readFileSync(join(active,"keep"),"utf8"),"active");
    } finally {await runtime.dispose();}
  };
  await check();
  fs.unlinkSync(pending);
  fs.renameSync(active,pending);
  fs.symlinkSync(pending,active,"junction");
  await check();
});

test("pointer write failure never deletes a pending generation or advances in-memory status", async t => {
  const dir = fs.mkdtempSync(join(tmpdir(),"marimo-pointer-"));
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true,maxRetries:3}));
  const pending = ".venv-g-"+"c".repeat(24), pointer = join(dir,".lh-env.json");
  const marker = {active:".venv",pending,packages:["extra"]};
  writeEnvPointer(dir, marker);
  fs.mkdirSync(join(dir,pending));
  const runtime = new MarimoRuntime(dir);
  try {
    fs.renameSync(pointer,pointer+".saved"); fs.mkdirSync(pointer); // deterministic rejected replacement
    await assert.rejects(runtime.discardStagedPackages());
    assert.deepEqual(runtime.status.pendingPackages,marker.packages);
    assert.ok(fs.statSync(join(dir,pending)).isDirectory());
    fs.rmdirSync(pointer); fs.renameSync(pointer+".saved",pointer);
    await runtime.discardStagedPackages();
    assert.deepEqual(readEnvPointer(dir),{active:".venv"});
  } finally { await runtime.dispose(); }
});

test("throwing status consumers cannot erase committed staging metadata or roll back adoption", async t => {
  const dir = fs.mkdtempSync(join(tmpdir(),"marimo-observer-"));
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true,maxRetries:3}));
  const settings = {...DEFAULT_SETTINGS,trustLocalPython:true,allowedExtraPackages:["reviewed"]};
  let observerCalls = 0;
  const runtime = new MarimoRuntime(dir,() => { observerCalls++; throw Error("listener"); },settings,{probe:()=>true});
  try {
    t.mock.method(runtime as any,"runCommand",async()=>{}); // exercise real stage metadata, not a resolver test
    await runtime["stage"](["reviewed"]);
    const staged = readEnvPointer(dir);
    assert.deepEqual(staged.packages,["reviewed"]);
    assert.ok(fs.statSync(join(dir,staged.pending!)).isDirectory());
    t.mock.method(runtime as any,"start",async()=>({...runtime.status,phase:"ready"}));
    await runtime.restart(settings);
    assert.deepEqual(readEnvPointer(dir),{active:staged.pending});
    assert.deepEqual(runtime.status.pendingPackages,[]);
    assert.ok(fs.statSync(join(dir,staged.pending!)).isDirectory());
    assert.ok(observerCalls>=2);
  } finally {await runtime.dispose();}
});

test("revocation during candidate startup cannot adopt or expose it; the old environment is recovered", async t => {
  const dir = fs.mkdtempSync(join(tmpdir(),"marimo-race-"));
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true,maxRetries:3}));
  const pending = ".venv-g-"+"a".repeat(24);
  const marker = {active:".venv",pending,packages:["extra"]};
  fs.mkdirSync(join(dir,pending));
  writeEnvPointer(dir,marker);
  const settings = {...DEFAULT_SETTINGS,trustLocalPython:true,allowedExtraPackages:["extra"]};
  const runtime = new MarimoRuntime(dir,undefined,settings);
  try {
    let began!: () => void, finish!: () => void;
    const started = new Promise<void>(r=>{began=r;}), gate = new Promise<void>(r=>{finish=r;});
    const generations: string[] = [];
    t.mock.method(runtime as any,"start",async (promotion?: string[],generation?: string) => {
      generations.push(generation ?? runtime["env"].active);
      if (promotion) { began(); await gate; return {...runtime.status,phase:"ready"}; }
      return runtime["publish"]({phase:"ready"});
    });
    const promotion = runtime.restart(settings);
    await started;
    assert.deepEqual(readEnvPointer(dir),marker);
    const revoked = runtime.updateSettings({...settings,allowedExtraPackages:[]});
    finish();
    await assert.rejects(promotion,/no longer approved/i);
    await revoked;
    assert.deepEqual(generations,[pending,".venv"]);
    assert.deepEqual(readEnvPointer(dir),{active:".venv"});
    assert.equal(fs.existsSync(join(dir,pending)),false);
  } finally { await runtime.dispose(); }
});

test("restart-required reflects active process arguments, not a historical settings toggle", async t => {
  const dir = fs.mkdtempSync(join(tmpdir(),"marimo-launch-settings-"));
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true,maxRetries:3}));
  const runtime = new MarimoRuntime(dir);
  try {
    // No process here: this test exercises exact comparisons independently of a socket.
    runtime["launchedWith"] = {includeCode:true,sessionTtlSeconds:DEFAULT_SETTINGS.sessionTtlSeconds};
    runtime["publish"]({phase:"ready"});
    await runtime.updateSettings({...DEFAULT_SETTINGS,themeMode:"dark"});
    assert.equal(runtime.status.restartRequired,false);
    await runtime.updateSettings({...DEFAULT_SETTINGS,includeCode:false});
    assert.equal(runtime.status.restartRequired,true);
    await runtime.updateSettings({...DEFAULT_SETTINGS,sessionTtlSeconds:180});
    assert.equal(runtime.status.restartRequired,true);
    await runtime.updateSettings(DEFAULT_SETTINGS);
    assert.equal(runtime.status.restartRequired,false);
    await runtime.updateSettings({...DEFAULT_SETTINGS,includeCode:false});
    await runtime.suspend();
    assert.equal(runtime.status.restartRequired,false);
  } finally {await runtime.dispose();}
});

test("private owner shutdown receipt requires the stop byte and completed cleanup", () => {
  const code = [
    "import threading, sys, time",
    OWNER_SHUTDOWN_PY,
    "class Server:",
    " should_exit=False",
    " def run(self):",
    "  while not self.should_exit: time.sleep(.002)",
    "class Validator:",
    " def shutdown(self):",
    "  if sys.argv[1]=='fail': raise RuntimeError('cleanup failure')",
    "  print('cleaned')",
    "serve_owned(Server(),Validator(),sys.stdin.buffer)",
  ].join("\n");
  for (const [input, cleanup, expected] of [["Q","ok",73],["","ok",1],["Q","fail",1]] as const) {
    const candidates = process.platform === "win32" ? [["py","-3"],["python"]] : [["python3"],["python"]];
    let found = false;
    for (const [exe,...prefix] of candidates) {
      const result = spawnSync(exe!,[...prefix,"-I","-S","-c",code,cleanup],{input,encoding:"utf8",timeout:4000});
      if ((result.error as NodeJS.ErrnoException)?.code==="ENOENT") continue;
      found = true;
      assert.equal(result.error,undefined);
      assert.equal(result.status,expected,result.stderr);
      assert.equal(result.stdout.includes("cleaned"),cleanup==="ok");
      break;
    }
    assert.ok(found,"Test needs Python 3");
  }
});

test("Windows validator leader fallback permanently invalidates a clean tree receipt", () => {
  const code = [
    "import threading, signal, subprocess, types, os",
    "from contextlib import nullcontext as _offline_allow_process",
    "os=types.SimpleNamespace(name='nt',path=os.path,environ={})",
    VALIDATOR_CLEANUP_PY,
    "class Proc:",
    " pid=123",
    " killed=False",
    " def poll(self): return None",
    " def kill(self): self.killed=True",
    " def wait(self,timeout): return 0",
    "p=Proc()",
    "def failure(*args,**kwargs): raise subprocess.CalledProcessError(1,'taskkill')",
    "subprocess.run=failure",
    "kill_validator(p)",
    "assert p.killed and _UNCERTAIN_VALIDATOR_CLEANUP.is_set()",
    "subprocess.run=lambda *args,**kwargs: None",
    "kill_validator(Proc())",
    "assert _UNCERTAIN_VALIDATOR_CLEANUP.is_set()",
  ].join("\n");
  const candidates = process.platform === "win32" ? [["py","-3"],["python"]] : [["python3"],["python"]];
  for (const [exe,...prefix] of candidates) {
    const result = spawnSync(exe!,[...prefix,"-I","-S","-c",code],{encoding:"utf8",timeout:4000});
    if ((result.error as NodeJS.ErrnoException)?.code==="ENOENT") continue;
    assert.equal(result.error,undefined);
    assert.equal(result.status,0,result.stderr);
    return;
  }
  assert.fail("Test needs Python 3");
});

test("unclean leadership stays uncertain after recovery; no claim release on forced exit or missing receipt", async t => {
  const dir = fs.mkdtempSync(join(tmpdir(),"marimo-unclean-"));
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true,maxRetries:3}));
  const proc = {pid:13} as import("node:child_process").ChildProcess; // observing exits only, never signal an external PID
  for (const [expected,code,signal,safe] of [
    [true,73,null,true], [true,0,null,false], [false,73,null,false],
    [false,null,"SIGKILL",false], [true,null,"SIGKILL",false],
  ] as const) {
    const runtime = new MarimoRuntime(dir);
    try {
      if (expected) runtime["expectedStop"] = proc;
      runtime["recordHostExit"](proc,code,signal);
      assert.equal(runtime.stopped,true);
      assert.equal(runtime.safeToRelease,safe);
      runtime["expectedStop"] = proc;
      runtime["recordHostExit"](proc,73,null);
      assert.equal(runtime.safeToRelease,safe,"Later clean stop cannot clear earlier uncertainty");
    } finally {await runtime.dispose();}
  }
});
