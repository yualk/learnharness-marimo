import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, RPC_OPS, TOPICS, type VisualizerRecord } from "../src/contract.ts";
import { initialState, hydrate, reduceNotification } from "../src/ui-state.ts";
import { buildHostThemePalette, resolveDark } from "../src/ui-frame.ts";
import { extractToolDetails, extractToolDiagnostic, isFailedDraft, toolRenderer } from "../src/ui-card.ts";

import { bridge, first, mountedCard } from "./loading-ui-fixture.ts";
const second = { ...first, revision: 2, routeSlug: "slope-123-v2", title: "Tangent" };
const created = { topic: TOPICS.visualizerCreated, data: first };
const updated = { topic: TOPICS.visualizerUpdated, data: second };
const deleted = { topic: TOPICS.visualizerDeleted, data: { id: first.id } };

test("a newer revision replaces the route, without allowing stale create or duplicate updates", () => {
  const old = reduceNotification(initialState(), created);
  const next = reduceNotification(old, updated);
  assert.deepEqual(old.visualizers, [first]);
  assert.deepEqual(next.visualizers, [second]);
  assert.equal(reduceNotification(next, created), next);
  assert.equal(reduceNotification(next, updated), next);
});

test("runtime progress and versioned settings survive delayed updates", () => {
  const runtime = { ...initialState().runtime, phase: "starting", progressMessage: "Loading Python" };
  const settings = { ...DEFAULT_SETTINGS, revision: 8, preferOverDemo: false };
  const state = reduceNotification(initialState(), { topic: TOPICS.runtimeStatus, data: runtime });
  const current = reduceNotification(state, { topic: TOPICS.settingsChanged, data: settings });
  const next = reduceNotification(current, { topic: TOPICS.settingsChanged, data: DEFAULT_SETTINGS });
  assert.equal(next.runtime.progressMessage, "Loading Python");
  assert.equal(next.settings.preferOverDemo, false);
  assert.equal(reduceNotification(next, { topic: "unrelated" }), next);
});

test("hydrate replays changes in delivery order, including deletions", () => {
  const snapshot = { ...initialState(), visualizers: [first] };
  assert.deepEqual(hydrate(initialState(), snapshot, [updated]).visualizers, [second]);
  assert.deepEqual(hydrate(initialState(), snapshot, [updated, deleted]).visualizers, []);
});

test("auto follows host; explicit light and dark override either host theme", () => {
  for (const dark of [true, false]) {
    assert.equal(resolveDark("auto", dark), dark);
    assert.equal(resolveDark("light", dark), false);
    assert.equal(resolveDark("dark", dark), true);
  }
});

test("opposite theme overrides use a complete matching palette without reading host colors", () => {
  const unexpected = () => assert.fail("opposite host colors must not leak into the frame");
  assert.deepEqual(buildHostThemePalette("dark", false, unexpected),
    { dark: true, bg: "#18181b", fg: "#fafafa", border: "#3f3f46", muted: "#27272a", mutedFg: "#a1a1aa" });
  assert.deepEqual(buildHostThemePalette("light", true, unexpected),
    { dark: false, bg: "#ffffff", fg: "#18181b", border: "#e4e4e7", muted: "#f4f4f5", mutedFg: "#52525b" });
});

test("auto and same-theme overrides preserve live custom host colors", () => {
  const styles = () => ({ getPropertyValue: (key: string) => ` ${key} ` });
  for (const dark of [true, false]) {
    for (const mode of ["auto", dark ? "dark" : "light"] as const) {
      assert.deepEqual(buildHostThemePalette(mode, dark, styles), {
        dark, bg: "--card", fg: "--card-foreground", border: "--border", muted: "--muted",
        mutedFg: "--muted-foreground", fontSans: "--font-sans", fontMono: "--font-mono",
      });
      assert.equal(buildHostThemePalette(mode, dark, () => ({
        getPropertyValue: key => key === "--foreground" ? "fallback" : "",
      })).fg, "fallback");
    }
  }
});

test("diagnostics prefer staged errors from details or output and bound untrusted text", () => {
  const state = "output-available";
  const details = { stage: "syntax", error: "Expected <expression>" };
  const result = { details, content: [], isError: false };
  assert.equal(extractToolDiagnostic({ state, result }), "syntax: Expected <expression>");
  assert.equal(extractToolDiagnostic({ state, output: details }), "syntax: Expected <expression>");
  const output = { stage: "runtime", error: "x".repeat(500) };
  assert.equal(extractToolDiagnostic({ state, output }), `runtime: ${"x".repeat(299)}…`);
  assert.equal(extractToolDetails({ state, output, result: { ...result, details: { ...first, visualizerId: first.id } } }), null);
});

test("only a draft that failed validation is shown quietly", () => {
  const output = { stage: "runtime", error: "NameError" };
  assert.equal(isFailedDraft({ state: "output-available", output }), true);
  assert.equal(isFailedDraft({ state: "output-error", errorText: "Local Python is off", output }), false);
  assert.equal(isFailedDraft({ state: "output-available", output: first }), false);
});

test("failed calls fall back to errorText or native text; successful calls have no diagnostic", () => {
  assert.equal(extractToolDiagnostic({ state: "output-error", errorText: "Kernel stopped", output: { stage: "server" } }),
    "server: Kernel stopped");
  const result = { isError: true, details: {}, content: [{ type: "text" as const, text: "Import failed" }] };
  assert.equal(extractToolDiagnostic({ state: "output-available", result }), "Visualizer error: Import failed");
  assert.equal(extractToolDiagnostic({ state: "output-available", output: first }), null);
});

test("tool renderer accepts output or native result details but rejects failed, streaming and invalid results", () => {
  const output = { ...first, visualizerId: first.id };
  const result = { details: output, content: [], isError: false };
  const state = "output-available";
  assert.equal(extractToolDetails({ state, output }), output);
  assert.equal(extractToolDetails({ state, result }), output);
  assert.equal(extractToolDetails({ state, result: { ...result, isError: true } }), null);
  for (const phase of ["input-streaming", "input-available", "output-error"] as const) {
    assert.equal(extractToolDetails({ state: phase, output }), null);
  }
  assert.equal(extractToolDetails({ state, output: { ...output, routeSlug: "../other" } }), null);
  assert.equal(extractToolDetails({ state, output: { ...output, error: "invalid syntax" } }), null);
});

function inlineNotebook(frameMs = 0) {
  const motion = Object.assign(new EventTarget(), { matches: false });
  const source = readFileSync(new URL("../src/runtime/host-bridge.ts", import.meta.url), "utf8");
  const script = source.match(/<script>([\s\S]*?lh-marimo-ready[\s\S]*?)<\/script>/)![1]!;
  const win = Object.assign(new EventTarget(), { innerWidth: 720 });
  const heights: number[] = [];
  const messages: string[] = [];
  const parent = { postMessage: (msg: { type: string; height?: number }) => {
    messages.push(msg.type);
    if (msg.height) heights.push(msg.height);
  } };
  const capture = new EventTarget();
  const properties = new Map<string, string>();
  const root = { classList: { toggle() {}, contains: () => true }, dataset: {},
    style: { setProperty: properties.set.bind(properties), removeProperty: properties.delete.bind(properties) } };
  const app = { isConnected: true, scrollHeight: 400, busy: "", ready: false,
    querySelector: (selector: string) => !!app.busy && selector.includes(app.busy),
    querySelectorAll: (selector: string) => app.ready && selector.startsWith(".marimo-cell,") ? [{
      querySelectorAll: (query: string) => query.startsWith("canvas") ? [{
        closest: () => null, querySelector: () => null, getBoundingClientRect: () => ({ height: 40 }), checkVisibility: () => true,
      }] : [],
    }] : [],
    getBoundingClientRect: () => ({ height: app.ready ? 400 : 0 }) };
  let now = 0, id = 0;
  const timers = new Map<number, { at: number; fire: () => void }>();
  function tick(ms: number) {
    const end = now + ms;
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      timers.delete(next[0]);
      now = next[1].at;
      next[1].fire();
    }
    now = end;
  }
  let observe!: () => void;
  const widgets: Widget[] = [];
  class Widget {
    isConnected = true;
    width = 0;
    height = 0;
    classes = new Set<string>();
    classList = {
      add: this.classes.add.bind(this.classes), contains: this.classes.has.bind(this.classes),
      remove: (...names: string[]) => names.forEach(name => this.classes.delete(name)),
      toggle: (name: string, on: boolean) => on ? this.classes.add(name) : this.classes.delete(name),
    };
    properties = new Map<string, string>();
    style = { minHeight: "", setProperty: this.properties.set.bind(this.properties), removeProperty: this.properties.delete.bind(this.properties) };
    shadowRoot = { querySelector: () => this.plot, adoptedStyleSheets: [] };
    constructor(readonly localName: string, public plot?: object, readonly paired = false) {}
    matches(selector: string) { return selector.includes(this.localName); }
    closest() { return this.paired ? this : null; }
    getBoundingClientRect() {
      return { width: this.classes.has("lh-single-plot") ? Math.min(this.width, 1056) : this.width, height: this.height };
    }
    resize(width: number, height = 0) {
      this.width = width;
      this.height = height;
      observers.get(this)!([{ target: this, contentRect: { width, height } }]);
    }
    sizeChanged() {
      mutations.get(this.shadowRoot)!([{ type: "attributes", addedNodes: [] }]);
    }
    figureChanged() {
      mutations.get(this.shadowRoot)!([{ addedNodes: [{ matches: selector => selector.includes(".main-svg") }] }]);
    }
  }
  type PlotResize = (entries: { target: Widget; contentRect: { width: number; height: number } }[]) => void;
  type Mutation = (records: { type?: string; target?: object; addedNodes: Pick<Widget, "matches">[] }[]) => void;
  const observers = new Map<Widget, PlotResize>();
  const mutations = new Map<object, Mutation>();
  const timer = (fire: () => void, ms = 0) => { timers.set(++id, { at: now + ms, fire }); return id; };
  function interval(fire: () => void, ms: number) {
    const key = ++id;
    function repeat() { timers.set(key, { at: now + ms, fire: repeat }); fire(); }
    timers.set(key, { at: now + ms, fire: repeat });
    return key;
  }
  runInNewContext(script, {
    window: win, parent, Event,
    addEventListener(type: string, handler: EventListener, useCapture: boolean) {
      (type === "keydown" && useCapture ? capture : win).addEventListener(type, handler);
    },
    location: { search: "" }, URLSearchParams, HTMLElement: Widget, CSS: { supports: () => true },
    CSSStyleSheet: class { replaceSync() {} },
    document: { addEventListener() {}, documentElement: root, body: root, readyState: "complete", getElementById: () => app,
      querySelector: (selector: string) => app.busy && selector.includes(app.busy),
      querySelectorAll: (selector: string) => widgets.filter(widget => widget.matches(selector)) },
    ResizeObserver: class {
      constructor(private callback: PlotResize & (() => void)) {}
      observe(node: object) {
        if (node === app) observe = this.callback;
        else if (node instanceof Widget) observers.set(node, this.callback);
      }
    },
    MutationObserver: class {
      constructor(private callback: Mutation) {}
      observe(node: object) { mutations.set(node, this.callback); }
    },
    matchMedia: () => motion,
    requestAnimationFrame: (fire: (now: number) => void) => timer(() => fire(now), frameMs), cancelAnimationFrame: timers.delete.bind(timers),
    setTimeout: timer, clearTimeout: timers.delete.bind(timers), setInterval: interval, clearInterval: timers.delete.bind(timers), performance: { now: () => now },
  });
  tick(0);
  return { app, heights, tick, win, properties, parent, messages, timers, motion,
    textChanged(target: object) { mutations.get(root)!([{ type: "characterData", target, addedNodes: [] }]); },
    changed() { mutations.get(root)!([{ addedNodes: [] }]); },
    notify(type: string) {
      win.dispatchEvent(Object.assign(new Event("message"), { source: parent, data: { type } }));
    },
    disconnect() {
      mutations.get(root)!([{ addedNodes: [Object.assign({
        matches: (selector: string) => selector.includes("disconnected-indicator"),
      }, { nodeType: 1 })] }]);
    },
    escape(selector: string, prevented = false) {
      const event = Object.assign(new Event("keydown", { cancelable: true }), {
        key: "Escape", composedPath: () => [{ matches: (css: string) => css.split(", ").includes(selector) }],
      });
      if (prevented) event.preventDefault();
      capture.dispatchEvent(event);
      win.dispatchEvent(event);
    },
    mountWidget(name: string, plot?: object, paired = false) {
      const target = new Widget(name, plot, paired);
      widgets.push(target);
      mutations.get(root)!([{ addedNodes: [target] }]);
      return target;
    },
    layout(expanded: boolean, availableHeight = 0) {
      win.dispatchEvent(Object.assign(new Event("message"), {
        source: parent, data: { type: "lh-marimo-layout", expanded, availableHeight },
      }));
      tick(0);
    },
    measure(height: number) { app.scrollHeight = height; observe(); tick(0); } };
}

