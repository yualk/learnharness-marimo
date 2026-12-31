import { Type } from "typebox";
import { Check } from "typebox/value";
import { buildNotebookUrl, parseBridgeMessage, type ThemeMode } from "./contract.ts";
import { message, type PluginStore } from "./main.ts";

declare global {
  interface ParentNode {
    moveBefore?(node: Node, child: Node | null): void;
  }
}

const HostRootSchema = Type.Object({ host: Type.Any() });
const HeightEntrySchema = Type.Array(Type.Tuple([Type.Number(), Type.Number()]));
const StoredHeightsSchema = Type.Record(Type.String(), Type.Any());
const ParkDropMessageSchema = Type.Object({
  type: Type.Union([Type.Literal("lh-marimo-disconnected"), Type.Literal("lh-marimo-error")]),
});
const MAX_HEIGHT = 2200;
const MAX_PARKED = 2;
const MAX_BURST = 8;
const TRIM_DELAY_MS = 500;
const MAX_OPENING = 2;
const STORAGE_KEY = "lh-marimo-heights";
const MAX_HEIGHTS = 150;

/* Keepalive frame parking, opening queue, and remembered frame heights. */
export function moveFrame(parent: HTMLElement, frame: HTMLIFrameElement) {
  if (!parent.moveBefore || !parent.isConnected || !frame.isConnected) return false;
  try { parent.moveBefore(frame, null); return true; }
  catch { return false; }
}

const live = new Map<HTMLElement, () => void>();
const guarded = new Map<Node, number>();
const parentOrHost = (node: Node): Node | null =>
  node.parentNode ?? (Check(HostRootSchema, node) && node.host ? node.host : null);

function guard(node: Node) {
  const count = guarded.get(node);
  if (count) { guarded.set(node, count + 1); return true; }
  if (Object.hasOwn(node, "removeChild")) return false;
  const original = node.removeChild.bind(node);
  guarded.set(node, 1);
  node.removeChild = function <T extends Node>(child: T): T {
    try { for (const [root, park] of Array.from(live)) if (child.contains(root)) park(); }
    catch { /* Removal must still happen; the card reloads as usual. */ }
    original(child);
    return child;
  };
  return true;
}

export function beforeRemoval(root: HTMLElement, signal: AbortSignal, park: () => void) {
  if (signal.aborted) return;
  live.set(root, park);
  const ancestors: Node[] = [];
  for (let node: Node | null = parentOrHost(root); node; node = parentOrHost(node)) {
    if (guard(node)) ancestors.push(node);
  }
  signal.addEventListener("abort", () => {
    live.delete(root);
    for (const node of ancestors) {
      const count = guarded.get(node)!;
      if (count > 1) guarded.set(node, count - 1);
      else { guarded.delete(node); Reflect.deleteProperty(node, "removeChild"); }
    }
  }, { once: true });
}

interface Parked { key: string; frame: HTMLIFrameElement; height: number; stop(): void }
const parked: Parked[] = [];
let lot: HTMLElement | undefined;
let trimTimer: number | undefined;
let trimWin: Window | undefined;

const cancelTrim = () => { if (trimTimer !== undefined) trimWin?.clearTimeout(trimTimer); trimTimer = undefined; trimWin = undefined; };
const removeEmptyLot = () => { if (!parked.length) { cancelTrim(); lot?.remove(); lot = undefined; } };
function release(entry: Parked) {
  const index = parked.indexOf(entry);
  if (index < 0) return false;
  parked.splice(index, 1);
  entry.stop();
  if (parked.length <= MAX_PARKED) cancelTrim();
  return true;
}
function drop(entry: Parked) { if (release(entry)) entry.frame.remove(); removeEmptyLot(); }
export function dropParked() { cancelTrim(); for (const entry of parked.slice()) drop(entry); }

