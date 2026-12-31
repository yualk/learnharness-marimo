import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { DEFAULT_SETTINGS, RPC_OPS, TOPICS } from "../src/contract.ts";
import { mountedCard, first } from "./loading-ui-fixture.ts";
import { toolRenderer } from "../src/ui-card.ts";
import { dropParked, parkFrame } from "../src/ui-frame.ts";

test("host tool replacement aborts without flickering or reloading settled notebooks", async t => {
  const c = await mountedCard();
  t.after(() => { c.activation.abort(); dropParked(); });
  // Simulate a live host card mounted with its own per-mount signal (separate from plugin activation).
  const firstMount = new AbortController();
  const slotA = c.doc.createElement("div");
  c.doc.body.append(slotA);
  const renderer = toolRenderer("marimo_visualize", c.store);
  const toolResult = {
    content: [],
    isError: false,
    details: { visualizerId: first.id, revision: first.revision, title: first.title, routeSlug: first.routeSlug, file: first.file },
  };
  renderer.mount(slotA as unknown as HTMLElement, {
    toolName: "marimo_visualize", toolCallId: "call-1", input: {}, state: "output-available",
    result: toolResult,
    signal: firstMount.signal,
  });
  const liveFrame = c.frames.at(-1)!;
  liveFrame.send("lh-marimo-ready");
  liveFrame.send("lh-marimo-settled");
  const initialFrameCount = c.frames.length;

  // Host re-renders/replaces the tool mount during chat streaming: aborts old signal, mounts again.
  firstMount.abort();
  assert.equal(liveFrame.removed, false, "settled frame is parked instead of destroyed on host replacement");

  const secondMount = new AbortController();
  t.after(() => secondMount.abort());
  const slotB = c.doc.createElement("div") as unknown as { children: any[]; append(n: unknown): void };
  c.doc.body.append(slotB as unknown as Node);
  renderer.mount(slotB as unknown as HTMLElement, {
    toolName: "marimo_visualize", toolCallId: "call-1", input: {}, state: "output-available",
    result: toolResult,
    signal: secondMount.signal,
  });
  assert.equal(c.frames.length, initialFrameCount, "no replacement iframe navigation created");
  const cardB = slotB.children[0]!;
  const dotB = cardB.children[0]!.children[0]!;
  const frameWrapB = cardB.children.find((n: any) => n.className === "lh-marimo-frame")!;
  const stageB = frameWrapB.children.find((n: any) => n.className === "lh-marimo-stage")!;
  const statusB = stageB.children.find((n: any) => n.className === "lh-marimo-status")!;
  assert.equal(dotB.dataset.state, "ready", "header dot stays ready without flashing loading");
  assert.equal(statusB.hidden, true, "loading shimmer stays hidden on resumed frame");
  assert.equal(stageB.children.at(-1), liveFrame, "exact same live iframe moved into remounted stage");
});

test("a pre-settlement disconnect immediately hands off one slot, even if later aborted", async t => {
  const a = await mountedCard(), b = await mountedCard(), c = await mountedCard();
  t.after(() => { a.activation.abort(); b.activation.abort(); c.activation.abort(); });
  assert.equal(c.frames.length, 0);
  a.frames[0]!.send("lh-marimo-ready");
  a.frames[0]!.send("lh-marimo-disconnected");
  assert.equal(c.frames.length, 1);
  const d = await mountedCard();
  t.after(() => d.activation.abort());
  a.activation.abort();
  assert.equal(d.frames.length, 0);
  b.frames[0]!.send("lh-marimo-error");
  assert.equal(d.frames.length, 1);
});

test("a queued card resumes a parked frame and passes its slot on without navigating", async t => {
  const a = await mountedCard(), b = await mountedCard(), older = await mountedCard(), next = await mountedCard();
  t.after(() => {
    for (const card of [next, older, b, a]) card.activation.abort();
    dropParked();
  });
  const origin = next.runtime.baseUrl;
  const frame = next.doc.createElement("iframe");
  frame.src = a.frames[0]!.src;
  assert.ok(parkFrame(`${origin}|${first.routeSlug}|light`, frame, origin, 400, 60));
  assert.equal(older.frames.length, 0);
  a.frames[0]!.send("lh-marimo-rendered");
  assert.equal(next.frames.length, 0);
  assert.equal(next.nodes.find(n => n.className === "lh-marimo-stage")!.children.at(-1), frame);
  assert.deepEqual(next.messages.map(m => [m.type, m.origin]), [
    ["lh-marimo-parked", origin], ["lh-marimo-resumed", origin], ["lh-marimo-theme", origin], ["lh-marimo-layout", origin],
  ]);
  assert.equal(older.frames.length, 1);
});