test("settlement confirms 250ms after the last busy state and cancels its cutoff", () => {
  const { app, changed, messages, tick, timers } = inlineNotebook();
  app.ready = true;
  changed();
  tick(249);
  assert.ok(messages.includes("lh-marimo-painted"));
  app.busy = "aria-busy";
  changed();
  tick(10);
  app.busy = "";
  changed();
  tick(249);
  assert.ok(!messages.includes("lh-marimo-settled"));
  tick(1);
  assert.equal(messages.at(-1), "lh-marimo-settled");
  assert.equal(timers.size, 0);
});

test("parked notebooks defer sizing until resume but still report a lost kernel", () => {
  const { measure, notify, tick, heights, messages, disconnect } = inlineNotebook();
  measure(300);
  notify("lh-marimo-parked");
  measure(720);
  tick(600);
  assert.deepEqual(heights, [400]);
  notify("lh-marimo-resumed");
  tick(0);
  assert.deepEqual(heights, [400, 720]);
  notify("lh-marimo-parked");
  disconnect();
  disconnect();
  assert.equal(messages.filter(type => type === "lh-marimo-disconnected").length, 1);
});

test("shadow plots follow their container without resetting ranges or overriding explicit sizing", () => {
  const { win, mountWidget, tick } = inlineNotebook();
  const layout = { width: 956, autosize: true, xaxis: { domain: [0, .6] }, xaxis2: { domain: [.7, 1] }, showlegend: true };
  const plot = { _fullLayout: layout, layout: { yaxis2: { title: { text: "Magnitude" } } } };
  const updates: object[] = [];
  Object.assign(win, { Plotly: { relayout(target: object, changes: object) {
    assert.equal(target, plot);
    updates.push(structuredClone(changes));
  } } });
  const widget = mountWidget("marimo-plotly", plot);
  const resize = (width: number) => widget.resize(width);
  resize(956.25);
  tick(0);
  resize(0);
  tick(0);
  resize(360);
  resize(296);
  assert.deepEqual(updates, []);
  tick(0);
  layout.width = 296;
  resize(296);
  tick(0);
  resize(956);
  tick(0);
  layout.autosize = false;
  resize(420);
  tick(0);
  assert.deepEqual(updates, [
    { autosize: true, legend: { orientation: "h", y: -.4 }, "yaxis2.side": "right" },
    { autosize: true, legend: null, "yaxis2.side": null },
  ]);
});

test("managed plots reserve authored height, re-lock React updates and restore inline sizing after Exit", async () => {
  const { win, parent, mountWidget, layout, tick, heights, app, measure } = inlineNotebook();
  const meta = { lhAutoHeight: true, lhBaseHeight: 380 };
  const plot = { layout: { autosize: true, height: 380 }, _fullLayout: { meta, autosize: true, height: 380 } };
  const widget = mountWidget("marimo-plotly", undefined, true);
  const updates: object[] = [];
  let nudges = 0;
  win.addEventListener("resize", () => nudges++);
  Object.assign(win, { Plotly: { relayout(target: typeof plot, changes: { height: number }) {
    assert.equal(widget.classes.has("lh-managed"), true);
    assert.equal(widget.properties.get("--lh-plot-height"), `${changes.height}px`);
    updates.push(structuredClone(changes));
    Object.assign(target.layout, changes);
    Object.assign(target._fullLayout, changes);
    app.scrollHeight = changes.height + 40;
  } } });
  widget.resize(548);
  tick(0);
  widget.plot = plot;
  widget.figureChanged();
  tick(0);
  const inline = { autosize: false, width: 548, height: 380 };
  assert.deepEqual(updates, [inline]);
  await flush();
  plot.layout = { autosize: true, height: 380 };
  widget.resize(548, 380);
  tick(0);
  assert.equal(updates.length, 1, "height-only notifications must not trigger Plotly");
  widget.figureChanged();
  tick(0);
  assert.deepEqual(updates, [inline, inline]);
  win.dispatchEvent(Object.assign(new Event("message"), { source: parent, data: { type: "lh-marimo-relayout" } }));
  tick(0);
  assert.equal(updates.length, 2, "already locked");
  assert.equal(nudges, 0);
  layout(true, 900);
  assert.deepEqual(updates.at(-1), { ...inline, height: 400 });
  measure(910);
  tick(300);
  assert.deepEqual(heights, [400, 420]);
  layout(false);
  assert.deepEqual(updates.at(-1), inline);
  assert.deepEqual(heights, [400, 420]);
  // Cross the breakpoint with real resizes; one-pixel observer jitter is ignored.
  for (const [width, height] of [[439, 373], [320, 272], [440, 380]] as const) {
    widget.resize(width);
    tick(0);
    assert.deepEqual(updates.at(-1), { autosize: false, width, height });
  }
});

test("afterplot re-locks a reused plot after React resets it, without reacting to our own relayout", async () => {
  const { win, mountWidget, tick } = inlineNotebook();
  const listeners: Array<() => void> = [];
  const plot = Object.assign(new EventTarget(), {
    layout: { autosize: true, height: 340 },
    _fullLayout: { meta: { lhAutoHeight: true, lhBaseHeight: 340 }, height: 340, width: 1000 },
    on(type: string, listener: () => void) { if (type === "plotly_afterplot") listeners.push(listener); },
  });
  const widget = mountWidget("marimo-plotly", plot);
  const updates: object[] = [];
  Object.assign(win, { Plotly: { async relayout(_: object, changes: object) {
    updates.push(structuredClone(changes));
    await Promise.resolve();
    if (updates.length <= 4) listeners.forEach(listener => listener());
    tick(0);
    Object.assign(plot.layout, changes);
    Object.assign(plot._fullLayout, changes);
  } } });
  const locked = { autosize: false, height: 401, width: 1000 };
  widget.resize(1000);
  tick(0);
  await flush();
  assert.deepEqual(updates, [locked]);
  plot.layout = { autosize: true, height: 340 };
  plot._fullLayout.height = 340;
  listeners.forEach(listener => listener());
  tick(0);
  await flush();
  assert.deepEqual(updates, [locked, locked]);
  assert.equal(plot._fullLayout.height, 401);
  plot._fullLayout.height = 340;
  plot.dispatchEvent(new Event("plotly_afterplot"));
  tick(0);
  await flush();
  assert.deepEqual(updates, [locked, locked, locked]);
  plot._fullLayout.width = 980;
  widget.sizeChanged();
  tick(0);
  await flush();
  assert.deepEqual(updates, [locked, locked, locked, locked]);
  assert.equal(listeners.length, 1);
});

test("expanded Escape reaches the host before a slider consumes it but respects popup controls", () => {
  const { win, messages, layout, escape } = inlineNotebook();
  layout(true, 900);
  messages.length = 0;
  win.addEventListener("keydown", event => { event.preventDefault(); messages.push("bubble"); });
  escape("marimo-slider");
  escape("marimo-slider", true);
  escape('[role="dialog"]');
  escape("select");
  assert.deepEqual(messages, ["lh-marimo-escape", "bubble", "lh-marimo-escape", "bubble", "bubble", "bubble"]);
  layout(false);
  messages.length = 0;
  escape("marimo-slider", true);
  assert.deepEqual(messages, ["bubble"]);
});

test("single plot dimensions use the post-toggle width and expanded budget", () => {
  const { win, mountWidget, layout, tick } = inlineNotebook();
  const plot = { layout: { autosize: false }, _fullLayout: { autosize: false, meta: { lhAutoHeight: true, lhBaseHeight: 380 } } };
  const updates: object[] = [];
  Object.assign(win, { Plotly: { relayout(_: object, changes: object) { updates.push(structuredClone(changes)); } } });
  const widget = mountWidget("marimo-plotly", plot);
  widget.resize(1400);
  tick(0);
  layout(true, 900);
  layout(false);
  const inline = { autosize: false, width: 1056, height: 440 };
  assert.deepEqual(updates, [inline, { autosize: false, width: 1400, height: 576 }, inline]);
  layout(true, 1200);
  assert.deepEqual(updates.at(-1), { ...inline, width: 1400, height: 680 });
  layout(false);
  for (const [width, height] of [[759, 395], [240, 240], [760, 380]] as const) {
    widget.resize(width);
    tick(0);
    assert.deepEqual(updates.at(-1), { autosize: false, width, height });
  }
});

function managedPlot() {
  const page = inlineNotebook();
  const drawn: { layout: any }[] = [];
  const relayouts: any[] = [];
  const plot: any = { layout: {}, _fullLayout: undefined };
  const Plotly = {
    react(gd: any, _data: unknown, layout: any) {
      drawn.push({ layout });
      gd.layout = layout;
      gd._fullLayout = { ...layout, xaxis: { ...layout.xaxis, type: "linear" } };
      return Promise.resolve(gd);
    },
    relayout(_gd: any, changes: any) { relayouts.push(structuredClone(changes)); return Promise.resolve(); },
  };
  Object.assign(page.win, { Plotly });
  const widget = page.mountWidget("marimo-plotly", plot, true);
  plot.getRootNode = () => ({ host: widget });
  return { ...page, Plotly, drawn, relayouts, plot, widget };
}

const headedFigure = () => ({
  data: [{ name: "Observed intensity", y: [1, 2] }, { name: "Diffraction envelope", y: [2, 1] }] as Record<string, unknown>[],
  layout: { title: { text: "Detector screen view for one chosen wavelength" }, font: { size: 13 }, margin: { t: 72, l: 56, r: 18 },
    legend: { orientation: "h", y: 1.02 }, xaxis: { title: { text: "Angle" } } as Record<string, unknown>, meta: { lhAutoHeight: true, lhBaseHeight: 300 } },
});