export function parkFrame(key: string, frame: HTMLIFrameElement, origin: string, height: number, ttlSeconds: number) {
  const doc = frame.ownerDocument, win = doc.defaultView!;
  if (!lot?.isConnected) {
    lot = doc.createElement("div");
    lot.inert = true;
    lot.setAttribute("aria-hidden", "true");
    lot.style.cssText = "position:fixed;top:0;left:-20000px;visibility:hidden;pointer-events:none;contain:strict;width:1px;height:1px";
    doc.body.append(lot);
  }
  const { width, height: tall } = frame.getBoundingClientRect();
  if (!moveFrame(lot, frame)) { removeEmptyLot(); return false; }
  if (width > 0) frame.style.width = `${width}px`;
  if (tall > 0 || height > 0) frame.style.height = `${tall || height}px`;
  frame.style.maxWidth = "none";
  frame.contentWindow?.postMessage({ type: "lh-marimo-parked" }, origin);
  const events = new AbortController();
  const timer = win.setTimeout(() => drop(entry), ttlSeconds * 1000);
  const entry: Parked = { key, frame, height, stop() { win.clearTimeout(timer); events.abort(); } };
  win.addEventListener("message", event => {
    if (event.source === frame.contentWindow && event.origin === origin && Check(ParkDropMessageSchema, event.data)) drop(entry);
  }, { signal: events.signal });
  parked.push(entry);
  while (parked.length > MAX_BURST) drop(parked[0]!);
  if (parked.length > MAX_PARKED && trimTimer === undefined) {
    trimWin = win;
    trimTimer = win.setTimeout(() => { trimTimer = undefined; trimWin = undefined; while (parked.length > MAX_PARKED) drop(parked[0]!); }, TRIM_DELAY_MS);
  }
  return true;
}

export const isParked = (key: string) => parked.some(entry => entry.key === key);

export function takeParked(key: string, stage: HTMLElement) {
  const entry = parked.find(item => item.key === key);
  if (!entry || !stage.isConnected) return undefined;
  release(entry);
  const moved = moveFrame(stage, entry.frame);
  removeEmptyLot();
  if (!moved) { entry.frame.remove(); return undefined; }
  for (const name of ["width", "height", "max-width"]) entry.frame.style.removeProperty(name);
  return entry;
}

const waiting: { signal: AbortSignal; open: () => void; cancel: () => void }[] = [];
let opening = 0;

export function requestOpening(signal: AbortSignal, open: () => void) {
  if (signal.aborted) return false;
  if (opening < MAX_OPENING) { opening++; return true; }
  const cancel = () => { const i = waiting.indexOf(entry); if (i >= 0) waiting.splice(i, 1); };
  const entry = { signal, open, cancel };
  waiting.push(entry);
  signal.addEventListener("abort", cancel, { once: true });
  return false;
}

export function finishOpening() {
  while (waiting.length) {
    const next = waiting.pop()!;
    next.signal.removeEventListener("abort", next.cancel);
    if (!next.signal.aborted) { next.open(); return; }
  }
  opening = Math.max(0, opening - 1);
}

type SizePair = [width: number, height: number];
const heightsByWindow = new WeakMap<Window, Map<string, SizePair[]>>();

function readHeights(win: Window): Map<string, SizePair[]> {
  const known = heightsByWindow.get(win);
  if (known) return known;
  const heights = new Map<string, SizePair[]>();
  heightsByWindow.set(win, heights);
  try {
    const saved = JSON.parse(win.localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (Check(StoredHeightsSchema, saved)) {
      for (const [slug, sizes] of Object.entries(saved)) {
        if (Check(HeightEntrySchema, sizes) && sizes.every(([w, h]) => Number.isFinite(w) && Number.isFinite(h))) heights.set(slug, sizes);
      }
    }
  } catch { /* Storage can be blocked. */ }
  return heights;
}

export function recallHeight(win: Window, slug: string, width: number) {
  const best = readHeights(win).get(slug)?.reduce<SizePair | undefined>((a, b) =>
    !a || Math.abs(b[0] - width) < Math.abs(a[0] - width) ? b : a, undefined);
  return best && Math.abs(best[0] - width) <= width * 0.12 ? best[1] : undefined;
}

export function rememberHeight(win: Window, slug: string, width: number, height: number) {
  if (width < 1) return;
  const all = readHeights(win), roundedWidth = Math.round(width), roundedHeight = Math.round(height);
  if (all.get(slug)?.some(([w, h]) => w === roundedWidth && h === roundedHeight)) return;
  const sizes = (all.get(slug) ?? []).filter(([w]) => Math.abs(w - width) > 24);
  all.delete(slug);
  sizes.push([roundedWidth, roundedHeight]);
  all.set(slug, sizes.slice(-4));
  while (all.size > MAX_HEIGHTS) all.delete(all.keys().next().value!);
  try { win.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(all))); }
  catch { /* See readHeights. */ }
}

