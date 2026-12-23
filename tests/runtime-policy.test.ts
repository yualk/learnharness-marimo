import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HOST_POLICY_PY } from "../src/runtime/host-policy.ts";
import { childEnvironment, readEnvPointer, writeEnvPointer } from "../src/runtime/environment.ts";

test("private ASGI perimeter enforces exact origin on sockets and referrer policy on HTTP", () => {
  // Exercise the actual embedded policy in isolation from optional runtime
  // packages, rather than starting a second full server just for unit tests.
  const code = [
    "import asyncio, os, threading",
    HOST_POLICY_PY.slice(HOST_POLICY_PY.indexOf("class LocalPerimeter:"), HOST_POLICY_PY.indexOf("class _LogTail:")),
    "origin='http://127.0.0.1:8989'",
    "async def fake(scope, receive, send):",
    "    if scope['type']=='http': await send({'type':'http.response.start','status':200, 'headers':[]})",
    "    else: await send({'type':'websocket.accept'})",
    "app=LocalPerimeter(fake, origin)",
    "async def run(kind, origins):",
    "    messages=[]",
    "    async def send(m): messages.append(m)",
    "    await app({'type':kind, 'headers':[(b'origin',o.encode()) for o in origins]}, None, send)",
    "    return messages",
    "assert asyncio.run(run('websocket',[origin]))==[{'type':'websocket.accept'}]",
    "for origins in [[],['null'],['https://example.invalid'],[origin,origin]]:",
    "    assert asyncio.run(run('websocket',origins))[0]['type']=='websocket.close'",
    "assert (b'referrer-policy',b'no-referrer') in asyncio.run(run('http',[]))[0]['headers']",
  ].join("\n");
  const options = process.platform === "win32" ? [["py", "-3"], ["python"]] : [["python3"], ["python"]];
  for (const [name, ...prefix] of options) {
    const p = spawnSync(name!, [...prefix, "-I", "-S", "-c", code], {encoding:"utf8",timeout:10000});
    if ((p.error as NodeJS.ErrnoException)?.code==="ENOENT") continue;
    assert.equal(p.error,undefined);
    assert.equal(p.status,0,p.stderr);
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
import { MarimoRuntime } from "../src/marimo-server.ts";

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