test("visible geometry opens immediately; preload margin and missing or empty geometry wait 120 ms", async t => {
  const c = await mountedCard(true);
  t.after(() => c.activation.abort());
  c.emit({ topic: TOPICS.runtimeStatus, data: c.runtime });
  for (const boundingClientRect of [undefined, { top: 20, bottom: 20, height: 0 }, { top: -100, bottom: 0, height: 100 }]) {
    c.observe(boundingClientRect ? { isIntersecting: true, boundingClientRect } : { isIntersecting: true });
    assert.equal(c.frames.length, 0);
    assert.ok(c.timers.has(120));
  }
  c.observe({ isIntersecting: true, boundingClientRect: { top: 799, bottom: 899, height: 100 } });
  assert.equal(c.frames.length, 1);
  assert.equal(c.timers.has(120), false);
  const near = await mountedCard(true);
  t.after(() => near.activation.abort());
  near.emit({ topic: TOPICS.runtimeStatus, data: near.runtime });
  near.observe({ isIntersecting: true, boundingClientRect: { top: 800, bottom: 900, height: 100 } });
  assert.equal(near.frames.length, 0);
  near.timers.get(120)!();
  assert.equal(near.frames.length, 1);
});

test("failed popover promotion falls back in place and revision changes unwind expanded mode", async t => {
  const c = await mountedCard();
  t.after(() => c.activation.abort());
  const card = c.nodes.find(node => node.className === "lh-marimo-card")!;
  const toggle = c.nodes.find(node => node.attributes.get("aria-label") === "Expand visualizer")!;
  let fail = true;
  let hides = 0;
  Object.assign(card, {
    showPopover() { if (fail) throw new Error("unavailable"); },
    hidePopover() { hides++; throw new Error("already hidden"); },
    removeAttribute(name: string) { card.attributes.delete(name); },
  });
  const frame = c.frames[0]!;
  frame.send("lh-marimo-ready");
  assert.deepEqual(c.messages.find(message => message.type === "lh-marimo-layout"),
    { type: "lh-marimo-layout", expanded: false, availableHeight: 0, origin: c.runtime.baseUrl });
  toggle.dispatchEvent(new Event("click"));
  assert.equal(card.attributes.has("popover"), false);
  assert.equal(card.dataset.expanded, "true");
  toggle.dispatchEvent(new Event("click"));
  assert.equal(card.dataset.expanded, undefined);
  assert.equal(frame.removed, false);
  fail = false;
  toggle.dispatchEvent(new Event("click"));
  assert.equal(card.attributes.get("popover"), "manual");
  c.emit({ topic: TOPICS.visualizerUpdated, data: { ...first, revision: 2, routeSlug: "slope-123-v2" } });
  assert.equal(frame.removed, false, "an update leaves the earlier message on the version it describes");
  assert.equal(card.dataset.expanded, "true");
  c.emit({ topic: TOPICS.visualizerUpdated, data: { ...first, revision: 6, routeSlug: "slope-123-v6" } });
  assert.equal(hides, 1);
  assert.equal(card.attributes.has("popover"), false);
  assert.equal(card.dataset.expanded, undefined);
  assert.equal(frame.removed, true);
  assert.equal(c.frames.length, 2);
});

test("the header tracks notebook output, not just a ready runtime or a painted preview", async t => {
  const c = await mountedCard();
  t.after(() => c.activation.abort());
  const dot = c.nodes.find(node => node.className === "lh-marimo-dot")!;
  const frame = c.frames[0]!;
  assert.equal(dot.dataset.state, "loading");
  frame.send("lh-marimo-ready");
  frame.send("lh-marimo-painted");
  assert.equal(dot.dataset.state, "loading");
  c.timers.get(45_000)!();
  assert.equal(dot.dataset.state, "error");
  frame.send("lh-marimo-settled");
  assert.equal(dot.dataset.state, "ready");
  frame.send("lh-marimo-disconnected");
  assert.equal(dot.dataset.state, "error");
  c.emit({ topic: TOPICS.visualizerDeleted, data: { id: first.id } });
  assert.equal(dot.dataset.state, "idle");
});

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