test("narrow charts wrap titles above every legend row and restore them when widened", async () => {
  const { Plotly, drawn, relayouts, plot, widget, tick } = managedPlot();
  widget.resize(280);
  tick(0);
  const { data, layout } = headedFigure();
  await Plotly.react(plot, data, layout);
  const fitted = drawn[0]!.layout;
  assert.equal(fitted.title.text.replaceAll("<br>", " "), layout.title.text);
  assert.match(fitted.title.text, /<br>/);
  assert.ok(fitted.title.pad.t > 0);
  assert.ok(fitted.margin.t > 72);
  assert.equal(fitted.height, 240 + fitted.margin.t - 72, "the plot area keeps its height");
  assert.equal(layout.margin.t, 72, "the authored figure is unchanged");
  await new Promise(resolve => setImmediate(resolve));
  widget.resize(900);
  tick(0);
  const wide = relayouts.at(-1);
  assert.equal(wide["title.text"], layout.title.text);
  assert.equal(wide["title.pad.t"], 0);
  assert.equal(wide["margin.t"], 72);
});

test("identical chart renders draw once, while changed or later renders still draw", async () => {
  const { Plotly, drawn, plot, widget, tick } = managedPlot();
  widget.resize(900);
  tick(0);
  const quiet = { displayModeBar: false };
  const react = Plotly.react as (gd: unknown, data: unknown, layout: unknown, config: unknown) => Promise<unknown>;
  const first = headedFigure();
  await react(plot, first.data, first.layout, quiet);
  const repeat = headedFigure();
  repeat.layout.xaxis.type = "linear";
  repeat.data[0]!._inputArray = [1, 2];
  assert.equal(await react(plot, repeat.data, repeat.layout, quiet), plot);
  assert.equal(drawn.length, 1, "Plotly's cached fields do not force a redraw");
  const changed = headedFigure();
  changed.data[0]!.y = [1, 3];
  await react(plot, changed.data, changed.layout, quiet);
  assert.equal(drawn.length, 2);
  tick(300);
  await react(plot, changed.data, changed.layout, quiet);
  assert.equal(drawn.length, 3);
  await react(plot, changed.data, changed.layout, {});
  await react(plot, changed.data, changed.layout, {});
  assert.equal(drawn.length, 5, "charts with their own controls are never skipped");
});

test("comparison images reserve decoded height through reloads but release it on width changes", () => {
  const { mountWidget, tick } = inlineNotebook();
  const widget = mountWidget("marimo-image-comparison");
  widget.resize(320, 160);
  widget.resize(320, 29);
  assert.equal(widget.style.minHeight, "160px");
  assert.equal(widget.properties.get("--lh-img-compare-height"), "160px");
  widget.resize(320, 160);
  widget.resize(440, 160);
  assert.equal(widget.style.minHeight, "");
  assert.equal(widget.properties.has("--lh-img-compare-height"), false);
  widget.resize(440, 220);
  tick(0);
  assert.equal(widget.style.minHeight, "220px");
  assert.equal(widget.properties.get("--lh-img-compare-height"), "220px");
});

test("formula widgets keep intrinsic width and comparison sliders fill the host", () => {
  const source = readFileSync(new URL("../src/runtime/host-bridge.ts", import.meta.url), "utf8");
  const css = source.match(/<style id="lh-widget-styles">([\s\S]*?)<\/style>/)![1]!;
  const formulas = css.match(/\.latex-tangle,\s*\.formula-animation\s*\{([^}]*)\}/)![1]!;
  assert.doesNotMatch(formulas, /container-type:\s*inline-size/);
  assert.match(formulas, /min-width:\s*min\(100%, 260px\)/);
  const comparison = css.match(/:host\(marimo-image-comparison\) img-comparison-slider\s*\{([^}]*)\}/)![1]!;
  assert.match(comparison, /display:\s*block !important/);
  assert.match(comparison, /width:\s*100% !important/);
});

test("inline height ignores transient growth and shrink during scrubs, then settles after release", () => {
  for (const end of ["pointerup", "pointercancel", "blur", "pointermove"]) {
    const { win, heights, measure, tick, app } = inlineNotebook();
    win.dispatchEvent(new Event("pointerdown"));
    measure(320);
    tick(600);
    assert.deepEqual(heights, [400]);
    measure(1200);
    tick(400);
    win.dispatchEvent(Object.assign(new Event(end), { buttons: 0 }));
    tick(200);
    measure(464);
    tick(149);
    assert.deepEqual(heights, [400]);
    measure(300);
    app.busy = ".running-app-icon";
    tick(700);
    app.busy = 'aria-busy';
    tick(400);
    assert.deepEqual(heights, [400]);
    app.busy = "";
    measure(360);
    tick(250);
    measure(340);
    tick(299);
    assert.deepEqual(heights, [400]);
    tick(1);
    assert.deepEqual(heights, [400, 340]);
  }
});

test("release commits genuine growth even without another layout notification", () => {
  const { win, heights, measure, tick } = inlineNotebook();
  win.dispatchEvent(new Event("pointerdown"));
  measure(560);
  win.dispatchEvent(new Event("pointerup"));
  tick(349);
  assert.deepEqual(heights, [400]);
  tick(1);
  assert.deepEqual(heights, [400, 560]);
});

test("inline height ignores sub-8px shrink and 1px noise, honors >=2px positive growth and width changes", () => {
  const { heights, measure, win, tick } = inlineNotebook();
  measure(393);
  tick(500);
  measure(401);
  win.dispatchEvent(new Event("resize"));
  tick(500);
  assert.deepEqual(heights, [400]);
  measure(407);
  tick(0);
  assert.deepEqual(heights, [400, 407]);
  win.innerWidth = 360;
  win.dispatchEvent(new Event("resize"));
  tick(0);
  assert.deepEqual(heights, [400, 407]);
});

test("Plotly.react wrapper supplies exact managed dimensions before draw and ignores unmanaged/opted-out plots", () => {
  const { win, mountWidget, tick } = inlineNotebook();
  const seen: Array<Record<string, unknown>> = [];
  const relayouts: unknown[] = [];
  const plot = Object.assign(new EventTarget(), {
    layout: { autosize: true, height: 380 },
    _fullLayout: { meta: { lhAutoHeight: true, lhBaseHeight: 380 }, height: 380, width: 548 },
  });
  const widget = mountWidget("marimo-plotly", plot, true);
  Object.assign(plot, { getRootNode: () => ({ host: widget }) });
  Object.assign(win, {
    Plotly: {
      react(_gd: unknown, _data: unknown, layout: Record<string, unknown>) { seen.push(structuredClone(layout)); },
      relayout(_gd: unknown, update: unknown) { relayouts.push(update); },
    },
  });
  widget.resize(548);
  tick(0);
  relayouts.length = 0;
  const plotly = (win as unknown as { Plotly: { react: (gd: unknown, d: unknown[], l: Record<string, unknown>, c: object) => void } }).Plotly;
  plotly.react(plot, [], { autosize: true, height: 380, meta: { lhAutoHeight: true, lhBaseHeight: 380 } }, {});
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.autosize, false);
  assert.equal(seen[0]!.width, 548);
  assert.equal(seen[0]!.height, 380);
  assert.equal(widget.properties.get("--lh-plot-height"), "380px");
  assert.equal(widget.classes.has("lh-managed"), true);
  assert.equal(relayouts.length, 0);

  // Explicit opt-out clears managed state and passes through untouched
  plotly.react(plot, [], { autosize: true, height: 220, meta: { lhAutoHeight: false } }, {});
  assert.equal(seen[1]!.autosize, true);
  assert.equal(seen[1]!.height, 220);
  assert.equal(widget.classes.has("lh-managed"), false);
  assert.equal(widget.properties.has("--lh-plot-height"), false);
});

test("axis-overlap bottom margin floor is cached pre-draw so drags never bounce vertically", async () => {
  const { win, mountWidget, tick } = inlineNotebook();
  const seen: Array<Record<string, any>> = [];
  const relayouts: Array<Record<string, any>> = [];
  let currentMarginB = 40;
  let currentStandoff = 12;
  const plot = Object.assign(new EventTarget(), {
    layout: { autosize: true, height: 360, margin: { b: 40 }, xaxis: { title: { text: "Logit push" } } },
    _fullLayout: { meta: { lhAutoHeight: true, lhBaseHeight: 360 }, height: 360, width: 520, margin: { b: 40 }, xaxis: { title: { text: "Logit push", standoff: 12 } } },
    // Simulate a tight x-axis where b=40 leaves only 2px gap between tick and title, but b>=46 gives >=8px gap.
    querySelector: (sel: string) => sel.includes("xtitle") ? { getBoundingClientRect: () => ({ top: currentMarginB >= 46 ? 346 : 340, height: 14 }) } : null,
    querySelectorAll: (sel: string) => sel.includes("xtick") ? [{ getBoundingClientRect: () => ({ bottom: 338, height: 12 }) }] : [],
  });
  const widget = mountWidget("marimo-plotly", plot, true);
  Object.assign(plot, { getRootNode: () => ({ host: widget }) });
  Object.assign(win, {
    Plotly: {
      react(_gd: unknown, _data: unknown, layout: Record<string, any>) {
        seen.push(structuredClone(layout));
        currentMarginB = Number(layout.margin?.b ?? 48);
        currentStandoff = Number(layout.xaxis?.title?.standoff ?? 12);
        plot._fullLayout.margin.b = currentMarginB;
        plot._fullLayout.xaxis.title.standoff = currentStandoff;
      },
      relayout(_gd: unknown, update: Record<string, any>) {
        relayouts.push(structuredClone(update));
        if (update["margin.b"] != null) { currentMarginB = Number(update["margin.b"]); plot._fullLayout.margin.b = currentMarginB; }
        if (update["xaxis.title.standoff"] != null) { currentStandoff = Number(update["xaxis.title.standoff"]); plot._fullLayout.xaxis.title.standoff = currentStandoff; }
      },
    },
  });
  widget.resize(520);
  tick(0);
  await Promise.resolve();
  relayouts.length = 0;
  currentMarginB = 40;
  plot._fullLayout.margin.b = 40;
  const plotly = (win as unknown as { Plotly: { react: (gd: unknown, d: unknown[], l: Record<string, any>, c: object) => void } }).Plotly;
  // First draw with tight author margin.b=40: fixAxisOverlap already cached floorB >= 46 on initial fit,
  // or corrects it once on first react — either way, subsequent drags apply floorB pre-draw with 0 relayouts!
  plotly.react(plot, [{ x: [0, 1], y: [0, 1] }], { autosize: true, height: 360, margin: { b: 40 }, xaxis: { title: { text: "Logit push" } }, meta: { lhAutoHeight: true, lhBaseHeight: 360 } }, {});
  await Promise.resolve();
  const floorB = Number(seen.at(-1)!.margin?.b >= 46 ? seen.at(-1)!.margin.b : relayouts[0]?.["margin.b"]);
  assert.ok(floorB >= 46, `expected bumped margin.b >= 46, got ${floorB}`);

  // Subsequent drag ticks with the same tight author margin.b=40 apply the cached floor PRE-DRAW with 0 relayout bounces!
  relayouts.length = 0;
  for (let step = 1; step <= 4; step++) {
    plotly.react(plot, [{ x: [0, 1], y: [0, step] }], { autosize: true, height: 360, margin: { b: 40 }, xaxis: { title: { text: "Logit push" } }, meta: { lhAutoHeight: true, lhBaseHeight: 360 } }, {});
    await Promise.resolve();
    assert.equal(seen.at(-1)!.margin.b, floorB, `drag tick ${step} must draw with cached margin.b pre-draw`);
  }
  assert.equal(relayouts.length, 0, "drags must trigger zero post-draw fixAxisOverlap relayouts");
});