export function element<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, name: string, text?: string) {
  const node = parent.ownerDocument.createElement(tag);
  node.className = `lh-marimo-${name}`;
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

export function button(parent: HTMLElement, label: string, signal: AbortSignal, click: () => void) {
  const node = element(parent, "button", "button", label);
  node.type = "button";
  node.addEventListener("click", click, { signal });
  return node;
}

// Host DOM only. Expanding discloses the full scope; only the explicit button persists trust.
export function localExecutionChoice(parent: HTMLElement, store: PluginStore, signal: AbortSignal, openSettings?: () => void) {
  const gate = element(parent, "details", "consent");
  element(gate, "summary", "caption", "Run notebooks on this computer");
  element(gate, "p", "caption", "If you allow local Python, all notebooks in this plugin, including saved and future lessons, can run with your permissions. The code can read or change files, use the network and start programs. Turn it off in Marimo Visualizer settings to stop local notebooks.");
  let saving = false;
  const allow = button(gate, "Allow local Python for all notebooks", signal, async () => {
    if (!gate.open || gate.hidden || allow.disabled || store.state.loading || store.state.error || !store.state.loaded || store.state.settings.trustLocalPython) return;
    saving = allow.disabled = true;
    result.textContent = "";
    try { await store.updateSettings({ trustLocalPython: true }, signal); }
    catch (reason) { if (!signal.aborted) result.textContent = message(reason); }
    finally {
      saving = false;
      if (!signal.aborted) allow.disabled = store.state.loading || !!store.state.error;
    }
  });
  const result = element(parent, "div", "error");
  result.setAttribute("role", "status");
  const settings = openSettings && button(parent, "Open Settings", signal, openSettings);
  store.subscribe(signal, ({ loaded, loading, error, settings: state }) => {
    gate.hidden = !loaded || state.trustLocalPython;
    allow.disabled = saving || loading || !!error || gate.hidden;
    if (state.trustLocalPython) { gate.open = false; result.textContent = ""; }
    if (settings) settings.hidden = !loaded || state.trustLocalPython;
  });
}

export function resolveDark(mode: ThemeMode, hostDark: boolean) {
  return mode === "auto" ? hostDark : mode === "dark";
}

interface Palette {
  dark: boolean;
  bg: string;
  fg: string;
  border: string;
  muted: string;
  mutedFg: string;
  fontSans?: string | undefined;
  fontMono?: string | undefined;
}

export function buildHostThemePalette(mode: ThemeMode, hostDark: boolean, readStyles: () => Pick<CSSStyleDeclaration, "getPropertyValue">): Palette {
  const dark = resolveDark(mode, hostDark);
  const fallback = dark
    ? { dark, bg: "#18181b", fg: "#fafafa", border: "#3f3f46", muted: "#27272a", mutedFg: "#a1a1aa" }
    : { dark, bg: "#ffffff", fg: "#18181b", border: "#e4e4e7", muted: "#f4f4f5", mutedFg: "#52525b" };
  if (dark !== hostDark) return fallback;
  const styles = readStyles();
  const token = (name: string) => styles.getPropertyValue(`--${name}`).trim();
  return {
    dark,
    bg: token("card") || token("background") || fallback.bg,
    fg: token("card-foreground") || token("foreground") || fallback.fg,
    border: token("border") || fallback.border,
    muted: token("muted") || fallback.muted,
    mutedFg: token("muted-foreground") || fallback.mutedFg,
    fontSans: token("font-sans"),
    fontMono: token("font-mono"),
  };
}

interface ThemeSource {
  get(mode: ThemeMode): Palette;
  subscribe(signal: AbortSignal, listener: () => void): void;
}
const themeSources = new WeakMap<Document, ThemeSource>();

function themeSourceFor(doc: Document): ThemeSource {
  let source = themeSources.get(doc);
  if (source) return source;
  const win = doc.defaultView!;
  const html = doc.documentElement;
  const listeners = new Set<() => void>();
  const palettes = new Map<boolean, Palette>();
  const observer = new win.MutationObserver(() => {
    palettes.clear();
    for (const listener of listeners) listener();
  });
  observer.observe(html, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  source = {
    get(mode: ThemeMode) {
      const hostDark = html.classList.contains("dark");
      const dark = resolveDark(mode, hostDark);
      let palette = palettes.get(dark);
      if (!palette) {
        palette = buildHostThemePalette(mode, hostDark, () => win.getComputedStyle(html));
        palettes.set(dark, palette);
      }
      return palette;
    },
    subscribe(signal: AbortSignal, listener: () => void) {
      listeners.add(listener);
      signal.addEventListener("abort", () => {
        listeners.delete(listener);
        if (!listeners.size) { observer.disconnect(); themeSources.delete(doc); }
      }, { once: true });
    },
  };
  themeSources.set(doc, source);
  return source;
}

export function followHostScheme(node: HTMLElement, signal: AbortSignal) {
  const themes = themeSourceFor(node.ownerDocument);
  const sync = () => { node.style.colorScheme = themes.get("auto").dark ? "dark" : "light"; };
  sync();
  themes.subscribe(signal, sync);
}

let traceId = 0;

function observeStage(stage: HTMLElement, child: HTMLIFrameElement, origin: string, signal: AbortSignal, onResize: () => void) {
  const win = stage.ownerDocument.defaultView!;
  if (!win.ResizeObserver) return;
  let lastStageWidth = Math.round(stage.getBoundingClientRect().width);
  let debounce: number | undefined;
  let trailing: number | undefined;
  const cancel = () => { win.clearTimeout(debounce); win.clearTimeout(trailing); };
  const relayout = () => { child.contentWindow?.postMessage({ type: "lh-marimo-relayout" }, origin); };
  const observer = new win.ResizeObserver(([entry]) => {
    if (!entry) return;
    onResize();
    const width = Math.round(entry.contentRect.width);
    if (Math.abs(width - lastStageWidth) < 2) return;
    lastStageWidth = width;
    cancel();
    debounce = win.setTimeout(relayout, 60);
    trailing = win.setTimeout(relayout, 260);
  });
  observer.observe(stage);
  signal.addEventListener("abort", () => { observer.disconnect(); cancel(); }, { once: true });
}

function addResizeGrip(root: HTMLElement, initial: number, signal: AbortSignal, onAuto: (height: number) => void) {
  const footer = element(root, "div", "size");
  const grip = element(footer, "div", "grip");
  const label = element(footer, "label", "height", "Height (px)");
  const field = element(label, "input", "number");
  field.type = "number";
  field.min = "240";
  field.max = String(MAX_HEIGHT);
  field.placeholder = "Auto";
  field.title = "Set notebook height in pixels; clear for automatic height";
  grip.tabIndex = 0;
  grip.setAttribute("role", "separator");
  grip.setAttribute("aria-orientation", "horizontal");
  grip.setAttribute("aria-label", "Notebook height. Use Up or Down to resize; Home to restore auto-height.");
  grip.title = "Drag to resize · Double-click to reset auto-height";
  grip.setAttribute("aria-valuemin", "240");
  grip.setAttribute("aria-valuemax", String(MAX_HEIGHT));

  let height = initial, lastAuto = initial, manual = false, offset = 0, pending: number | undefined, target = initial;
  const win = root.ownerDocument.defaultView!;
  const resize = (px: number, user = false) => {
    if (user) manual = true;
    height = Math.max(240, Math.min(MAX_HEIGHT, Math.round(px)));
    const cssHeight = `${height}px`;
    if (root.style.height !== cssHeight) root.style.height = cssHeight;
    if (user) field.value = String(height);
    grip.setAttribute("aria-valuenow", String(height));
    grip.setAttribute("aria-valuetext", `${height} pixels, ${manual ? "manual" : "automatic"}`);
  };
  resize(initial);
  const cancelDrag = () => { if (pending !== undefined) win.cancelAnimationFrame(pending); pending = undefined; };
  const resetHeight = () => { cancelDrag(); manual = false; field.value = ""; resize(lastAuto); };
  button(footer, "Auto", signal, resetHeight).title = "Restore automatic notebook height";
  signal.addEventListener("abort", cancelDrag, { once: true });

  field.addEventListener("change", () => {
    cancelDrag();
    if (!field.value) resetHeight();
    else if (Number.isFinite(field.valueAsNumber)) resize(field.valueAsNumber, true);
  }, { signal });
  grip.addEventListener("pointercancel", cancelDrag, { signal });
  grip.addEventListener("dblclick", resetHeight, { signal });
  grip.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    offset = height - event.clientY;
    grip.setPointerCapture(event.pointerId);
  }, { signal });
  grip.addEventListener("pointermove", event => {
    if (!grip.hasPointerCapture(event.pointerId)) return;
    target = offset + event.clientY;
    pending ??= win.requestAnimationFrame(() => { pending = undefined; resize(target, true); });
  }, { signal });
  grip.addEventListener("keydown", event => {
    if (event.key === "Home") { event.preventDefault(); resetHeight(); return; }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    cancelDrag();
    resize(height + (event.key === "ArrowDown" ? 20 : -20), true);
  }, { signal });

  return {
    autoResize(px: number) {
      const next = px + footer.offsetHeight;
      if (next === lastAuto) return;
      lastAuto = next;
      onAuto(next);
      if (!manual) resize(next);
    },
  };
}

