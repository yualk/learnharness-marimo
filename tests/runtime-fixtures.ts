import * as assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { MarimoRuntime } from "../src/marimo-server.ts";
import { MAX_CODE_BYTES } from "../src/contract.ts";

// Reuse the pinned runtime already started by backend.test.ts.
export async function checkRuntimeAdmission(runtime: MarimoRuntime, base: string) {
  const origin = new URL(base).origin;
  const headers = { "X-LH-Secret": runtime["secret"], "Content-Type": "application/json" };
  assert.equal((await fetch(origin + "/lh-api/health", {redirect:"manual"})).status,404);
  assert.equal((await fetch(origin + "/nb/test/", {redirect:"manual"})).status,404);
  const health=await fetch(base + "/lh-api/health");
  assert.equal(health.headers.get("referrer-policy"),"no-referrer");
  await health.body?.cancel();
  const source="@app.cell\ndef _():\n    return\n";
  assert.match((await runtime.normalizeCode(source)).code,/app = marimo.App/);
  const post=(code:string,signal?:AbortSignal)=>fetch(base+"/lh-api/normalize",{method:"POST",headers,body:JSON.stringify({code}),signal:signal ?? null});
  assert.equal((await post("x".repeat(MAX_CODE_BYTES+1))).status,413);
  // Hold two streaming request bodies open without starting two ML workers.
  const controllers=[new AbortController(),new AbortController()];
  const holders=controllers.map(controller=>{
    const body=new ReadableStream<Uint8Array>({start(stream){stream.enqueue(new TextEncoder().encode('{"code":"'));}});
    const init: RequestInit & {duplex:"half"}={method:"POST",headers,body,signal:controller.signal,duplex:"half"};
    return fetch(base+"/lh-api/normalize",init).catch(()=>undefined);
  });
  try {
    const deadline=Date.now()+3000;
    for (;;) {
      const p=await post(source);
      await p.body?.cancel();
      if (p.status===429) break;
      assert.ok(Date.now()<deadline,"two admissions bound further work");
      await delay(20);
    }
  } finally { controllers.forEach(c=>c.abort()); await Promise.all(holders); }
  for(let i=0;i<50;i++){
    const retry=await post(source); await retry.body?.cancel();
    if(retry.status===200) return;
    assert.equal(retry.status,429); await delay(50);
  }
  assert.fail("Cancelled requests retained admission");
}