test("Plotly commits once, then SVG marks chase monotonically and restore exact literals", async () => {
  const { win, mountWidget, tick, notify, motion } = inlineNotebook(16);
  let writes = 0, relayouts = 0, pending: Promise<void> | undefined;
  const commits: number[] = [];
  class Mark {
    raw = "";
    firstChild = { nodeType: 3, data: "" };
    constructor(readonly attr: string) {}
    getAttribute(name: string) { return name === this.attr ? this.raw : null; }
    setAttribute(name: string, value: string) { assert.equal(name, this.attr); writes++; this.raw = value; }
  }
  const elements = new Map([
    [".barlayer .trace .point path", "d"], [".barlayer .trace text.bartext", "transform"],
    [".scatterlayer .trace .lines path.js-line", "d"], [".scatterlayer .trace .points path.point", "transform"],
    [".shapelayer path", "d"],
  ].map(([selector, attr]) => [selector!, new Mark(attr!)] as const));
  const marks = [...elements.values()];
  const label = marks[1]!.firstChild;
  const plot = Object.assign(new EventTarget(), {
    isConnected: true, layout: {}, _fullLayout: { height: 360, width: 520, yaxis: { range: [0, 100] } },
    querySelector: (s: string) => s === ".main-svg" ? {} : null,
    querySelectorAll: (s: string) => elements.has(s) ? [elements.get(s)] : [],
  });
  const widget = mountWidget("marimo-plotly", plot);
  Object.assign(plot, { getRootNode: () => ({ host: widget }) });
  const exact = (n: number) => marks.map(m => m.attr === "d" ? `M${n}.00,0L2,3` : `translate(${n}.00,0)`);
  const api = {
    react(_gd: object, data: { y: number[] }[], layout: typeof plot._fullLayout, _config: object) {
      const n = data[0]!.y[0]!;
      commits.push(n);
      plot._fullLayout = layout;
      exact(n).forEach((raw, i) => { marks[i]!.raw = raw; });
      label.data = `+${n}.0%`;
      return pending;
    },
    relayout() { relayouts++; },
  };
  Object.assign(win, { Plotly: api });
  widget.resize(520);
  tick(32);
  relayouts = 0;
  const draw = (n: number, max = 100) => api.react(plot, [{ y: [n] }], { height: 360, width: 520, yaxis: { range: [0, max] } }, {});
  const stats = (win as typeof win & { __lhSmoothStats: { frames: number; activePlots: number } });
  const values = () => [...marks.map(m => Number(m.raw.match(/[\d.]+/)![0])), parseFloat(label.data)];
  function restored(n: number) {
    assert.deepEqual(marks.map(m => m.raw), exact(n));
    assert.equal(label.data, `+${n}.0%`);
    assert.equal(stats.__lhSmoothStats.activePlots, 0);
  }
  draw(0);
  draw(80);
  let prev = values();
  assert.ok(prev.every(v => v > 0 && v < 80));
  for (let i = 0; i < 20; i++) {
    tick(16);
    const frame = values();
    assert.ok(frame.every((v, j) => v >= prev[j]! && v <= 80));
    if (!i) assert.ok(frame.every((v, j) => v > prev[j]! && v < 80));
    prev = frame;
  }
  restored(80);
  assert.deepEqual(commits, [0, 80]);
  assert.equal(relayouts, 0);
  const settled = [writes, stats.__lhSmoothStats.frames];
  tick(160);
  assert.deepEqual([writes, stats.__lhSmoothStats.frames], settled);
  draw(30, 200);
  restored(30);
  assert.equal(writes, settled[0]);
  draw(90, 200);
  const before = values();
  draw(0, 200);
  assert.ok(values().every((v, i) => v > 0 && v < before[i]!));
  plot.dispatchEvent(new Event("pointerenter"));
  restored(0);
  draw(60, 200);
  assert.equal(stats.__lhSmoothStats.activePlots, 1);
  motion.matches = true;
  motion.dispatchEvent(new Event("change"));
  restored(60);
  const reduced = writes;
  draw(20, 200);
  tick(64);
  restored(20);
  assert.equal(writes, reduced);
  motion.matches = false;
  motion.dispatchEvent(new Event("change"));
  pending = Promise.resolve();
  const stale = draw(80, 200);
  pending = undefined;
  draw(40, 200);
  const latest = values();
  await stale;
  assert.deepEqual(values(), latest);
  assert.equal(stats.__lhSmoothStats.activePlots, 1);
  notify("lh-marimo-parked");
  restored(40);
  assert.deepEqual(commits, [0, 80, 30, 90, 0, 60, 20, 80, 40]);
  assert.equal(relayouts, 0);
});

test("afterplot blends before react resolves and delayed shape relayout does not restart markers", async () => {
  const { win, mountWidget, tick } = inlineNotebook(16);
  const mark = (raw: string) => ({
    raw,
    getAttribute() { return this.raw; },
    setAttribute(_name: string, value: string) { this.raw = value; },
  });
  const marker = mark("translate(0,0)"), shape = mark("M0,0V50");
  const plot = Object.assign(new EventTarget(), {
    isConnected: true, _fullLayout: { width: 520, height: 360 }, layout: {},
    on(name: string, fn: EventListener) { plot.addEventListener(name, fn); },
    querySelector: (s: string) => s === ".main-svg" ? {} : null,
    querySelectorAll: (s: string) => s.endsWith("path.point") ? [marker] : s === ".shapelayer path" ? [shape] : [],
  });
  const widget = mountWidget("marimo-plotly", plot);
  Object.assign(plot, { getRootNode: () => ({ host: widget }) });
  let afterReact = "", afterRelayout = "", markerAtRelayout = "";
  const api = {
    react(_gd: object, data: { x: number[] }[], _layout: object, _config: object) {
      marker.raw = `translate(${data[0]!.x[0]},0)`;
      plot.dispatchEvent(new Event("plotly_afterplot"));
      afterReact = marker.raw;
      return Promise.resolve();
    },
    relayout(_gd: object, update: { shapes?: { x0: number }[] }) {
      if (!update.shapes) return;
      shape.raw = `M${update.shapes[0]!.x0},0V50`;
      plot.dispatchEvent(new Event("plotly_afterplot"));
      afterRelayout = shape.raw;
      markerAtRelayout = marker.raw;
    },
  };
  Object.assign(win, { Plotly: api });
  widget.resize(520);
  tick(32);
  await api.react(plot, [{ x: [0] }], { shapes: [{ x0: 0 }] }, {});
  tick(200);
  const result = api.react(plot, [{ x: [100] }], { shapes: [{ x0: 50 }] }, {});
  assert.equal(afterReact, "translate(38,0)", "pre-paint event must hide the final marker position");
  assert.equal(shape.raw, "M0,0V50");
  tick(16);
  const advanced = marker.raw;
  assert.notEqual(advanced, afterReact);
  marker.raw = "translate(100,0)";
  plot.dispatchEvent(new Event("plotly_afterplot"));
  assert.equal(marker.raw, advanced, "a late target rewrite cannot expose the final frame");
  await result;
  assert.equal(afterRelayout, "M19,0V50");
  assert.equal(markerAtRelayout, advanced);
  assert.equal(marker.raw, advanced);
  tick(320);
  assert.equal(marker.raw, "translate(100,0)");
  assert.equal(shape.raw, "M50,0V50");
});

test("subplot reassignment skips morphs and interleaved afterplot cannot finalize the next draw", async () => {
  const { win, mountWidget, tick } = inlineNotebook(16);
  const label = { nodeType: 3, data: "0%" };
  const mark = {
    raw: "translate(0,0)", firstChild: label,
    getAttribute() { return this.raw; },
    setAttribute(_attr: string, value: string) { this.raw = value; },
  };
  const plot = Object.assign(new EventTarget(), {
    isConnected: true, layout: {}, _fullData: [{ type: "bar", yaxis: "y" }],
    _fullLayout: { width: 520, height: 360, yaxis: { range: [0, 100] }, yaxis2: { range: [0, 100] } },
    querySelector: (s: string) => s === ".main-svg" ? {} : null,
    querySelectorAll: (s: string) => s.endsWith("text.bartext") ? [mark] : [],
  });
  const widget = mountWidget("marimo-plotly", plot);
  Object.assign(plot, { getRootNode: () => ({ host: widget }) });
  const api = {
    react(_gd: object, data: { type: string; yaxis: string }[], _layout: object, _config: object) {
      plot._fullData = data;
      return Promise.resolve();
    },
    relayout() {},
  };
  Object.assign(win, { Plotly: api });
  widget.resize(520);
  tick(32);
  const data = [{ type: "bar", yaxis: "y2" }];
  const moved = api.react(plot, data, {}, {});
  mark.raw = "translate(10,0)";
  label.data = "10%";
  plot.dispatchEvent(new Event("plotly_afterplot"));
  await moved;
  assert.equal(mark.raw, "translate(10,0)");
  assert.equal(label.data, "10%");

  const a = api.react(plot, data, {}, {});
  const b = api.react(plot, data, {}, {});
  mark.raw = "translate(40,0)";
  label.data = "40%";
  plot.dispatchEvent(new Event("plotly_afterplot")); // A arrives while B is pending.
  assert.ok(parseFloat(label.data) > 10 && parseFloat(label.data) < 40);
  mark.raw = "translate(90.00,0)";
  label.data = "+90.0%"; // B finishes without another afterplot.
  await Promise.all([a, b]);
  assert.ok(parseFloat(label.data) > 40 && parseFloat(label.data) < 90);
  tick(320);
  assert.equal(mark.raw, "translate(90.00,0)");
  assert.equal(label.data, "+90.0%");
});

test("duplicate metric labels stay independent and detached nodes lose their animation and history", () => {
  const { textChanged, tick, notify } = inlineNotebook(16);
  const cell = { id: "scores", querySelectorAll: (): object[] => lists };
  function list(...values: string[]) {
    const dl = { matches: () => true, closest: () => cell, querySelectorAll: () => rows };
    const rows = values.map(data => ({
      previousElementSibling: { textContent: "Score" },
      firstChild: { nodeType: 3, data, isConnected: true,
        parentElement: { closest: (s: string): object | null => s.startsWith("dl[") ? dl : null } },
    }));
    return dl;
  }
  const lists = [list("0", "100"), list("200")];
  const [first, second, third] = lists.flatMap(dl => dl.querySelectorAll().map(dd => dd.firstChild));
  textChanged(first!);
  textChanged(third!);
  first!.data = "100";
  second!.data = "0";
  third!.data = "300";
  textChanged(first!);
  textChanged(third!);
  assert.deepEqual([first!.data, second!.data, third!.data], ["35", "65", "235"]);
  first!.isConnected = false;
  second!.data = "10";
  textChanged(second!);
  tick(320);
  assert.deepEqual([first!.data, second!.data, third!.data], ["35", "10", "300"]);
  const row = lists[0]!.querySelectorAll()[0]!;
  row.firstChild = { ...first!, isConnected: true, data: "500" };
  textChanged(row.firstChild);
  assert.equal(row.firstChild.data, "500", "a new node must not chase detached history");
  third!.data = "400";
  textChanged(third!);
  third!.isConnected = false;
  const last = third!.data;
  notify("lh-marimo-parked");
  assert.equal(third!.data, last, "parking must not write to detached nodes");
});

