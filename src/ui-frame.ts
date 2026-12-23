import { buildNotebookUrl, type ThemeMode } from "./contract.ts";
import { message, type PluginStore } from "./ui-state.ts";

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
  fontSans?: string;
  fontMono?: string;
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
    dark, bg: token("card") || token("background") || fallback.bg,
    fg: token("card-foreground") || token("foreground") || fallback.fg,
    border: token("border") || fallback.border, muted: token("muted") || fallback.muted,
    mutedFg: token("muted-foreground") || fallback.mutedFg,
    fontSans: token("font-sans"), fontMono: token("font-mono"),
  };
}

function createThemeSource(doc: Document) {
  const win = doc.defaultView!;
  const html = doc.documentElement;
  const listeners = new Set<() => void>();
  const palettes = new Map<boolean, Palette>();
  const observer = new win.MutationObserver(() => {
    palettes.clear();
    for (const listener of listeners) listener();
  });
  observer.observe(html, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  return {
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
}
const themeSources = new WeakMap<Document, {
  get(mode: ThemeMode): Palette;
  subscribe(signal: AbortSignal, listener: () => void): void;
}>();

function themeSourceFor(doc: Document) {
  let source = themeSources.get(doc);
  if (!source) themeSources.set(doc, source = createThemeSource(doc));
  return source;
}

// The drawer is host UI. Its light-dark() highlight colors must not follow a notebook override.
export function followHostScheme(node: HTMLElement, signal: AbortSignal) {
  const themes = themeSourceFor(node.ownerDocument);
  const sync = () => { node.style.colorScheme = themes.get("auto").dark ? "dark" : "light"; };
  sync();
  themes.subscribe(signal, sync);
}

const primedOrigins = new WeakMap<Document, Set<string>>();
let traceId = 0;

export function primeBrowserAssets(doc: Document, baseUrl: string) {
  const origin = new URL(baseUrl).origin;
  let origins = primedOrigins.get(doc);
  if (!origins) primedOrigins.set(doc, origins = new Set());
  if (origins.has(origin)) return;
  if (origins.size >= 8) origins.delete(origins.values().next().value!);
  origins.add(origin);

  const win = doc.defaultView!;
  const primer = doc.createElement("iframe");
  primer.setAttribute("aria-hidden", "true");
  primer.tabIndex = -1;
  primer.referrerPolicy = "no-referrer";
  primer.setAttribute("sandbox", "allow-scripts allow-same-origin");
  primer.style.cssText = "display:none;position:absolute;width:0;height:0;border:0;pointer-events:none";
  primer.src = `${baseUrl.replace(/\/+$/, "")}/lh-api/warmup`;
  function remove() {
    win.clearTimeout(timeout);
    primer.remove();
  }
  const timeout = win.setTimeout(remove, 4000);
  primer.addEventListener("load", remove, { once: true });
  doc.body.append(primer);
}

function observeStage(stage: HTMLElement, child: HTMLIFrameElement, origin: string, signal: AbortSignal) {
  const win = stage.ownerDocument.defaultView!;
  let lastStageWidth = Math.round(stage.getBoundingClientRect().width);
  let debounce: number | undefined;
  let trailing: number | undefined;
  function cancel() {
    win.clearTimeout(debounce);
    win.clearTimeout(trailing);
  }
  function relayout() {
    child.contentWindow?.postMessage({ type: "lh-marimo-relayout" }, origin);
  }
  if (typeof win.ResizeObserver !== "function") return;
  const observer = new win.ResizeObserver(([entry]) => {
    if (!entry) return;
    const width = Math.round(entry.contentRect.width);
    if (Math.abs(width - lastStageWidth) < 2) return;
    lastStageWidth = width;
    cancel();
    debounce = win.setTimeout(relayout, 60);
    // Charts and grids can settle after the first measurement.
    trailing = win.setTimeout(relayout, 260);
  });
  observer.observe(stage);
  signal.addEventListener("abort", () => { observer.disconnect(); cancel(); }, { once: true });
}

function addResizeGrip(root: HTMLElement, initial: number, signal: AbortSignal) {
  const footer = element(root, "div", "size");
  const grip = element(footer, "div", "grip");
  const label = element(footer, "label", "height", "Height (px)");
  const field = element(label, "input", "number");
  field.type = "number";
  field.min = "240";
  field.max = "1400";
  field.placeholder = "Auto";
  field.title = "Set notebook height in pixels; clear for automatic height";
  grip.tabIndex = 0;
  grip.setAttribute("role", "separator");
  grip.setAttribute("aria-orientation", "horizontal");
  grip.setAttribute("aria-label", "Notebook height. Use Up or Down to resize; Home to restore auto-height.");
  grip.title = "Drag to resize · Double-click to reset auto-height";
  grip.setAttribute("aria-valuemin", "240");
  grip.setAttribute("aria-valuemax", "1400");
  let height = initial;
  let lastAuto = initial;
  let manual = false;
  const resize = (px: number, user = false) => {
    if (user) manual = true;
    height = Math.max(240, Math.min(user ? 1400 : 1200, Math.round(px)));
    const cssHeight = `${height}px`;
    if (root.style.height !== cssHeight) root.style.height = cssHeight;
    if (user) field.value = String(height);
    grip.setAttribute("aria-valuenow", String(height));
    grip.setAttribute("aria-valuetext", `${height} pixels, ${manual ? "manual" : "automatic"}`);
  };
  resize(initial);
  let offset = 0;
  const win = root.ownerDocument.defaultView!;
  let pending: number | undefined;
  let target = initial;
  function cancelDrag() {
    if (pending !== undefined) win.cancelAnimationFrame(pending);
    pending = undefined;
  }
  function resetHeight() {
    cancelDrag();
    manual = false;
    field.value = "";
    resize(lastAuto);
  }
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
    pending ??= win.requestAnimationFrame(() => {
      pending = undefined;
      resize(target, true);
    });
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
      lastAuto = Math.min(1200, px + footer.offsetHeight);
      if (!manual) resize(lastAuto, false);
    },
  };
}

