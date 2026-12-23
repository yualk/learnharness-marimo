import assert from "node:assert/strict";
import type { PluginFrontendContext, PluginNotification } from "learnharness-plugin-api";
import { DEFAULT_SETTINGS, PLUGIN_ID, type VisualizerRecord } from "../src/contract.ts";
import { initialState, PluginStore } from "../src/ui-state.ts";
import { toolRenderer } from "../src/ui-card.ts";
export const first: VisualizerRecord = {
  id: "slope-123", revision: 1, title: "Slope", summary: "Rate of change", slug: "slope",
  routeSlug: "slope-123-v1", file: "slope-123-v1.py", packages: ["numpy"], sessionId: "lesson",
  createdAt: "2026-01-01T10:00:00Z", updatedAt: "2026-01-01T10:00:00Z",
};

export function bridge() {
  const activation = new AbortController();
  const requests: { op: string; input: unknown; resolve(value: unknown): void; reject(error: Error): void }[] = [];
  let notify: ((event: PluginNotification) => void) | undefined;
  let resync: (() => void) | undefined;
  const ctx: Pick<PluginFrontendContext, "call" | "signal" | "onNotification" | "onResync"> = {
    signal: activation.signal,
    call<T>(op: string, input?: unknown) { return new Promise<T>((resolve, reject) => requests.push({ op, input, resolve: value => resolve(value as T), reject })); },
    onNotification(listener) { notify = listener; return () => { notify = undefined; }; },
    onResync(listener) { resync = listener; return () => { resync = undefined; }; },
  };
  const store = new PluginStore(ctx);
  return { store, activation, requests, emit(event: Pick<PluginNotification, "topic" | "data">) {
    notify?.({ pluginId: PLUGIN_ID, ...event });
  }, resync: () => resync?.(), connected: () => !!notify || !!resync };
}

// Drive the real card subscription and bridge without running a browser or a Python process.
export async function mountedCard(lazy = false, visualizers: VisualizerRecord[] = [first], state = "output-available",
  trustLocalPython = true, ui?: Parameters<typeof toolRenderer>[2], openSettings?: () => void, hydrate = true) {
  const api = bridge();
  const host = { dark: false, color: "#fff", width: 720 };
  let resize: (() => void) | undefined;
  let changed!: () => void;
  const timers = new Map<number, () => void>();
  let intersect!: (entries: { isIntersecting: boolean }[]) => void;
  let disconnected = false;
  let animation: (() => void) | undefined;
  const traces = new Map<string, { start: number; end: number; detail: { id: number } }>();
  let copied = "";
  const win = Object.assign(new EventTarget(), {
    performance: { now: () => 42, clearMeasures: (name: string) => traces.delete(name),
      measure: (name: string, detail: { start: number; end: number; detail: { id: number } }) => traces.set(name, detail) },
    navigator: { clipboard: { async writeText(text: string) { copied = text; } } },
    requestAnimationFrame(callback: () => void) { animation = callback; return 1; },
    cancelAnimationFrame() { animation = undefined; },
    IntersectionObserver: lazy ? class {
      constructor(callback: typeof intersect) { intersect = callback; }
      observe() {}
      disconnect() { disconnected = true; }
    } : undefined,
    ResizeObserver: class {
      constructor(private callback: (entries: Array<{ contentRect: { width: number } }>) => void) {}
      observe(node: NodeElement) {
        assert.equal(node.className, "lh-marimo-stage");
        resize = () => this.callback([{ contentRect: { width: host.width } }]);
      }
      disconnect() { resize = undefined; }
    },
    MutationObserver: class {
      constructor(callback: () => void) { changed = callback; }
      observe() {}
      disconnect() {}
    },
    getComputedStyle: () => ({ getPropertyValue: (key: string) => key === "--card" ? host.color : "" }),
    setTimeout(callback: () => void, ms: number) { timers.set(ms, callback); return ms; },
    clearTimeout(ms: number) { timers.delete(ms); },
  });
  const frames: NodeElement[] = [];
  const nodes: NodeElement[] = [];
  const messages: { type: string; bg?: string; origin: string }[] = [];
  class NodeElement extends EventTarget {
    ownerDocument = doc;
    dataset: Record<string, string> = {};
    style: { colorScheme?: string; color?: string } = {};
    classList = new Set<string>();
    className = "";
    hidden = false;
    open = false;
    inert = false;
    src = "";
    removed = false;
    contentWindow = { postMessage: (data: { type: string; bg?: string }, origin: string) => messages.push({ ...data, origin }) };
    textContent = "";
    title = "";
    offsetHeight = 28;
    attributes = new Map<string, string>();
    value = "";
    get valueAsNumber() { return this.value === "" ? NaN : Number(this.value); }
    focused = false;
    clicked = false;
    download = "";
    disabled = false;
    referrerPolicy = "";
    focus() { this.focused = true; }
    click() { this.clicked = true; }
    children: NodeElement[] = [];
    replaceChildren(node: NodeElement) {
      this.children = [node];
      this.textContent = node.textContent;
    }
    append(node: NodeElement | string) {
      if (typeof node === "string") { this.textContent += node; return; }
      this.textContent += node.textContent;
      this.children.push(node);
      if (node.src) frames.push(node);
    }
    getBoundingClientRect() { return { width: host.width }; }
    setAttribute(key: string, value: string) { this.attributes.set(key, value); }
    hasPointerCapture() { return true; }
    remove() { this.removed = true; }
    send(type: string, height?: number) {
      win.dispatchEvent(Object.assign(new Event("message"), { source: this.contentWindow,
        origin: new URL(this.src).origin, data: { type, height, message: "Notebook error" } }));
    }
  }
  const warmups: NodeElement[] = [];
  const doc = {
    body: { append(node: NodeElement) { warmups.push(node); } },
    defaultView: win,
    documentElement: { classList: { contains: () => host.dark } },
    createDocumentFragment(): NodeElement { return new NodeElement(); },
    createElement(): NodeElement {
      const node = new NodeElement();
      nodes.push(node);
      return node;
    },
  };
  const runtime = { ...initialState().runtime, phase: "ready", port: 9000, baseUrl: "http://127.0.0.1:9000" };
  if (hydrate) api.requests[0]!.resolve({ ...initialState(), settings: { ...DEFAULT_SETTINGS, trustLocalPython }, runtime: lazy ? initialState().runtime : runtime, visualizers });
  await Promise.resolve();
  const renderer = toolRenderer("visualize", api.store, ui, openSettings);
  renderer.mount(new NodeElement() as unknown as HTMLElement, {
    signal: api.activation.signal, state, output: { ...first, visualizerId: first.id },
  } as Parameters<typeof renderer.mount>[1]);
  return { ...api, traces, copied: () => copied, host, changed, frames, timers, messages, nodes, runtime, doc: doc as unknown as Document, warmups,
    resize: () => resize?.(),
    visible: (isIntersecting: boolean) => { if (!disconnected) intersect([{ isIntersecting }]); },
    paint: () => animation?.(),
  };
}