test("lh_metrics restores authored signed and padded zeros and cancels non-numeric replacements", () => {
  const { textChanged, tick, notify } = inlineNotebook(16);
  const dl = { matches: () => true, querySelectorAll: () => [dd] };
  const node = { nodeType: 3, data: "", isConnected: true,
    parentElement: { closest: (s: string) => s.startsWith("dl[") ? dl : null } };
  const dd = { firstChild: node, previousElementSibling: { textContent: "Score" } };
  function update(text: string) {
    node.data = text;
    textChanged(node);
  }
  for (const raw of ["+0.0%", "00.0", "-0.0"]) {
    update(raw.endsWith("%") ? "80.0%" : "80.0");
    tick(320);
    update(raw);
    assert.ok(parseFloat(node.data) > 0);
    tick(320);
    assert.equal(node.data, raw);
  }
  update("90.0");
  update("pending");
  tick(320);
  assert.equal(node.data, "pending");
  update("80.0");
  update("00.0");
  notify("lh-marimo-parked");
  assert.equal(node.data, "00.0");
});

test("managed plots match a paired visual sibling height in inline and expanded modes", () => {
  const { win, parent, mountWidget, tick } = inlineNotebook();
  const seen: Array<Record<string, unknown>> = [];
  const plot = Object.assign(new EventTarget(), {
    layout: { autosize: true, height: 340 },
    _fullLayout: { meta: { lhAutoHeight: true, lhBaseHeight: 340 }, height: 340, width: 520 },
  });
  let siblingHeight = 410;
  const sibling = {
    querySelector: () => ({ getBoundingClientRect: () => ({ height: siblingHeight }) }),
    getBoundingClientRect: () => ({ height: siblingHeight }),
  };
  const row = { querySelectorAll: () => [sibling] };
  const widget = mountWidget("marimo-plotly", plot, true);
  Object.assign(widget, { closest: () => row });
  Object.assign(plot, { getRootNode: () => ({ host: widget }) });
  Object.assign(win, {
    Plotly: {
      react(_gd: unknown, _data: unknown, layout: Record<string, unknown>) { seen.push(structuredClone(layout)); },
      relayout() {},
    },
  });
  widget.resize(520);
  tick(0);
  const plotly = (win as unknown as { Plotly: { react: (gd: unknown, d: unknown[], l: Record<string, unknown>, c: object) => void } }).Plotly;
  plotly.react(plot, [], { autosize: true, height: 340, meta: { lhAutoHeight: true, lhBaseHeight: 340 } }, {});
  assert.equal(seen.at(-1)!.height, 410);
  assert.equal(widget.properties.get("--lh-plot-height"), "410px");

  // Expanded fullscreen with a taller sibling matches the sibling up to 580px
  siblingHeight = 536;
  win.dispatchEvent(Object.assign(new Event("message"), {
    source: parent, data: { type: "lh-marimo-layout", expanded: true, availableHeight: 920 },
  }));
  plotly.react(plot, [], { autosize: true, height: 340, meta: { lhAutoHeight: true, lhBaseHeight: 340 } }, {});
  assert.equal(seen.at(-1)!.height, 536);
  assert.equal(widget.properties.get("--lh-plot-height"), "536px");
});

test("a studio hero follows its rail, reserves readings and releases the baseline when stacked", () => {
  const { win, mountWidget, layout, tick } = inlineNotebook();
  win.innerWidth = 1024;
  const plot = { layout: {} as Record<string, unknown>, _fullLayout: { width: 0, height: 0, autosize: true, meta: { lhAutoHeight: true, lhBaseHeight: 360 } } };
  const updates: { width: number; height: number; autosize?: boolean }[] = [];
  Object.assign(win, { Plotly: { relayout(_: object, size: typeof updates[number]) {
    updates.push(size);
    Object.assign(plot.layout, size);
    Object.assign(plot._fullLayout, size);
  } } });
  const widget = Object.assign(mountWidget("marimo-plotly", plot), { offsetHeight: 360 });
  const rail = Object.assign(mountWidget("left-rail"), { offsetHeight: 310 });
  const previousElementSibling = { offsetHeight: 310, querySelector: () => rail };
  const pane = Object.assign(mountWidget("right-pane"), {
    closest: () => ({ previousElementSibling }), querySelectorAll: () => [widget],
    querySelector: () => pane.offsetHeight > widget.offsetHeight, offsetHeight: 360,
  });
  Object.assign(widget, { closest: (selector: string) => selector === '[data-lh-pane="right"]' ? pane : null });
  widget.resize(520);
  tick(0);
  assert.equal(updates.at(-1)?.height, 420);
  win.innerWidth = 1600;
  layout(true, 900);
  assert.equal(updates.at(-1)?.height, 576);
  rail.offsetHeight = 690;
  rail.resize(610, 690);
  tick(0);
  assert.equal(updates.at(-1)?.height, 690);
  pane.offsetHeight = widget.offsetHeight + 164;
  pane.resize(720, pane.offsetHeight);
  tick(0);
  assert.equal(updates.at(-1)?.height, 526);
  // A live caption wrapping 1->2 lines during a drag must not jitter the locked chart height.
  const beforeWrap = updates.length;
  pane.offsetHeight = widget.offsetHeight + 189;
  pane.resize(720, pane.offsetHeight);
  tick(0);
  assert.equal(updates.at(-1)?.height, 526);
  assert.equal(updates.length, beforeWrap);
  win.innerWidth = 780;
  layout(false);
  assert.equal(updates.at(-1)?.height, 360);
});

test("matrix cells fit a narrow center column and regain their natural size on expansion", () => {
  const { mountWidget } = inlineNotebook();
  const matrix = Object.assign(mountWidget("marimo-matrix", { offsetWidth: 320 }), { clientWidth: 212 });
  matrix.resize(212);
  const scale = Number(matrix.properties.get("--lh-matrix-scale"));
  assert.ok(scale > .6 && scale * 320 < 212);
  matrix.clientWidth = 400;
  matrix.resize(400);
  assert.equal(Number(matrix.properties.get("--lh-matrix-scale")), 1);
});

test("parent theme changes update the iframe's neutral surface, ink and border variables", () => {
  const { win, properties, parent } = inlineNotebook();
  for (const dark of [true, false]) {
    const palette = buildHostThemePalette("auto", dark, () => ({ getPropertyValue: () => "" }));
    win.dispatchEvent(Object.assign(new Event("message"), { source: parent, data: { type: "lh-marimo-theme", ...palette } }));
    assert.deepEqual(Object.fromEntries(properties), { "--lh-bg": palette.bg, "--lh-fg": palette.fg,
      "--lh-muted": palette.muted, "--lh-muted-fg": palette.mutedFg, "--lh-border": palette.border });
  }
});

test("stage width changes request relayout twice, ignoring height-only changes and cancelling stale work", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  const frame = card.frames[0]!;
  frame.send("lh-marimo-ready");
  card.messages.length = 0;
  card.resize();
  card.host.width -= 1;
  card.doc.defaultView!.dispatchEvent(new Event("resize"));
  assert.equal(card.timers.has(60), false);
  assert.equal(card.timers.has(260), false);
  card.host.width -= 1;
  card.resize();
  assert.deepEqual(card.messages, []);
  const expected = { type: "lh-marimo-relayout", origin: card.runtime.baseUrl };
  for (const delay of [60, 260]) {
    card.timers.get(delay)!();
    card.timers.delete(delay);
  }
  assert.deepEqual(card.messages, [expected, expected]);
  frame.send("lh-marimo-resize", 500);
  card.resize();
  assert.equal(card.timers.has(60), false);
  assert.equal(card.timers.has(260), false);
  card.host.width = 900;
  card.resize();
  assert.ok(card.timers.has(60) && card.timers.has(260));
  card.activation.abort();
  assert.ok(!card.timers.has(60) && !card.timers.has(260));
});

test("streaming cards never navigate and mounted cards open only the requested notebook", async t => {
  for (const state of ["input-streaming", "output-available"]) {
    const card = await mountedCard(false, [first], state);
    t.after(() => card.activation.abort());
    card.emit({ topic: TOPICS.runtimeStatus, data: card.runtime });
    assert.equal(card.frames.length, state === "input-streaming" ? 0 : 1);
    if (state === "output-available") assert.ok(card.frames[0]!.src.includes(first.routeSlug));
  }
});

test("same-theme changes update live tokens once; only an effective theme flip replaces the iframe", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  const [frame] = card.frames;
  assert.ok(frame);
  assert.equal(new URL(frame.src).searchParams.get("theme"), "light");
  frame.send("lh-marimo-ready");
  assert.equal(frame.inert, true);
  frame.send("lh-marimo-painted");
  assert.equal(frame.inert, false);
  card.host.color = "#eee";
  card.changed();
  card.changed();
  card.emit({ topic: TOPICS.runtimeStatus, data: card.runtime });
  assert.equal(card.frames.length, 1);
  const themes = card.messages.filter(message => message.type === "lh-marimo-theme");
  assert.equal(themes.length, 2);
  assert.equal(themes[1]!.bg, "#eee");
  card.host.dark = true;
  card.changed();
  assert.equal(frame.removed, true);
  assert.equal(new URL(card.frames[1]!.src).searchParams.get("theme"), "dark");
  const setMode = (themeMode: string, revision: number) => card.emit({
    topic: TOPICS.settingsChanged, data: { ...DEFAULT_SETTINGS, trustLocalPython: true, themeMode, revision },
  });
  setMode("dark", 10);
  card.host.dark = false;
  card.changed();
  assert.equal(card.frames.length, 2);
  setMode("light", 11);
  assert.equal(card.frames.length, 3);
  assert.equal(new URL(card.frames[2]!.src).searchParams.get("theme"), "light");
});

test("load alone cannot expose a failed navigation; a ready frame can fall back after load", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  const frame = card.frames[0]!;
  frame.dispatchEvent(new Event("load"));
  card.timers.get(1800)!();
  assert.equal(frame.inert, true);
  card.timers.get(10_000)!();
  assert.equal(card.nodes.find(node => node.className === "lh-marimo-banner")?.hidden, false);
  assert.equal(frame.inert, true);
  card.host.dark = true;
  card.changed();
  const retry = card.frames[1]!;
  retry.send("lh-marimo-ready");
  retry.dispatchEvent(new Event("load"));
  assert.equal(retry.inert, true);
  card.timers.get(1800)!();
  assert.equal(retry.inert, false);
  assert.equal(card.timers.has(10_000), false);
});

for (const deadline of [10_000, 4500]) {
  test(`Retry rechecks a stale ready runtime after the ${deadline}ms timeout`, async t => {
    const card = await mountedCard();
    t.after(() => card.activation.abort());
    const frame = card.frames[0]!;
    if (deadline === 4500) {
      frame.send("lh-marimo-ready");
      assert.equal(card.timers.has(10_000), false);
    }
    card.timers.get(deadline)!();
    assert.equal(frame.inert, true);
    assert.equal(card.nodes.find(node => node.className === "lh-marimo-banner")!.hidden, false);
    card.nodes.find(node => node.textContent === "Retry")!.dispatchEvent(new Event("click"));
    assert.equal(card.requests[1]!.op, RPC_OPS.ensureReady);
    assert.equal(frame.removed, true);
    card.requests[1]!.resolve(card.runtime);
    await card.store.ensureReady();
    assert.equal(card.frames[1]!.src, frame.src);
  });
}

