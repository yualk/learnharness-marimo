import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import type { PluginUi } from "learnharness-plugin-api";
import { RPC_OPS, TOPICS } from "../src/contract.ts";
import { renderSettings } from "../src/ui-settings.ts";
import { initialState, PluginStore } from "../src/ui-state.ts";
import { bridge } from "./loading-ui-fixture.ts";

test("unloaded rows stay disabled and runtime failures survive notifications until retry", async t => {
  const c = bridge();
  t.after(() => c.activation.abort());
  const nodes: Stub[] = [];
  class Stub extends EventTarget {
    ownerDocument = { createElement: () => { const node = new Stub(); nodes.push(node); return node; } };
    classList = { toggle() {} };
    textContent = ""; disabled = false;
    append() {} remove() {} replaceChildren() {} setAttribute() {}
  }
  let rows: { disabled?: boolean }[] = [];
  let restart!: () => void;
  const component = { update() {} };
  const ui = {
    mountBadge: () => component, mountDisclosure: () => component,
    mountSettingsRows(_: unknown, props: { rows: typeof rows }) {
      rows = props.rows;
      return { update(next: typeof props) { rows = next.rows; } };
    },
    mountButton(_: unknown, props: { onClick(): void }) { restart = props.onClick; return component; },
  };
  // A host can mount between store creation and the first snapshot request.
  c.store.state.loading = false;
  renderSettings(new Stub() as unknown as HTMLElement, c.activation.signal, c.store, ui as unknown as PluginUi);
  assert.ok(rows.length && rows.every(row => row.disabled));
  const snapshot = initialState();
  snapshot.settings = { ...snapshot.settings, trustLocalPython: true };
  snapshot.runtime.pendingPackages = ["pending"];
  c.requests[0]!.resolve(snapshot);
  await flush();
  assert.ok(rows.every(row => !row.disabled));
  const discard = nodes.find(n => n.textContent === "Discard staged packages")!;
  for (const action of [restart, () => discard.dispatchEvent(new Event("click"))]) {
    action();
    const request = c.requests.at(-1)!;
    assert.equal(request.op, action === restart ? RPC_OPS.restart : RPC_OPS.discardStagedPackages);
    request.reject(new Error("Runtime action failed"));
    await flush();
    c.emit({ topic: TOPICS.runtimeStatus, data: { ...snapshot.runtime, progressMessage: "Checking packages" } });
    assert.ok(nodes.some(n => n.textContent === "Runtime action failed"));
    assert.ok(nodes.some(n => n.textContent === "Checking packages"));
    action();
    c.requests.at(-1)!.resolve(snapshot.runtime);
    await flush();
    assert.ok(!nodes.some(n => n.textContent === "Runtime action failed"));
  }
});

test("settings show pending names and restart drift independently, and discard never grants trust or restarts", async () => {
  const controller = new AbortController();
  const nodes: Stub[] = [];
  class Stub extends EventTarget {
    ownerDocument = { createElement: () => { const n = new Stub(); nodes.push(n); return n; } };
    classList = { toggle() {}, add() {} };
    textContent = ""; hidden = false; disabled = false; value = "";
    append() {} remove() {} replaceChildren() {} setAttribute() {}
  }
  const snapshot = initialState();
  snapshot.runtime.pendingPackages = ["staged-only"];
  const calls: string[] = [];
  let notify!: Parameters<ConstructorParameters<typeof PluginStore>[0]["onNotification"]>[0];
  const store = new PluginStore({
    signal: controller.signal, onNotification(fn) { notify = fn; return () => {}; }, onResync() { return () => {}; },
    async call<T>(op: string): Promise<T> { calls.push(op); return snapshot as T; },
  });
  const component = { update() {} };
  const restart = { disabled: false, onClick() {} };
  const ui = { mountBadge: () => component, mountSettingsRows: () => component, mountDisclosure: () => component,
    mountButton(_el: unknown, props: typeof restart) {
      Object.assign(restart, props);
      return { update(next: Partial<typeof restart>) { Object.assign(restart, next); } };
    },
  };
  try {
    renderSettings(new Stub() as unknown as HTMLElement, controller.signal, store, ui as unknown as PluginUi);
    await new Promise(resolve => setImmediate(resolve));
    const discard = nodes.find(n => n.textContent === "Discard staged packages")!;
    assert.equal(discard.disabled, false);
    assert.equal(discard.hidden, false);
    assert.ok(nodes.some(n => n.textContent?.includes("Staged: staged-only.")));
    assert.equal(restart.disabled, true);
    restart.onClick();
    discard.dispatchEvent(new Event("click"));
    // An overlapping click is ignored until the pointer-only RPC finishes.
    discard.dispatchEvent(new Event("click"));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, [RPC_OPS.getState, RPC_OPS.discardStagedPackages]);
    const ready = { ...snapshot.runtime, pendingPackages: [], phase: "ready", progressMessage: "Checking install", restartRequired: true };
    notify({ pluginId: "marimo-visualizer", topic: TOPICS.runtimeStatus, data: ready });
    assert.equal(discard.hidden, true);
    assert.ok(nodes.some(n => n.textContent?.startsWith("Restart required")));
    assert.ok(nodes.some(n => n.textContent === "Checking install"));
    notify({ pluginId: "marimo-visualizer", topic: TOPICS.runtimeStatus, data: { ...ready, restartRequired: false } });
    assert.ok(!nodes.some(n => n.textContent?.startsWith("Restart required")));
  } finally { controller.abort(); }
});