function createWatchdog(win: Window) {
  let timer: number | undefined;
  let stalled = false;
  return {
    get stalled() { return stalled; },
    clear() { win.clearTimeout(timer); timer = undefined; stalled = false; },
    arm(ms: number, onTimeout: () => void) {
      if (stalled || timer !== undefined) return;
      timer = win.setTimeout(() => { stalled = true; onTimeout(); }, ms);
    },
  };
}

interface FrameOptions {
  routeSlug: string;
  title: string;
  store: PluginStore;
  signal: AbortSignal;
  openSettings?: (() => void) | undefined;
  shouldPark?: (() => boolean) | undefined;
  onEscape: () => void;
  onStep?: ((step: number) => void) | undefined;
  onState: (state: "loading" | "ready" | "error" | "idle") => void;
}

export function mountMarimoFrame(container: HTMLElement, options: FrameOptions) {
  const { store, signal, onState } = options;
  signal.throwIfAborted();
  const root = element(container, "div", "frame");
  const doc = root.ownerDocument;
  const win = doc.defaultView!;

  const banner = element(root, "div", "banner");
  banner.hidden = true;
  const summary = element(banner, "div", "info");
  const heading = element(summary, "strong", "title");
  heading.setAttribute("role", "alert");
  const feedback = element(summary, "div", "muted");
  const details = element(summary, "details", "details");
  element(details, "summary", "caption", "Technical details");
  const error = element(details, "pre", "diagnostic");
  const actions = element(banner, "div", "actions");
  const retry = button(actions, "Retry", signal, reload);
  const dismiss = button(actions, "Dismiss", signal, () => { if (!dismiss.hidden) banner.hidden = true; });

  const stage = element(root, "div", "stage");
  const status = element(stage, "div", "status");
  const progress = element(status, "span", "progress");
  progress.setAttribute("role", "status");
  const shimmer = element(status, "div", "shimmer");
  shimmer.setAttribute("aria-hidden", "true");
  shimmer.hidden = true;
  localExecutionChoice(status, store, signal, options.openSettings);

  const themes = themeSourceFor(doc);
  let palette: Palette;
  let syncTheme: (() => void) | undefined;
  let expanded = false;
  let postLayout: (() => void) | undefined;
  let keep: (() => void) | undefined;
  let frame: HTMLIFrameElement | undefined;
  let previous: HTMLIFrameElement | undefined;
  let queued = false, admitted = false, starting = false;
  let attachRetry: number | undefined, settling: number | undefined;
  let loadedRoute: string | undefined;
  let navigation: AbortController | undefined;
  let connection: "waiting" | "timed-out" | "disconnected" | "complete" = "waiting";

  const settingsWatch = createWatchdog(win);
  const startupWatch = createWatchdog(win);
  const dropPrevious = () => { previous?.remove(); previous = undefined; };

  function syncLayout(next: boolean) {
    if (expanded === next) return;
    expanded = next;
    if (next && !visible) { io?.disconnect(); io = undefined; visible = true; render(); }
    postLayout?.();
  }

  const rootWidth = () => root.getBoundingClientRect?.().width ?? 0;
  const sizer = addResizeGrip(root, recallHeight(win, options.routeSlug, rootWidth()) ?? 540, signal,
    height => rememberHeight(win, options.routeSlug, rootWidth(), height));

  let visible = !win.IntersectionObserver;
  let io: IntersectionObserver | undefined;
  const loadHere = button(status, "Load notebook", signal, () => {
    if (!trusted() || !io || loadHere.hidden) return;
    io.disconnect(); io = undefined; visible = true; render();
  });
  loadHere.hidden = true;

  if (!visible) {
    const parentOf = (el: Element): Element | null => {
      const tree = el.getRootNode?.();
      return el.assignedSlot || el.parentElement || (Check(HostRootSchema, tree) ? tree.host : null);
    };
    let scrollRoot: Element | null = parentOf(root);
    while (scrollRoot && scrollRoot !== doc.documentElement) {
      const ov = win.getComputedStyle(scrollRoot).overflowY;
      if (ov === "auto" || ov === "scroll") break;
      scrollRoot = parentOf(scrollRoot);
    }
    io = new win.IntersectionObserver(entries => {
      if (!io || !entries.length) return;
      win.clearTimeout(settling);
      const entry = entries[entries.length - 1]!;
      if (!entry.isIntersecting) { visible = false; render(); return; }
      const rect = entry.boundingClientRect;
      const admit = () => { visible = true; render(); };
      if (rect && rect.height > 0 && rect.bottom > 0 && rect.top < win.innerHeight) admit();
      else settling = win.setTimeout(admit, 120);
    }, { root: scrollRoot && scrollRoot !== doc.documentElement ? scrollRoot : null, rootMargin: "700px 0px" });
    io.observe(root);
  }

  const applyTheme = (node: HTMLElement) => {
    node.style.backgroundColor = palette.bg;
    node.style.colorScheme = palette.dark ? "dark" : "light";
  };
  const updateTheme = (next: Palette) => {
    palette = next;
    applyTheme(stage);
    stage.style.color = palette.mutedFg;
  };
  themes.subscribe(signal, render);

  function clearNavigation() {
    if (!signal.aborted) onState("loading");
    syncTheme = postLayout = keep = loadedRoute = undefined;
    navigation?.abort();
    frame?.remove();
    frame = undefined;
    connection = "waiting";
    stage.dataset.preview = "false";
    banner.hidden = true;
    status.hidden = false;
  }
  const clearFrame = () => { dropPrevious(); clearNavigation(); };

  function fail(text: string, action = "Some output may be unavailable. Retry to reload the notebook.", title = "Notebook couldn't render") {
    onState("error");
    dropPrevious();
    heading.textContent = title;
    retry.textContent = connection === "disconnected" ? "Reload" : "Retry";
    dismiss.hidden = connection !== "complete";
    feedback.textContent = action;
    error.textContent = text.slice(0, 1500);
    details.open = false;
    banner.hidden = false;
    status.hidden = true;
  }

  const trusted = () => store.state.loaded && store.state.settings.trustLocalPython;
  const watchStartup = () => startupWatch.arm(60_000, () =>
    fail("The local Python runtime did not report ready within 60 seconds.", "Python is taking longer than expected. Setup may still be running. Retry to check the runtime."));

  async function start() {
    if (starting || signal.aborted || !trusted()) return;
    starting = true;
    progress.textContent = "Warming Python & marimo runtime…";
    try { await store.ensureReady(); }
    catch (reason) {
      if (!signal.aborted && trusted() && !frame) { startupWatch.clear(); fail(message(reason)); }
    } finally { starting = false; }
  }

  function render() {
    if (signal.aborted) return;
    const { runtime, loaded, loading, error: loadErr } = store.state;
    const live = trusted();
    const next = themes.get(live ? store.state.settings.themeMode : "auto");
    const paletteChanged = palette !== next;
    if (paletteChanged) updateTheme(next);
    root.dataset.inactive = String(!live);
    loadHere.hidden = !live || visible;
    shimmer.hidden = !live || !visible;
    if (loaded || loadErr) settingsWatch.clear();

    if (!live) {
      startupWatch.clear();
      if (!loaded && settingsWatch.stalled && !loadErr) return;
      clearFrame();
      if (loadErr) {
        fail(loadErr, "Retry to check your local Python permissions.", loaded ? "Couldn't refresh settings" : "Couldn't load settings");
        return;
      }
      if (!loaded) {
        settingsWatch.arm(20_000, () =>
          fail("Settings did not load within 20 seconds. Python has not been started.", "Settings have not loaded. Retry to check again."));
      }
      if (loaded) onState("idle");
      progress.textContent = !loaded ? "Loading visualizer settings…" :
        `Live Python is off. You can ${store.state.settings.includeCode ? "view or download" : "download"} the source without running it. Review the option below or open Marimo Visualizer settings.`;
      return;
    }

    const theme = palette.dark ? "dark" : "light";
    const routeKey = `${runtime.baseUrl}|${options.routeSlug}|${theme}`;
    if (!visible && !isParked(routeKey)) {
      startupWatch.clear();
      status.hidden = false;
      onState("idle");
      progress.textContent = "This notebook starts when it comes into view. You can also load it now.";
      return;
    }

    if (runtime.phase !== "ready" || !runtime.baseUrl) {
      if (loadErr || runtime.phase === "error") {
        startupWatch.clear();
        clearFrame();
        fail(loadErr || runtime.error || "Runtime unavailable", "Python is not ready. Retry, or check the runtime in Settings.");
        return;
      }
      if (startupWatch.stalled) return;
      clearFrame();
      watchStartup();
      if (runtime.phase === "idle" && !loading) void start();
      progress.textContent = runtime.progressMessage || "Warming Python & marimo runtime…";
      return;
    }

    startupWatch.clear();
    if (frame && loadedRoute === routeKey) {
      if (paletteChanged) { applyTheme(frame); syncTheme?.(); }
      return;
    }
    if (queued) return;
    if (isParked(routeKey) && !stage.isConnected) {
      attachRetry ??= win.requestAnimationFrame(() => { attachRetry = undefined; if (!signal.aborted) render(); });
      return;
    }

    const kept = takeParked(routeKey, stage);
    if (!kept && !admitted) {
      clearNavigation();
      progress.textContent = "Opening notebook…";
      if (!requestOpening(signal, () => {
        queued = false;
        admitted = true;
        try { render(); }
        finally { if (admitted) { admitted = false; finishOpening(); } }
      })) { queued = true; return; }
    }
    if (!kept) admitted = false;
    visible = true;
    io?.disconnect();
    io = undefined;
    if (!kept) { clearNavigation(); progress.textContent = "Opening notebook…"; }
    else { navigation?.abort(); frame?.remove(); banner.hidden = true; }

    const url = buildNotebookUrl(runtime.baseUrl, options.routeSlug, true, theme, true);
    const origin = new URL(url).origin;
    navigation = new AbortController();
    const nav = navigation.signal;
    const child = frame = kept?.frame ?? doc.createElement("iframe");
    loadedRoute = routeKey;
    child.title = options.title;
    if (!kept) {
      child.inert = true;
      child.referrerPolicy = "no-referrer";
      child.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-downloads");
    }
    applyTheme(child);

    let ready = !!kept, revealed = !!kept, painted = !!kept, settled = !!kept;
    let fallbackElapsed = false, renderFailed = false, slot = !kept;
    let nextHeight: number | undefined, holdTimer: number | undefined, fallback: number | undefined, renderWatchdog: number | undefined;
    let sent: string | undefined, lastHeight = 0;

    const id = ++traceId;
    const clock = win.performance;
    const navigationStart = clock?.now();
    const note = (phase: "bridge-ready" | "paint-hint" | "reveal-after-hint" | "reveal-fallback" | "settled") => {
      if (navigationStart === undefined) return;
      const name = `lh-marimo:navigation:${phase}`;
      try { clock.clearMeasures(name); clock.measure(name, { start: navigationStart, end: clock.now(), detail: { id } }); }
      catch { /* optional User Timing API */ }
    };
    const freeSlot = () => { if (slot) { slot = false; finishOpening(); } };
    const sendLayout = (resized = false) => {
      const availableHeight = expanded ? Math.round(stage.getBoundingClientRect().height || stage.clientHeight) : 0;
      if (resized && availableHeight === lastHeight) return;
      lastHeight = availableHeight;
      child.contentWindow?.postMessage({ type: "lh-marimo-layout", expanded, availableHeight }, origin);
    };
    postLayout = sendLayout;
    const watchStage = () => observeStage(stage, child, origin, nav, () => { if (expanded) sendLayout(true); });
    const applyHeight = () => {
      win.clearTimeout(holdTimer);
      holdTimer = undefined;
      if (nextHeight !== undefined && !expanded) sizer.autoResize(nextHeight);
    };
    syncTheme = () => {
      if (!ready || !child.contentWindow) return;
      const key = JSON.stringify(palette);
      if (sent === key) return;
      child.contentWindow.postMessage({ type: "lh-marimo-theme", ...palette }, origin);
      sent = key;
    };
    const reveal = () => {
      if (revealed || connection === "disconnected" || (!ready && !settled) || (!painted && (renderFailed || !fallbackElapsed))) return;
      revealed = true;
      note(painted ? "reveal-after-hint" : "reveal-fallback");
      win.clearTimeout(fallback);
      win.clearTimeout(renderWatchdog);
      stage.dataset.preview = String(!settled);
      child.inert = false;
      child.classList.add("lh-marimo-loaded");
    };
    const timeoutFailure = (text: string) => {
      if (renderFailed || connection !== "waiting") return;
      connection = "timed-out";
      freeSlot();
      fail(text, "You can keep waiting or retry to reload the notebook.", "Notebook is taking longer than expected");
    };

    const completion = kept ? undefined : win.setTimeout(() => timeoutFailure("No completed notebook output was reported in 45 seconds."), 45_000);
    const timeout = kept ? undefined : win.setTimeout(() => timeoutFailure("No bridge handshake within 10 seconds."), 10_000);
    nav.addEventListener("abort", () => {
      for (const t of [timeout, completion, holdTimer, fallback, renderWatchdog]) win.clearTimeout(t);
      freeSlot();
    }, { once: true });
    child.addEventListener("load", () => {
      if (!painted) fallback = win.setTimeout(() => { fallbackElapsed = true; reveal(); }, 1800);
    }, { signal: nav, once: true });

    win.addEventListener("message", event => {
      if (!child.contentWindow || event.source !== child.contentWindow || event.origin !== origin || connection === "disconnected") return;
      const msg = parseBridgeMessage(event.data);
      if (!msg) return;
      switch (msg.type) {
        case "lh-marimo-ready":
          if (ready) return;
          note("bridge-ready");
          win.clearTimeout(timeout);
          watchStage();
          ready = true;
          holdTimer = win.setTimeout(applyHeight, 2500);
          progress.textContent = "Waiting for notebook output…";
          if (!painted && !renderFailed && renderWatchdog === undefined) {
            renderWatchdog = win.setTimeout(() => {
              if (fallback === undefined) { timeoutFailure("No iframe load or paint within 4.5 seconds of connecting."); return; }
              fallbackElapsed = true;
              reveal();
            }, 4500);
          }
          syncTheme?.();
          reveal();
          sendLayout();
          break;
        case "lh-marimo-escape":
          options.onEscape();
          break;
        case "lh-marimo-step":
          if (expanded) options.onStep?.(msg.step);
          break;
        case "lh-marimo-paint":
        case "lh-marimo-painted":
          if (painted) return;
          note("paint-hint");
          painted = true;
          if (!expanded && msg.height !== undefined && Number.isFinite(msg.height) && msg.height > 0) {
            nextHeight = msg.height;
            sizer.autoResize(msg.height);
          }
          reveal();
          break;
        case "lh-marimo-rendered":
        case "lh-marimo-settled":
          if (!settled && (ready || msg.type === "lh-marimo-rendered")) {
            settled = painted = true;
            dropPrevious();
            freeSlot();
            applyHeight();
            win.clearTimeout(timeout);
            win.clearTimeout(completion);
            note("settled");
            connection = "complete";
            if (!renderFailed) { banner.hidden = true; onState("ready"); }
            dismiss.hidden = false;
            status.hidden = true;
            reveal();
            stage.dataset.preview = "false";
          }
          break;
        case "lh-marimo-disconnected":
          connection = "disconnected";
          freeSlot();
          child.inert = true;
          fail(msg.reason?.trim() ? msg.reason : "Connection to the Python kernel lost.",
            "Reload to start a new Python session.", "Notebook session disconnected");
          break;
        case "lh-marimo-height":
        case "lh-marimo-resize":
          if (expanded) break;
          nextHeight = msg.height;
          if (settled || holdTimer === undefined) applyHeight();
          break;
        case "lh-marimo-error":
          if (!renderFailed) {
            renderFailed = true;
            freeSlot();
            fail(msg.message || "Notebook reported an error.");
          }
          break;
      }
    }, { signal: nav });

    keep = () => {
      if (!frame || frame !== child || !settled || renderFailed || connection !== "complete") return;
      if (parkFrame(routeKey, child, origin, nextHeight ?? 0, store.state.settings.sessionTtlSeconds)) frame = undefined;
    };
    if (kept) {
      nextHeight = kept.height || undefined;
      connection = "complete";
      status.hidden = true;
      stage.dataset.preview = "false";
      child.inert = false;
      onState("ready");
      child.contentWindow?.postMessage({ type: "lh-marimo-resumed" }, origin);
      syncTheme();
      sendLayout();
      watchStage();
      applyHeight();
      return;
    }
    child.src = url;
    stage.append(child);
  }

  function reload() {
    if (signal.aborted) return;
    if (!store.state.loaded || store.state.error) { settingsWatch.clear(); void store.resync(); return; }
    if (!trusted()) return;
    const stalled = startupWatch.stalled;
    const refreshRuntime = connection === "timed-out" || connection === "disconnected" || store.state.runtime.phase !== "ready";
    startupWatch.clear();
    if (frame && connection === "complete" && !refreshRuntime && banner.hidden) {
      dropPrevious();
      previous = frame;
      frame = undefined;
      previous.inert = true;
      previous.classList.add("lh-marimo-previous");
    }
    clearNavigation();
    if (stalled) { watchStartup(); void store.resync(); return; }
    if (refreshRuntime) { watchStartup(); void start(); }
    else render();
  }

  signal.addEventListener("abort", () => {
    if (options.shouldPark?.()) keep?.();
    if (attachRetry !== undefined) win.cancelAnimationFrame(attachRetry);
    settingsWatch.clear();
    startupWatch.clear();
    win.clearTimeout(settling);
    io?.disconnect();
    clearFrame();
    root.remove();
  }, { once: true });
  beforeRemoval(root, signal, () => keep?.());
  store.subscribe(signal, render);
  return { reload, syncLayout };
}