test("Retry starts an unavailable runtime before opening a fresh frame", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  card.emit({ topic: TOPICS.runtimeStatus, data: { ...initialState().runtime, phase: "error" } });
  card.nodes.find(node => node.textContent === "Retry")!.dispatchEvent(new Event("click"));
  assert.equal(card.requests[1]!.op, RPC_OPS.ensureReady);
  assert.equal(card.frames.length, 1);
  card.requests[1]!.resolve(card.runtime);
  await card.store.ensureReady();
  assert.equal(card.frames[1]!.title, first.title);
});

test("the render deadline reveals a loaded notebook even if load arrived late", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  const frame = card.frames[0]!;
  frame.send("lh-marimo-ready");
  frame.dispatchEvent(new Event("load"));
  card.timers.get(4500)!();
  assert.equal(frame.inert, false);
  assert.equal(card.timers.has(1800), false);
});

test("a bridge error before paint keeps an empty document hidden until there is meaningful output", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  const frame = card.frames[0]!;
  frame.send("lh-marimo-ready");
  frame.dispatchEvent(new Event("load"));
  frame.send("lh-marimo-error");
  card.timers.get(1800)!();
  card.timers.get(4500)!();
  assert.equal(frame.inert, true);
  frame.send("lh-marimo-painted");
  assert.equal(frame.inert, false);
});

test("a delayed create restores a card missing from the snapshot, including the same revision", async t => {
  const card = await mountedCard(false, []);
  t.after(() => card.activation.abort());
  const notice = card.nodes.find(node => node.className === "lh-marimo-notice")!;
  assert.equal(notice.hidden, false);
  assert.equal(card.frames.length, 0);
  card.emit(created);
  assert.equal(notice.hidden, true);
  assert.equal(card.frames[0]!.title, first.title);
  card.emit(deleted);
  card.emit(created);
  assert.equal(card.frames[0]!.removed, true);
  assert.equal(card.frames[1]!.title, first.title);
});

test("a confirmed deletion stays unmounted through resync and a failed snapshot", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  card.emit(deleted);
  assert.equal(card.frames[0]!.removed, true);
  card.resync();
  assert.equal(card.frames.length, 1);
  card.requests[1]!.reject(new Error("offline"));
  await Promise.resolve();
  assert.equal(card.frames.length, 1);
  assert.equal(card.nodes.find(node => node.className === "lh-marimo-notice")?.hidden, false);
});

test("scrolling past during Python startup defers mounting without evicting a mounted notebook", async t => {
  const card = await mountedCard(true);
  t.after(() => card.activation.abort());
  card.visible(true);
  card.visible(false);
  card.emit({ topic: TOPICS.runtimeStatus, data: card.runtime });
  assert.equal(card.frames.length, 0);
  card.visible(true);
  assert.equal(card.frames.length, 1);
  card.visible(false);
  card.emit({ topic: TOPICS.runtimeStatus, data: card.runtime });
  assert.equal(card.frames.length, 1);
  assert.equal(card.frames[0]!.removed, false);
});

test("expanded view preserves the live notebook and inline height through Escape, toggle and cleanup", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  const root = card.nodes.find(node => node.className === "lh-marimo-card")!;
  const toggle = card.nodes.find(node => node.attributes.get("aria-label") === "Expand visualizer")!;
  const grip = card.nodes.find(node => node.className === "lh-marimo-grip")!;
  const frame = card.frames[0]!;
  const src = frame.src;
  frame.send("lh-marimo-rendered");
  frame.send("lh-marimo-height", 400);
  const click = () => toggle.dispatchEvent(new Event("click"));
  const escape = () => card.doc.defaultView!.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" }));
  assert.equal(toggle.attributes.get("aria-pressed"), "false");
  for (const exit of [escape, click]) {
    click();
    assert.equal(root.dataset.expanded, "true");
    assert.equal(toggle.attributes.get("aria-pressed"), "true");
    assert.equal(toggle.attributes.get("aria-label"), "Exit expanded view");
    frame.send("lh-marimo-height", 900);
    toggle.focused = false;
    exit();
    assert.equal(toggle.focused, true);
    assert.equal(root.dataset.expanded, undefined);
    assert.equal(toggle.attributes.get("aria-pressed"), "false");
    assert.equal(toggle.attributes.get("aria-label"), "Expand visualizer");
    assert.equal(escape(), true);
    assert.equal(grip.attributes.get("aria-valuetext"), "428 pixels, automatic");
    assert.equal(card.frames.length, 1);
    assert.equal(card.frames[0], frame);
    assert.equal(frame.removed, false);
    assert.equal(frame.src, src);
    assert.equal(frame.inert, false);
  }
  click();
  card.activation.abort();
  assert.equal(root.dataset.expanded, undefined);
  assert.equal(escape(), true);
});

test("top-layer Exit, trusted notebook Escape and backdrop restore focus and manual height without navigation", async t => {
  const c = await mountedCard();
  t.after(() => c.activation.abort());
  const card = c.nodes.find(node => node.className === "lh-marimo-card")!;
  const stage = c.nodes.find(node => node.className === "lh-marimo-stage")!;
  const toggle = c.nodes.find(node => node.attributes.get("aria-label") === "Expand visualizer")!;
  const field = c.nodes.find(node => node.className === "lh-marimo-number")!;
  const frame = c.frames[0]!;
  const win = c.doc.defaultView!;
  const origin = new URL(frame.src).origin;
  let height = 763.7;
  let shown = 0;
  let hidden = 0;
  Object.assign(stage, { getBoundingClientRect: () => ({ width: 900, height }) });
  Object.assign(card, {
    showPopover() { assert.equal(card.attributes.get("popover"), "manual"); shown++; },
    hidePopover() { hidden++; },
    removeAttribute(name: string) { card.attributes.delete(name); },
    getBoundingClientRect: () => ({ left: 24, top: 48, right: 924, bottom: 850 }),
  });
  Object.assign(c.doc, { activeElement: field });
  field.value = "416";
  field.dispatchEvent(new Event("change"));
  const click = () => toggle.dispatchEvent(new Event("click"));
  const backdrop = (clientY: number) => win.dispatchEvent(Object.assign(new Event("click"), { clientX: 100, clientY }));
  const layout = (availableHeight: number) => ({ type: "lh-marimo-layout", expanded: true, availableHeight, origin });
  click();
  assert.deepEqual(c.messages.at(-1), layout(764));
  c.messages.length = 0;
  frame.send("lh-marimo-ready");
  assert.deepEqual(c.messages.find(message => message.type === "lh-marimo-layout"), layout(764));
  height = 680;
  c.resize();
  assert.deepEqual(c.messages.at(-1), layout(680));
  for (const exit of [click, () => frame.send("lh-marimo-escape"), () => backdrop(30)]) {
    if (!card.dataset.expanded) click();
    assert.equal(shown, hidden + 1);
    assert.equal(card.dataset.expanded, "true");
    assert.equal(toggle.title, "Exit expanded view (Esc)");
    assert.equal(toggle.children.at(-1)?.textContent, "Exit");
    assert.equal(toggle.children.at(-1)?.hidden, false);
    backdrop(100);
    for (const sender of [{ source: {}, origin }, { source: frame.contentWindow, origin: "https://other.invalid" }]) {
      win.dispatchEvent(Object.assign(new Event("message"), sender, { data: { type: "lh-marimo-escape" } }));
    }
    assert.equal(card.dataset.expanded, "true");
    frame.send("lh-marimo-height", 920);
    field.focused = false;
    exit();
    assert.equal(shown, hidden);
    assert.equal(card.attributes.has("popover"), false);
    assert.equal(card.dataset.expanded, undefined);
    assert.equal(field.focused, true);
    assert.deepEqual(c.messages.at(-1), { type: "lh-marimo-layout", expanded: false, availableHeight: 0, origin });
    frame.send("lh-marimo-height", 510);
    assert.equal(field.value, "416");
    assert.equal(c.frames.length, 1);
    assert.equal(c.frames[0], frame);
    assert.equal(frame.removed, false);
  }
  click();
  c.activation.abort();
  assert.equal(hidden, 4);
  assert.equal(card.attributes.has("popover"), false);
  assert.equal(card.dataset.expanded, undefined);
  assert.equal(frame.removed, true);
});

test("auto height includes the grip, drag is coalesced, and reset restores the latest automatic height", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  const frame = card.frames[0]!;
  const grip = card.nodes.find(node => node.className === "lh-marimo-grip")!;
  const value = () => grip.attributes.get("aria-valuetext");
  frame.send("lh-marimo-resize", 400);
  assert.equal(value(), "428 pixels, automatic");
  for (const clientY of [500, 600]) grip.dispatchEvent(Object.assign(new Event("pointermove"), { clientY }));
  assert.equal(value(), "428 pixels, automatic");
  card.paint();
  frame.send("lh-marimo-resize", 430);
  assert.equal(value(), "600 pixels, manual");
  grip.dispatchEvent(new Event("dblclick"));
  assert.equal(value(), "458 pixels, automatic");
});

test("double-click and Home both cancel a queued drag before restoring automatic height", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  const grip = card.nodes.find(node => node.className === "lh-marimo-grip")!;
  for (const reset of [new Event("dblclick"), Object.assign(new Event("keydown"), { key: "Home" })]) {
    grip.dispatchEvent(Object.assign(new Event("keydown"), { key: "ArrowDown" }));
    card.frames[0]!.send("lh-marimo-resize", 410);
    grip.dispatchEvent(Object.assign(new Event("pointermove"), { clientY: 700 }));
    grip.dispatchEvent(reset);
    card.paint();
    assert.equal(grip.attributes.get("aria-valuetext"), "438 pixels, automatic");
  }
});

test("single-point height input, keyboard and drag share one bounded height, without replacing the notebook", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  const field = card.nodes.find(node => node.className === "lh-marimo-number")!;
  const handle = card.nodes.find(node => node.className === "lh-marimo-grip")!;
  const frame = card.frames[0]!;
  const edit = (value: string) => { field.value = value; field.dispatchEvent(new Event("change")); };
  const value = () => handle.attributes.get("aria-valuetext");
  edit("2305");
  assert.equal(field.value, "2200");
  frame.send("lh-marimo-resize", 800);
  assert.equal(value(), "2200 pixels, manual");
  edit("403.2");
  assert.equal(value(), "403 pixels, manual");
  edit("7");
  assert.equal(value(), "240 pixels, manual");
  handle.dispatchEvent(Object.assign(new Event("pointermove"), { clientY: 700 }));
  handle.dispatchEvent(Object.assign(new Event("keydown"), { key: "ArrowDown" }));
  card.paint();
  assert.equal(field.value, "260");
  handle.dispatchEvent(Object.assign(new Event("pointermove"), { clientY: 700 }));
  handle.dispatchEvent(new Event("pointercancel"));
  card.paint();
  assert.equal(field.value, "260");
  edit("");
  assert.equal(value(), "828 pixels, automatic");
  assert.equal(field.value, "");
  edit("500");
  handle.dispatchEvent(Object.assign(new Event("keydown"), { key: "ArrowUp" }));
  assert.equal(field.value, "480");
  card.nodes.find(node => node.textContent === "Auto")!.dispatchEvent(new Event("click"));
  assert.equal(field.value, "");
  assert.equal(value(), "828 pixels, automatic");
  card.activation.abort();
  edit("500");
  assert.equal(value(), "828 pixels, automatic");
  assert.equal(card.frames.length, 1);
});

