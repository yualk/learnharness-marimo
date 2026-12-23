import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS, RPC_OPS, TOPICS } from "../src/contract.ts";
import { mountedCard, first } from "./loading-ui-fixture.ts";

test("a fallback or painted introduction cannot retire the output deadline; Retry rechecks the runtime", async t => {
  for (const hint of [false, true]) {
    const c = await mountedCard();
    t.after(() => c.activation.abort());
    const f = c.frames[0]!;
    f.send("lh-marimo-ready");
    f.dispatchEvent(new Event("load"));
    if (hint) f.send("lh-marimo-painted");
    else c.timers.get(1800)!();
    assert.equal(f.inert, false);
    c.timers.get(45_000)!();
    assert.equal(c.nodes.find(n => n.className === "lh-marimo-banner")!.hidden, false);
    assert.ok(c.nodes.some(n => n.textContent.includes("45 seconds")));
    c.nodes.find(n => n.textContent === "Retry")!.dispatchEvent(new Event("click"));
    assert.equal(f.removed, true);
    assert.equal(c.requests[1]!.op, RPC_OPS.ensureReady);
    c.requests[1]!.resolve(c.runtime);
    await c.store.ensureReady();
    assert.equal(c.frames.length, 2);
    assert.equal(c.frames[1]!.src, f.src);
  }
});

test("only settled from this ready child completes the watchdog; unmount cancels stale timers", async t => {
  const c = await mountedCard();
  t.after(() => c.activation.abort());
  const f = c.frames[0]!;
  f.send("lh-marimo-settled");
  assert.ok(c.timers.has(45_000));
  f.send("lh-marimo-ready");
  c.doc.defaultView!.dispatchEvent(Object.assign(new Event("message"), {
    data: { type: "lh-marimo-settled" }, origin: c.runtime.baseUrl, source: {}
  }));
  assert.ok(c.timers.has(45_000));
  f.send("lh-marimo-settled");
  assert.equal(c.timers.has(45_000), false);
  assert.equal(f.inert, false);
  c.nodes.find(n => n.title === "Reload")!.dispatchEvent(new Event("click"));
  assert.equal(c.timers.has(45_000), true);
  f.send("lh-marimo-settled");
  assert.equal(c.timers.has(45_000), true);
  c.activation.abort();
  assert.equal(c.timers.has(45_000), false);
});

test("pre-navigation startup stalls show recovery, resync on Retry, then recover on ready", async t => {
  const c = await mountedCard(true);
  t.after(() => c.activation.abort());
  assert.equal(c.timers.has(60_000), false);
  c.visible(true);
  const starting = { ...c.runtime, phase: "starting" };
  c.emit({ topic: TOPICS.runtimeStatus, data: starting });
  c.timers.get(60_000)!();
  c.emit({ topic: TOPICS.runtimeStatus, data: { ...starting, progressMessage: "Importing…" } });
  assert.equal(c.nodes.find(n => n.className === "lh-marimo-banner")!.hidden, false);
  assert.equal(c.frames.length, 0);
  c.nodes.find(n => n.textContent === "Retry")!.dispatchEvent(new Event("click"));
  assert.equal(c.requests.at(-1)!.op, RPC_OPS.getState);
  c.emit({ topic: TOPICS.runtimeStatus, data: c.runtime });
  assert.equal(c.timers.has(60_000), false);
  assert.equal(c.frames.length, 1);
  assert.equal(c.nodes.find(n => n.className === "lh-marimo-banner")!.hidden, true);
});

test("trust disclosure and dismiss never authorize Python; only explicit global consent is saved", async t => {
  for (const state of ["output-available", "output-error"]) {
    const c = await mountedCard(false, [first], state, false);
    t.after(() => c.activation.abort());
    const review = c.nodes.find(n => n.textContent === "Run notebooks on this computer")!;
    const gate = c.nodes.find(n => n.children.includes(review))!;
    const allow = c.nodes.find(n => n.textContent === "Allow local Python for all notebooks")!;
    const click = () => allow.dispatchEvent(new Event("click"));
    click(); assert.equal(c.requests.length, 1);
    gate.open = true;
    assert.ok(gate.children.some(n=>n.textContent.includes("saved and future") && n.textContent.includes("read or change files")));
    gate.open = false; click();
    assert.equal(c.requests.length, 1);
    assert.equal(c.frames.length + c.warmups.length, 0);
    gate.open = true; click(); click();
    assert.equal(c.requests.length, 2);
    assert.equal(c.requests[1]!.op, RPC_OPS.updateSettings);
    assert.deepEqual(c.requests[1]!.input, { patch: { trustLocalPython: true } });
    assert.equal(c.store.state.settings.trustLocalPython, false);
    c.requests[1]!.resolve({ ...DEFAULT_SETTINGS, trustLocalPython: true, revision: 2 });
    await new Promise<void>(r=>setImmediate(r));
    assert.equal(c.store.state.settings.trustLocalPython, true);
    assert.equal(gate.hidden, true);
    assert.equal(c.frames.length, state === "output-available" ? 1 : 0);
  }
});

test("offscreen cards defer until visible but have a trusted manual recovery without an observer callback", async t => {
  const c = await mountedCard(true);
  t.after(() => c.activation.abort());
  const load = c.nodes.find(n => n.className === "lh-marimo-button" && n.textContent === "Load notebook")!;
  assert.equal(load.hidden, false);
  c.emit({ topic: TOPICS.runtimeStatus, data: c.runtime });
  assert.equal(c.frames.length, 0);
  assert.equal(c.timers.has(60_000), false);
  load.dispatchEvent(new Event("click"));
  assert.equal(c.frames.length, 1);
  assert.equal(load.hidden, true);
  c.visible(false);
  assert.equal(c.frames[0]!.removed, false);
  const off = await mountedCard(true, [first], "output-available", false);
  t.after(() => off.activation.abort());
  const guarded = off.nodes.find(n => n.className === "lh-marimo-button" && n.textContent === "Load notebook")!;
  assert.equal(guarded.hidden, true);
  guarded.dispatchEvent(new Event("click"));
  assert.equal(off.requests.length, 1);
  assert.equal(off.warmups.length + off.frames.length, 0);
});

test("stalled first settings snapshot and a failed resync remain recoverable without starting Python", async t => {
  const c = await mountedCard(false, [first], "output-available", true, undefined, undefined, false);
  t.after(() => c.activation.abort());
  c.timers.get(20_000)!();
  const banner = c.nodes.find(n => n.className === "lh-marimo-banner")!;
  assert.equal(banner.hidden, false);
  c.emit({ topic: TOPICS.runtimeStatus, data: c.runtime });
  assert.equal(banner.hidden, false);
  c.nodes.find(n => n.textContent === "Retry")!.dispatchEvent(new Event("click"));
  assert.deepEqual(c.requests.map(r=>r.op), [RPC_OPS.getState, RPC_OPS.getState]);
  c.requests[1]!.reject(new Error("offline"));
  await new Promise<void>(r=>setImmediate(r));
  assert.equal(banner.hidden, false);
  assert.equal(c.frames.length + c.warmups.length, 0);
});