interface Notebook { routeSlug: string; title: string }
interface FrameOptions extends Notebook {
  store: PluginStore;
  signal: AbortSignal;
  openSettings?: () => void;
}

export function mountMarimoFrame(container: HTMLElement, options: FrameOptions) {
  const { store, signal } = options;
  signal.throwIfAborted();
  const root = element(container, "div", "frame");
  const doc = root.ownerDocument;
  const win = doc.defaultView!;
  const banner = element(root, "div", "banner");
  banner.hidden = true;
  const summary = element(banner, "div", "info");
  element(summary, "strong", "title", "Notebook couldn't render").setAttribute("role", "alert");
  element(summary, "div", "muted", "Some output may be unavailable. Retry to reload the notebook.");
  const details = element(summary, "details", "details");
  element(details, "summary", "caption", "Technical details");
  const error = element(details, "pre", "diagnostic");
  const actions = element(banner, "div", "actions");
  button(actions, "Retry", signal, reload);
  button(actions, "Dismiss", signal, () => { banner.hidden = true; });
  const stage = element(root, "div", "stage");
  const status = element(stage, "div", "status");
  const progress = element(status, "span", "progress");
  progress.setAttribute("role", "status");
  const settingsButton = options.openSettings && button(status, "Open Settings", signal, options.openSettings);
  if (settingsButton) settingsButton.hidden = true;
  const themes = themeSourceFor(doc);
  let palette = themes.get(store.state.settings.themeMode);
  let syncTheme: (() => void) | undefined;
  const sizer = addResizeGrip(root, 540, signal);
  let frame: HTMLIFrameElement | undefined;
  let loadedRoute: string | undefined;
  let navigation: AbortController | undefined;
  let starting = false;
  let timedOut = false;
  let visible = typeof win.IntersectionObserver !== "function";
  let io: IntersectionObserver | undefined;
  if (!visible) {
    status.hidden = true;
    function containerOf(el: Element): Element | null {
      const tree = el.getRootNode?.();
      return el.assignedSlot || el.parentElement || (tree && "host" in tree ? (tree as ShadowRoot).host : null);
    }
    let scrollRoot: Element | null = containerOf(root);
    while (scrollRoot && scrollRoot !== doc.documentElement) {
      const ov = win.getComputedStyle(scrollRoot).overflowY;
      if (ov === "auto" || ov === "scroll") break;
      scrollRoot = containerOf(scrollRoot);
    }
    io = new win.IntersectionObserver(entries => {
      if (!io || !entries.length) return;
      visible = entries[entries.length - 1]!.isIntersecting;
      status.hidden = !visible && trusted();
      if (visible) render();
    }, { root: scrollRoot && scrollRoot !== doc.documentElement ? scrollRoot : null, rootMargin: "420px 0px" });
    io.observe(root);
  }

  function applyTheme(node: HTMLElement) {
    node.style.backgroundColor = palette.bg;
    node.style.colorScheme = palette.dark ? "dark" : "light";
  }
  function updateTheme(next: Palette) {
    palette = next;
    applyTheme(stage);
    stage.style.color = palette.mutedFg;
  }
  updateTheme(palette);
  themes.subscribe(signal, render);

  function clearFrame() {
    syncTheme = undefined;
    navigation?.abort();
    frame?.remove();
    frame = undefined;
    loadedRoute = undefined;
    banner.hidden = true;
    status.hidden = false;
  }
  function fail(text: string) {
    error.textContent = text.slice(0, 1500);
    details.open = false;
    banner.hidden = false;
    status.hidden = true;
  }
  // Never launch Python from a cached card until the persisted local trust choice is known.
  const trusted = () => store.state.loaded && store.state.settings.trustLocalPython === true;
  async function start() {
    if (starting || signal.aborted || !trusted()) return;
    starting = true;
    progress.textContent = "Warming Python & marimo runtime…";
    try { await store.ensureReady(); }
    catch (reason) {
      if (!signal.aborted && trusted() && !frame) fail(message(reason));
    } finally { starting = false; }
  }
  function render() {
    if (signal.aborted) return;
    const { runtime, loaded, loading, error } = store.state;
    const live = trusted();
    const next = themes.get(live ? store.state.settings.themeMode : "auto");
    const paletteChanged = palette !== next;
    if (paletteChanged) updateTheme(next);
    root.dataset.inactive = String(!live);
    if (settingsButton) settingsButton.hidden = !loaded || live;
    if (!live) {
      clearFrame();
      progress.textContent = !loaded ? (error || "Loading visualizer settings…") :
        `Live Python is off. You can ${store.state.settings.includeCode ? "view or download" : "download"} the source without running it. To run it, review “Trust local Python execution” in Marimo Visualizer settings.`;
      return;
    }
    if (!visible) {
      if (runtime.phase === "ready" && runtime.baseUrl) primeBrowserAssets(doc, runtime.baseUrl);
      return;
    }
    if (runtime.phase !== "ready" || !runtime.baseUrl) {
      clearFrame();
      if (error) return fail(error);
      if (runtime.phase === "error") return fail(runtime.error || "Runtime unavailable");
      if (runtime.phase === "idle" && !loading) void start();
      progress.textContent = runtime.progressMessage || "Warming Python & marimo runtime…";
      return;
    }
    const theme = palette.dark ? "dark" : "light";
    const routeKey = `${runtime.baseUrl}|${options.routeSlug}|${theme}`;
    if (frame && loadedRoute === routeKey) {
      if (paletteChanged) { applyTheme(frame); syncTheme?.(); }
      return;
    }
    io?.disconnect();
    io = undefined;
    clearFrame();
    progress.textContent = "Opening notebook…";
    primeBrowserAssets(doc, runtime.baseUrl);
    const url = buildNotebookUrl(runtime.baseUrl, options.routeSlug, true, theme, true);
    const origin = new URL(url).origin;
    navigation = new AbortController();
    const nav = navigation.signal;
    const child = frame = doc.createElement("iframe");
    loadedRoute = routeKey;
    timedOut = false;
    child.title = options.title;
    child.inert = true;
    child.referrerPolicy = "no-referrer";
    child.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-downloads allow-popups");
    applyTheme(child);
    let ready = false;
    let revealed = false;
    const id = ++traceId;
    const clock = win.performance;
    const navigationStart = clock?.now();
    // Diagnostic hints only: neither bridge receipt nor removing opacity proves pixels/input.
    // Bounded buffer per phase; live observers can correlate by this non-identifying navigation id.
    function note(phase: "bridge-ready" | "paint-hint" | "reveal-after-hint" | "reveal-fallback") {
      if (navigationStart === undefined) return;
      const name = `lh-marimo:navigation:${phase}`;
      try {
        clock.clearMeasures(name);
        clock.measure(name, { start: navigationStart, end: clock.now(), detail: { id } });
      } catch { /* Unsupported User Timing API must not affect a card. */ }
    }
    let painted = false;
    let fallbackElapsed = false;
    let renderFailed = false;
    let fallback: number | undefined;
    let renderWatchdog: number | undefined;
    let sent: string | undefined;
    syncTheme = () => {
      if (!ready || !child.contentWindow) return;
      const key = JSON.stringify(palette);
      if (sent === key) return;
      child.contentWindow.postMessage({ type: "lh-marimo-theme", ...palette }, origin);
      sent = key;
    };
    function reveal() {
      if (revealed || !ready || (!painted && (renderFailed || !fallbackElapsed))) return;
      revealed = true;
      note(painted ? "reveal-after-hint" : "reveal-fallback");
      win.clearTimeout(fallback);
      win.clearTimeout(renderWatchdog);
      status.hidden = true;
      child.inert = false;
      child.classList.add("lh-marimo-loaded");
    }
    function timeoutFailure(text: string) {
      if (renderFailed) return;
      timedOut = true;
      navigation?.abort();
      fail(text);
    }
    const timeout = win.setTimeout(() => {
      timeoutFailure("The notebook did not connect within 10 seconds. Check the Python runtime in Settings.");
    }, 10_000);
    nav.addEventListener("abort", () => {
      win.clearTimeout(timeout);
      win.clearTimeout(fallback);
      win.clearTimeout(renderWatchdog);
    }, { once: true });
    child.addEventListener("load", () => {
      if (!painted) fallback = win.setTimeout(() => { fallbackElapsed = true; reveal(); }, 1800);
    }, { signal: nav, once: true });
    win.addEventListener("message", event => {
      if (!child.contentWindow || event.source !== child.contentWindow || event.origin !== origin) return;
      const data = event.data;
      if (!data || typeof data !== "object" || Array.isArray(data)) return;
      switch (data.type) {
        case "lh-marimo-ready":
          if (ready) return;
          note("bridge-ready");
          win.clearTimeout(timeout);
          observeStage(stage, child, origin, nav);
          ready = true;
          if (!painted && !renderFailed && renderWatchdog === undefined) {
            renderWatchdog = win.setTimeout(() => {
              if (fallback === undefined) return timeoutFailure("The notebook connected but did not finish loading. Retry to reconnect.");
              fallbackElapsed = true;
              reveal();
            }, 4500);
          }
          syncTheme?.();
          reveal();
          break;
        case "lh-marimo-painted":
          if (painted) return;
          note("paint-hint");
          painted = true;
          reveal();
          break;
        case "lh-marimo-resize":
          if (Number.isFinite(data.height) && data.height > 0) sizer.autoResize(data.height);
          break;
        case "lh-marimo-error":
          if (typeof data.message === "string" && data.message && !renderFailed) {
            renderFailed = true;
            fail(data.message);
          }
          break;
      }
    }, { signal: nav });
    child.src = url;
    stage.append(child);
  }
  function reload() {
    if (signal.aborted || !trusted()) return;
    clearFrame();
    const refreshRuntime = timedOut || store.state.runtime.phase !== "ready";
    if (refreshRuntime) void start();
    if (store.state.error) void store.resync();
    else if (!refreshRuntime) render();
  }
  signal.addEventListener("abort", () => {
    io?.disconnect(); clearFrame(); root.remove();
  }, { once: true });
  store.subscribe(signal, render);
  return { reload };
}