test("narrow-to-wide stage resize preserves the mounted frame, manual height and source focus target", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  const frame = card.frames[0]!;
  frame.send("lh-marimo-ready");
  const field = card.nodes.find(node => node.className === "lh-marimo-number")!;
  field.value = "400"; field.dispatchEvent(new Event("change"));
  const source = card.nodes.find(node => node.title === "View Python Source")!;
  source.dispatchEvent(new Event("click"));
  for (const width of [320, 360, 480, 820, 900]) {
    card.host.width = width;
    card.resize();
    assert.ok(card.timers.has(60) && card.timers.has(260));
    assert.equal(card.frames.length, 1);
    assert.equal(frame.removed, false);
    assert.equal(field.value, "400");
    assert.equal(source.attributes.get("aria-expanded"), "true");
  }
  card.nodes.find(node => node.className === "lh-marimo-drawer")!
    .dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  assert.equal(source.focused, true);
  card.activation.abort();
  assert.ok(!card.timers.has(60) && !card.timers.has(260));
});

test("disabling source closes the drawer and fences the pending read", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  const source = card.nodes.find(node => node.title === "View Python Source")!;
  const code = card.nodes.find(node => node.className === "lh-marimo-source")!;
  source.dispatchEvent(new Event("click"));
  assert.equal(source.attributes.get("aria-expanded"), "true");
  card.emit({ topic: TOPICS.settingsChanged, data: { ...DEFAULT_SETTINGS, revision: 8, includeCode: false } });
  card.requests[1]!.resolve({ ...first, code: "obsolete" });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(source.hidden, true);
  assert.equal(source.attributes.get("aria-expanded"), "false");
  assert.equal(code.textContent, "");
});

test("new resync wins over earlier hydration and preserves live changes during the read", async () => {
  const { store, requests, emit, resync } = bridge();
  resync();
  emit(updated);
  requests[1]!.resolve({ ...initialState(), visualizers: [first] });
  await Promise.resolve();
  requests[0]!.reject(new Error("obsolete"));
  await Promise.resolve();
  assert.equal(store.state.error, null);
  assert.equal(store.state.loading, false);
  assert.deepEqual(store.state.visualizers, [second]);
});

test("aborting a mount detaches its listener and rejects late source, not live events for other mounts", async () => {
  const { store, requests, emit } = bridge();
  const mount = new AbortController();
  const seen: string[] = [];
  store.subscribe(mount.signal, state => { if (state.visualizers[0]) seen.push(state.visualizers[0].title); });
  emit(created);
  const source = store.getSource(first.id, mount.signal);
  mount.abort();
  emit(updated);
  requests[1]!.resolve({ ...first, code: "pass" });
  await assert.rejects(source, { name: "AbortError" });
  assert.deepEqual(seen, [first.title]);
  assert.deepEqual(store.state.visualizers, [second]);
});

test("activation cleanup disconnects the bridge and fences pending snapshots", async () => {
  const { store, activation, requests, connected, emit, resync } = bridge();
  const before = store.state;
  activation.abort();
  requests[0]!.resolve({ ...before, visualizers: [first] });
  await Promise.resolve();
  emit(updated); resync();
  assert.equal(connected(), false);
  assert.equal(store.state, before);
  assert.deepEqual(requests.map(item => item.op), [RPC_OPS.getState]);
});

test("simultaneously mounted notebooks share one startup; live status wins over delayed RPC", async () => {
  const { store, requests, emit } = bridge();
  const firstStart = store.ensureReady();
  const secondStart = store.ensureReady();
  assert.equal(firstStart, secondStart);
  const ready = { ...initialState().runtime, phase: "ready", port: 9000 };
  emit({ topic: TOPICS.runtimeStatus, data: ready });
  requests[1]!.resolve({ ...ready, port: 8000 });
  await firstStart;
  assert.equal(store.state.runtime.port, 9000);
});

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

test("untrusted cards never navigate or restart Python; source still works offline", async t => {
  for (const state of ["input-streaming", "output-available"]) {
    const card = await mountedCard(false, [first], state, false);
    t.after(() => card.activation.abort());
    card.nodes.find(node => node.title === "Reset all controls")?.dispatchEvent(new Event("click"));
    assert.equal(card.requests.length, 1);
    assert.equal(card.frames.length, 0);
    if (state === "output-available") {
      card.nodes.find(node => node.title === "View Python Source")!.dispatchEvent(new Event("click"));
      assert.deepEqual(card.requests[1]!.input, { id: first.id, expectedRevision: 1 });
      card.requests[1]!.resolve({ ...first, code: "pass" });
      await flush();
      assert.equal(card.nodes.find(node => node.className === "lh-marimo-source")!.textContent, "pass");
      assert.equal(card.nodes.find(node => node.textContent === "Edit & Run")!.hidden, true);
    }
    const change = (value: boolean, revision: number) => card.emit({ topic: TOPICS.settingsChanged,
      data: { ...DEFAULT_SETTINGS, revision, trustLocalPython: value } });
    change(true, 2);
    assert.equal(card.frames.length, state === "output-available" ? 1 : 0);
    if (state === "output-available") {
      change(false, 3);
      assert.equal(card.frames[0]!.removed, true);
      assert.equal(card.nodes.find(n => n.className === "lh-marimo-frame")?.dataset.inactive, "true");
    }
  }
});

test("Open Settings only opens the plugin settings, for a saved card or a failed first create", async t => {
  for (const state of ["output-available", "output-error"]) {
    let opens = 0;
    const card = await mountedCard(true, [first], state, false, undefined, () => ++opens);
    t.after(() => card.activation.abort());
    const action = card.nodes.find(node => node.className === "lh-marimo-button" && node.textContent === "Open Settings")!;
    if (state === "output-available") {
      // The trust-off control must not disappear when an offscreen observation is delivered.
      card.visible(false);
      assert.equal(card.nodes.find(node => node.className === "lh-marimo-status")!.hidden, false);
      assert.equal(card.nodes.find(node => node.title === "Reset all controls")!.hidden, true);
    }
    assert.equal(action.hidden, false);
    action.dispatchEvent(new Event("click"));
    assert.equal(opens, 1);
    assert.equal(card.store.state.settings.trustLocalPython, false);
    assert.deepEqual(card.requests.map(r => r.op), [RPC_OPS.getState]);
    assert.equal(card.frames.length, 0);
    card.emit({ topic: TOPICS.settingsChanged, data: { ...DEFAULT_SETTINGS, trustLocalPython: true, revision: 5 } });
    assert.equal(action.hidden, true);
    card.activation.abort();
    action.dispatchEvent(new Event("click"));
    assert.equal(opens, 1);
  }
  const older = await mountedCard(false, [first], "output-available", false);
  t.after(() => older.activation.abort());
  assert.equal(older.nodes.some(n => n.textContent === "Open Settings"), false);
  assert.match(older.nodes.find(n => n.className === "lh-marimo-progress")!.textContent, /Marimo Visualizer settings/);
});

test("source colors track the host across theme changes, independent of notebook override and trust", async t => {
  const card = await mountedCard(false, [first], "output-available", true,
    { async highlightCode() { return { status: "highlighted", ranges: [{ from: 0, to: 4, light: "#223344", dark: "#ddeeff" }] }; } });
  t.after(() => card.activation.abort());
  const drawer = card.nodes.find(node => node.className === "lh-marimo-drawer")!;
  const pre = card.nodes.find(node => node.className === "lh-marimo-source")!;
  card.nodes.find(node => node.title === "View Python Source")!.dispatchEvent(new Event("click"));
  card.requests[1]!.resolve({ ...first, code: "pass" });
  await flush();
  assert.equal(pre.children[0]!.children[0]!.style.color, "light-dark(#223344, #ddeeff)");
  assert.equal(drawer.style.colorScheme, "light");
  card.emit({ topic: TOPICS.settingsChanged, data: { ...DEFAULT_SETTINGS, trustLocalPython: true, themeMode: "dark", revision: 3 } });
  assert.equal(new URL(card.frames.at(-1)!.src).searchParams.get("theme"), "dark");
  assert.equal(drawer.style.colorScheme, "light");
  card.host.dark = true;
  card.changed();
  assert.equal(drawer.style.colorScheme, "dark");
  card.emit({ topic: TOPICS.settingsChanged, data: { ...DEFAULT_SETTINGS, trustLocalPython: false, themeMode: "dark", revision: 4 } });
  card.host.dark = false;
  card.changed();
  assert.equal(drawer.style.colorScheme, "light");
  assert.equal(card.nodes.find(n => n.className === "lh-marimo-stage")!.style.colorScheme, "light");
  assert.equal(card.requests.length, 2);
});

test("source and export refuse mismatched results without downloading the wrong file", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  card.nodes.find(node => node.title === "View Python Source")!.dispatchEvent(new Event("click"));
  card.nodes.find(node => node.title === "Download notebook")!.dispatchEvent(new Event("click"));
  card.nodes.find(node => node.attributes.get("role") === "menuitem")!.dispatchEvent(new Event("click"));
  assert.equal(card.requests[1]!.op, RPC_OPS.getSource);
  assert.deepEqual(card.requests[1]!.input, { id: first.id, expectedRevision: 1 });
  card.requests[1]!.resolve({ ...second, code: "other snapshot" });
  card.requests[2]!.resolve({ format: "ipynb", filename: "other.ipynb", content: "{}" });
  await flush();
  assert.match(card.nodes.find(node => node.className === "lh-marimo-source")!.textContent, /does not match/);
  assert.match(card.nodes.find(node => node.className === "lh-marimo-error")!.textContent, /does not match/);
  assert.equal(card.nodes.find(node => node.textContent === "Copy")!.disabled, true);
  assert.equal(card.nodes.some(node => node.download || node.clicked), false);
});

test("download menu dismisses, respects trust changes, and exports each selected revision offline or online", async t => {
  const card = await mountedCard(false, [first], "output-available", false);
  t.after(() => card.activation.abort());
  const download = card.nodes.find(n => n.attributes.get("aria-haspopup") === "menu")!;
  const menu = card.nodes.find(n => n.attributes.get("role") === "menu")!;
  const wrap = card.nodes.find(n => n.className === "lh-marimo-export-wrap")!;
  const toggle = () => download.dispatchEvent(new Event("click"));
  toggle();
  assert.equal(menu.hidden, false);
  assert.equal(download.attributes.get("aria-expanded"), "true");
  assert.deepEqual(menu.children.map(n => n.disabled), [false, false, true, true]);
  assert.match(menu.children[2]!.title, /local Python/);
  toggle();
  assert.equal(menu.hidden, true);
  toggle();
  wrap.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  assert.equal(download.attributes.get("aria-expanded"), "false");
  assert.ok(download.focused);
  toggle();
  card.doc.defaultView!.dispatchEvent(new Event("click"));
  assert.equal(menu.hidden, true);
  for (const [i, format] of ["py", "ipynb", "html-wasm", "html-static"].entries()) {
    toggle();
    if (i === 2) card.emit({ topic: TOPICS.settingsChanged, data: { ...DEFAULT_SETTINGS, revision: 1, trustLocalPython: true } });
    const item = menu.children[i]!;
    assert.equal(item.disabled, false);
    item.dispatchEvent(new Event("click"));
    assert.equal(menu.hidden, true);
    assert.equal(download.disabled, true);
    const request = card.requests.at(-1)!;
    assert.equal(request.op, RPC_OPS.exportVisualizer);
    assert.deepEqual(request.input, { id: first.id, format, expectedRevision: first.revision });
    const filename = `slope-${format}`;
    request.resolve({ format, filename, mimeType: "text/plain", content: "lesson" });
    await flush();
    assert.ok(card.nodes.some(node => node.download === filename && node.clicked));
    assert.equal(download.disabled, false);
  }
  toggle();
  card.activation.abort();
  assert.equal(menu.hidden, true);
});