for (const deadline of [10_000, 4500, 45_000]) {
  test(`a ${deadline}ms timeout keeps Retry until late completion on the same frame`, async t => {
    const c = await mountedCard();
    t.after(() => c.activation.abort());
    const f = c.frames[0]!;
    const banner = c.nodes.find(n => n.className === "lh-marimo-banner")!;
    const status = c.nodes.find(n => n.className === "lh-marimo-status")!;
    if (deadline !== 10_000) f.send("lh-marimo-ready");
    if (deadline === 45_000) {
      f.send("lh-marimo-paint");
      assert.equal(status.hidden, false);
      assert.match(c.nodes.find(n => n.className === "lh-marimo-progress")!.textContent, /waiting for notebook output/i);
    }
    c.timers.get(deadline)!();
    const dismiss = c.nodes.find(n => n.textContent === "Dismiss")!;
    assert.equal(dismiss.hidden, true);
    dismiss.dispatchEvent(new Event("click"));
    assert.equal(banner.hidden, false);
    const guidance = c.nodes.find(n => n.className === "lh-marimo-muted")!.textContent;
    assert.match(guidance, /retry/i);
    assert.doesNotMatch(c.nodes.find(n => n.className === "lh-marimo-diagnostic")!.textContent, /retry/i);
    f.send(deadline === 4500 ? "lh-marimo-settled" : "lh-marimo-rendered");
    assert.equal(f.inert, false);
    assert.equal(banner.hidden, true);
    assert.equal(status.hidden, true);
    assert.equal(c.frames.length, 1);
    assert.equal(c.timers.has(45_000), false);
    f.send("lh-marimo-error");
    assert.equal(dismiss.hidden, false);
    dismiss.dispatchEvent(new Event("click"));
    assert.equal(banner.hidden, true);
  });
}

test("an early error cannot be dismissed into a blank frame; a disconnect supersedes it", async t => {
  const c = await mountedCard();
  t.after(() => c.activation.abort());
  const f = c.frames[0]!;
  f.send("lh-marimo-ready");
  f.send("lh-marimo-error");
  assert.equal(c.nodes.find(n => n.className === "lh-marimo-dot")!.dataset.state, "error");
  const dismiss = c.nodes.find(n => n.textContent === "Dismiss")!;
  assert.equal(dismiss.hidden, true);
  dismiss.dispatchEvent(new Event("click"));
  assert.equal(c.nodes.find(n => n.className === "lh-marimo-banner")!.hidden, false);
  f.send("lh-marimo-disconnected");
  c.timers.get(45_000)!();
  assert.ok(c.nodes.some(n => n.textContent === "Reload" && !n.hidden));
  assert.equal(f.inert, true);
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
  c.nodes.find(n => n.title === "Reset all controls")!.dispatchEvent(new Event("click"));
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
    assert.equal(c.frames.length, 0);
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

for (const state of ["output-available", "output-error"]) {
  test(`${state}: consent survives refresh, reports save failure outside details and retries failed refresh`, async t => {
    const c = await mountedCard(false, [first], state, false);
    t.after(() => c.activation.abort());
    const gate = c.nodes.find(n => n.className === "lh-marimo-consent")!;
    const allow = gate.children.find(n => n.textContent.startsWith("Allow local"))!;
    gate.open = true;
    const snapshot = c.store.state;
    const refresh = c.store.resync();
    assert.equal(gate.open, true);
    assert.equal(gate.hidden, false);
    assert.equal(allow.disabled, true);
    c.requests[1]!.resolve(snapshot);
    await refresh;
    assert.equal(gate.open, true);
    assert.equal(allow.disabled, false);
    allow.dispatchEvent(new Event("click"));
    gate.open = false;
    c.requests[2]!.reject(new Error("Permission denied"));
    await flush();
    const result = c.nodes.find(n => n.textContent === "Permission denied")!;
    assert.ok(c.nodes.some(n => n.children.includes(result) && n.children.includes(gate)));
    gate.open = true;
    const failed = c.store.resync();
    c.requests[3]!.reject(new Error("offline"));
    await failed;
    assert.ok(c.nodes.some(n => /couldn't refresh settings/i.test(n.textContent)));
    assert.equal(allow.disabled, true);
    const retry = c.nodes.find(n => n.textContent === "Retry")!;
    assert.equal(retry.hidden, false);
    retry.dispatchEvent(new Event("click"));
    assert.equal(c.requests[4]!.op, RPC_OPS.getState);
    c.requests[4]!.resolve(snapshot);
    await flush();
    assert.equal(allow.disabled, false);
    assert.equal(gate.open, true);
    assert.equal(c.frames.length, 0);
  });
}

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
  assert.equal(off.frames.length, 0);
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
  assert.equal(c.frames.length, 0);
});
