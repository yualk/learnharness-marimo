import assert from "node:assert/strict";
import test from "node:test";
import type { PluginUi } from "learnharness-plugin-api";
import { RPC_OPS, TOPICS } from "../src/contract.ts";
import { renderSettings } from "../src/ui-settings.ts";
import { initialState, PluginStore } from "../src/ui-state.ts";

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