test("Edit & Run preserves drafts and errors, updates a fork, exports it, and resets to the tutor revision", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  const find = (name: string) => card.nodes.find(n => n.className === `lh-marimo-${name}`)!;
  const action = (label: string) => card.nodes.find(n => n.textContent === label)!;
  const source = card.nodes.find(n => n.title === "View Python Source")!;
  const edit = action("Edit & Run"), run = action("Run"), editor = find("source-editor");
  const badge = find("fork-badge"), reset = find("controls").children.find(n => n.textContent === "Reset")!;
  source.dispatchEvent(new Event("click"));
  assert.equal(edit.hidden, true);
  card.requests[1]!.resolve({ ...first, code: "x = 1" });
  await flush();
  assert.equal(edit.hidden, false);
  edit.dispatchEvent(new Event("click"));
  assert.equal(editor.value, "x = 1");
  assert.ok(find("source").hidden && !editor.hidden);
  editor.value = "x =";
  editor.dispatchEvent(new Event("input"));
  assert.equal(find("source-bar").children.find(n => n.textContent === "Reset")!.hidden, false);
  find("drawer").dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  source.dispatchEvent(new Event("click"));
  edit.dispatchEvent(new Event("click"));
  assert.equal(editor.value, "x =");
  run.dispatchEvent(new Event("click"));
  assert.equal(run.disabled, true);
  assert.equal(run.textContent, "Running…");
  assert.equal(card.requests[2]!.op, RPC_OPS.runLearnerFork);
  assert.deepEqual(card.requests[2]!.input, { id: first.id, expectedRevision: 1, code: "x =" });
  card.requests[2]!.resolve({ ok: false, stage: "syntax", error: "SyntaxError: expected expression\nline 1" });
  await flush();
  assert.equal(editor.value, "x =");
  assert.equal(find("source-error").textContent, "SyntaxError: expected expression\nline 1");
  assert.ok(!run.disabled && badge.hidden);
  editor.value = "x = 2";
  editor.dispatchEvent(Object.assign(new Event("keydown"), { key: "Enter", ctrlKey: true }));
  action("Close").dispatchEvent(new Event("click"));
  const fork = { ok: true, visualizerId: "my-slope", revision: 1, routeSlug: "my-slope-v1", file: "my-slope-v1.py" };
  card.requests[3]!.resolve(fork);
  await flush();
  assert.ok(card.frames[0]!.removed && !badge.hidden && !reset.hidden);
  assert.match(card.frames.at(-1)!.src, /my-slope-v1/);
  source.dispatchEvent(new Event("click"));
  assert.equal(find("source").textContent, "x = 2");
  edit.dispatchEvent(new Event("click"));
  editor.value = "x = 3";
  editor.dispatchEvent(Object.assign(new Event("keydown"), { key: "Enter", metaKey: true }));
  assert.deepEqual(card.requests[4]!.input, {
    id: first.id, expectedRevision: 1, code: "x = 3", forkId: fork.visualizerId, expectedForkRevision: 1,
  });
  card.requests[4]!.resolve({ ...fork, revision: 2, routeSlug: "my-slope-v2", file: "my-slope-v2.py" });
  await flush();
  assert.match(card.frames.at(-1)!.src, /my-slope-v2/);
  card.nodes.find(n => n.title === "Download notebook")!.dispatchEvent(new Event("click"));
  find("export-item").dispatchEvent(new Event("click"));
  assert.deepEqual(card.requests[5]!.input, { id: fork.visualizerId, expectedRevision: 2, format: "py" });
  card.requests[5]!.reject(new Error("Export failed"));
  await flush();
  assert.equal(find("error").textContent, "Export failed");
  reset.dispatchEvent(new Event("click"));
  assert.equal(editor.value, "x = 1");
  assert.equal(find("source").textContent, "x = 1");
  assert.ok(badge.hidden && reset.hidden);
  assert.match(card.frames.at(-1)!.src, /slope-123-v1/);
  assert.equal(card.requests.length, 6);
});

test("native source colors are lazy, cancellable decoration, preserving UTF-16 offsets, raw copy and focus", async t => {
  const text = "# 🌊\r\nprint('<&>')\n";
  const calls: { signal: AbortSignal; resolve(result: { status: "highlighted";
    ranges: { from: number; to: number; light: null; dark: string }[] }): void }[] = [];
  const ui: NonNullable<Parameters<typeof toolRenderer>[2]> = {
    highlightCode(props, opts) {
      assert.deepEqual(props, { text, language: "python" });
      return new Promise(resolve => calls.push({ signal: opts.signal, resolve }));
    },
  };
  const card = await mountedCard(false, [first], "output-available", true, ui);
  t.after(() => card.activation.abort());
  const source = card.nodes.find(node => node.title === "View Python Source")!;
  const pre = card.nodes.find(node => node.className === "lh-marimo-source")!;
  const drawer = card.nodes.find(node => node.className === "lh-marimo-drawer")!;
  const copy = card.nodes.find(node => node.textContent === "Copy")!;
  const open = async (i: number) => {
    source.dispatchEvent(new Event("click"));
    card.requests[i]!.resolve({ ...first, code: text });
    await flush();
    assert.equal(pre.textContent, text);
    assert.equal(pre.focused, true);
    assert.equal(copy.disabled, false);
  };
  const escape = () => drawer.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  const range = { from: text.indexOf("print"), to: text.indexOf("("), light: null, dark: "#ddd" };
  assert.equal(calls.length, 0);
  await open(1);
  escape();
  assert.equal(source.focused, true);
  assert.equal(calls[0]!.signal.aborted, true);
  calls[0]!.resolve({ status: "highlighted", ranges: [range] });
  await flush();
  assert.equal(pre.textContent, "");
  await open(2);
  calls[1]!.resolve({ status: "highlighted", ranges: [range] });
  await flush();
  assert.equal(pre.textContent, text);
  assert.ok(pre.children[0]!.children.some(child => child.textContent === "print"));
  copy.dispatchEvent(new Event("click"));
  await flush();
  assert.equal(card.copied(), text);
  escape();
});

test("best-effort decoration leaves original text when unavailable or over budget", async t => {
  let hits = 0;
  const card = await mountedCard(false, [first], "output-available", true,
    { async highlightCode() { ++hits; throw new Error("unavailable"); } });
  t.after(() => card.activation.abort());
  const source = card.nodes.find(node => node.title === "View Python Source")!;
  const pre = card.nodes.find(node => node.className === "lh-marimo-source")!;
  for (const [i, text] of ["pass", "x".repeat(32_769)].entries()) {
    source.dispatchEvent(new Event("click"));
    card.requests[i + 1]!.resolve({ ...first, code: text });
    await flush();
    assert.equal(pre.textContent, text);
    assert.equal(card.nodes.find(node => node.textContent === "Copy")!.disabled, false);
    source.dispatchEvent(new Event("click"));
  }
  assert.equal(hits, 1);
});

test("bridge checks both sender and origin; sizes and diagnostics are bounded, repeated errors do not replace the first", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  const child = card.frames[0]!;
  assert.equal(child.referrerPolicy, "no-referrer");
  const grip = card.nodes.find(node => node.className === "lh-marimo-grip")!;
  const error = card.nodes.find(node => node.className === "lh-marimo-diagnostic")!;
  const send = (data: unknown, source: unknown = child.contentWindow, origin = card.runtime.baseUrl) => {
    card.doc.defaultView!.dispatchEvent(Object.assign(new Event("message"), { data, source, origin }));
  };
  const size = { type: "lh-marimo-resize", height: 900 };
  send(size, { postMessage: () => {} });
  send(size, child.contentWindow, "http://127.0.0.1:4321");
  for (const h of [NaN, -1, Infinity, "300"]) send({ ...size, height: h });
  assert.equal(grip.attributes.get("aria-valuenow"), "540");
  send({ ...size, height: 1e100 });
  assert.equal(grip.attributes.get("aria-valuenow"), "2200");
  send({ type: "lh-marimo-error", message: "x".repeat(1600) });
  send({ type: "lh-marimo-error", message: "second error" });
  assert.equal(error.textContent, "x".repeat(1500));
});

test("only the active notebook can report a disconnect; Reload rechecks Python and fences late messages", async t => {
  const c = await mountedCard();
  t.after(() => c.activation.abort());
  const frame = c.frames[0]!;
  const banner = c.nodes.find(n => n.className === "lh-marimo-banner")!;
  const disconnect = (source: unknown, origin: string) => c.doc.defaultView!.dispatchEvent(Object.assign(new Event("message"), {
    source, origin, data: { type: "lh-marimo-disconnected", reason: "Kernel not found" },
  }));
  frame.send("lh-marimo-ready");
  frame.send("lh-marimo-height", 400);
  const height = () => c.nodes.find(n => n.className === "lh-marimo-grip")!.attributes.get("aria-valuenow");
  assert.equal(height(), "540", "early heights wait for settled output");
  frame.send("lh-marimo-rendered");
  assert.equal(height(), "428");
  disconnect({}, c.runtime.baseUrl);
  disconnect(frame.contentWindow, "http://127.0.0.1:9999");
  assert.equal(banner.hidden, true);
  disconnect(frame.contentWindow, c.runtime.baseUrl);
  frame.send("lh-marimo-rendered");
  assert.equal(banner.hidden, false);
  assert.equal(frame.inert, true);
  assert.ok(c.nodes.some(n => n.className === "lh-marimo-title" && /disconnected/i.test(n.textContent)));
  assert.equal(c.nodes.find(n => n.className === "lh-marimo-diagnostic")!.textContent, "Kernel not found");
  c.nodes.find(n => n.textContent === "Reload")!.dispatchEvent(new Event("click"));
  assert.equal(c.requests[1]!.op, RPC_OPS.ensureReady);
  c.requests[1]!.resolve(c.runtime);
  await c.store.ensureReady();
  assert.equal(frame.removed, true);
  frame.send("lh-marimo-disconnected");
  assert.equal(banner.hidden, true);
  c.frames[1]!.send("lh-marimo-disconnected");
  assert.equal(banner.hidden, false);
  assert.match(c.nodes.find(n => n.className === "lh-marimo-diagnostic")!.textContent, /kernel/i);
});

test("diagnostic timings distinguish bridge/paint hints from a fallback reveal", async t => {
  const card = await mountedCard();
  t.after(() => card.activation.abort());
  const child = card.frames[0]!;
  child.send("lh-marimo-ready");
  child.dispatchEvent(new Event("load"));
  card.timers.get(1800)!();
  child.send("lh-marimo-painted");
  assert.deepEqual([...card.traces.keys()], [
    "lh-marimo:navigation:bridge-ready", "lh-marimo:navigation:reveal-fallback", "lh-marimo:navigation:paint-hint",
  ]);
  const entries = [...card.traces.values()];
  assert.ok(entries.every(entry => entry.detail.id === entries[0]!.detail.id &&
    Object.keys(entry.detail).length === 1));
});
