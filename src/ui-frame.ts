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

function observeStage(stage: HTMLElement, child: HTMLIFrameElement, origin: string, signal: AbortSignal, onResize: () => void) {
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
    onResize();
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
  onEscape: () => void;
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
  const dismiss = button(actions, "Dismiss", signal, () => {
    if (!dismiss.hidden) banner.hidden = true;
  });
  const stage = element(root, "div", "stage");
  const status = element(stage, "div", "status");
  const progress = element(status, "span", "progress");
  progress.setAttribute("role", "status");
  localExecutionChoice(status, store, signal, options.openSettings);
  const themes = themeSourceFor(doc);
  let palette = themes.get(store.state.settings.themeMode);
  let syncTheme: (() => void) | undefined;
  let expanded = false;
  let postLayout: (() => void) | undefined;
  function syncLayout(next: boolean) {
    if (expanded === next) return;
    expanded = next;
    postLayout?.();
  }
  const sizer = addResizeGrip(root, 540, signal);
  let frame: HTMLIFrameElement | undefined;
  let loadedRoute: string | undefined;
  let navigation: AbortController | undefined;
  let starting = false;
  let connection: "waiting" | "timed-out" | "disconnected" | "complete" = "waiting";
  let settingsTimer: number | undefined;
  let settingsStalled = false;
  function clearSettingsWait() {
    win.clearTimeout(settingsTimer);
    settingsTimer = undefined;
    settingsStalled = false;
  }
  let startupTimer: number | undefined;
  let startupStalled = false;
  function endStartupWait() {
    win.clearTimeout(startupTimer);
    startupTimer = undefined;
    startupStalled = false;
  }
  function watchStartup() {
    if (startupStalled || startupTimer !== undefined) return;
    startupTimer = win.setTimeout(() => {
      startupStalled = true;
      fail("The local Python runtime did not report ready within 60 seconds.", "Python is taking longer than expected. Setup may still be running. Retry to check the runtime.");
    }, 60_000);
  }
  let visible = typeof win.IntersectionObserver !== "function";
  let io: IntersectionObserver | undefined;
  const loadHere = button(status, "Load notebook", signal, () => {
    if (!trusted() || !io || loadHere.hidden) return;
    io.disconnect(); io = undefined; visible = true; render();
  });
  loadHere.hidden = true;
  if (!visible) {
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
      render();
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
    if (!signal.aborted) onState("loading");
    syncTheme = undefined;
    postLayout = undefined;
    navigation?.abort();
    frame?.remove();
    frame = undefined;
    loadedRoute = undefined;
    connection = "waiting";
    stage.dataset.preview = "false";
    banner.hidden = true;
    status.hidden = false;
  }
  function fail(text: string, action = "Some output may be unavailable. Retry to reload the notebook.", title = "Notebook couldn't render") {
    onState("error");
    heading.textContent = title;
    retry.textContent = connection === "disconnected" ? "Reload" : "Retry";
    dismiss.hidden = connection !== "complete";
    feedback.textContent = action;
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
      if (!signal.aborted && trusted() && !frame) { endStartupWait(); fail(message(reason)); }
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
    loadHere.hidden = !live || visible;
    if (loaded || error) clearSettingsWait();
    if (!live) {
      endStartupWait();
      if (!loaded && settingsStalled && !error) return;
      clearFrame();
      if (error) {
        fail(error, "Retry to check your local Python permissions.", loaded ? "Couldn't refresh settings" : "Couldn't load settings");
        return;
      }
      if (!loaded && settingsTimer === undefined) {
        settingsTimer = win.setTimeout(() => {
          settingsStalled = true;
          fail("Settings did not load within 20 seconds. Python has not been started.", "Settings have not loaded. Retry to check again.");
        }, 20_000);
      }
      if (loaded) onState("idle");
      progress.textContent = !loaded ? "Loading visualizer settings…" :
        `Live Python is off. You can ${store.state.settings.includeCode ? "view or download" : "download"} the source without running it. Review the option below or open Marimo Visualizer settings.`;
      return;
    }
    if (!visible) {
      endStartupWait();
      status.hidden = false;
      onState("idle");
      progress.textContent = "This notebook starts when it comes into view. You can also load it now.";
      if (runtime.phase === "ready" && runtime.baseUrl) primeBrowserAssets(doc, runtime.baseUrl);
      return;
    }
    if (runtime.phase !== "ready" || !runtime.baseUrl) {
      if (error || runtime.phase === "error") {
        endStartupWait(); clearFrame(); return fail(error || runtime.error || "Runtime unavailable", "Python is not ready. Retry, or check the runtime in Settings.");
      }
      if (startupStalled) return;
      clearFrame();
      watchStartup();
      if (runtime.phase === "idle" && !loading) void start();
      progress.textContent = runtime.progressMessage || "Warming Python & marimo runtime…";
      return;
    }
    endStartupWait();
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
    function note(phase: "bridge-ready" | "paint-hint" | "reveal-after-hint" | "reveal-fallback" | "settled") {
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
    let settled = false;
    let fallback: number | undefined;
    let renderWatchdog: number | undefined;
    let sent: string | undefined;
    let lastHeight = 0;
    function sendLayout(resized = false) {
      const availableHeight = expanded ? Math.round(stage.getBoundingClientRect().height || stage.clientHeight) : 0;
      if (resized && availableHeight === lastHeight) return;
      lastHeight = availableHeight;
      child.contentWindow?.postMessage({ type: "lh-marimo-layout", expanded, availableHeight }, origin);
    }
    postLayout = () => {
      sendLayout();
      if (!expanded) child.contentWindow?.postMessage({ type: "lh-marimo-relayout" }, origin);
    };
    syncTheme = () => {
      if (!ready || !child.contentWindow) return;
      const key = JSON.stringify(palette);
      if (sent === key) return;
      child.contentWindow.postMessage({ type: "lh-marimo-theme", ...palette }, origin);
      sent = key;
    };
    function reveal() {
      if (revealed || connection === "disconnected" || (!ready && !settled) || (!painted && (renderFailed || !fallbackElapsed))) return;
      revealed = true;
      note(painted ? "reveal-after-hint" : "reveal-fallback");
      win.clearTimeout(fallback);
      win.clearTimeout(renderWatchdog);
      stage.dataset.preview = String(!settled);
      child.inert = false;
      child.classList.add("lh-marimo-loaded");
    }
    function timeoutFailure(text: string) {
      if (renderFailed || connection !== "waiting") return;
      // A deadline is not a navigation boundary: the same notebook can still finish.
      connection = "timed-out";
      fail(text, "You can keep waiting or retry to reload the notebook.", "Notebook is taking longer than expected");
    }
    // A bridge handshake, iframe load, or visible introduction is not completion.
    const completion = win.setTimeout(() => {
      timeoutFailure("No completed notebook output was reported in 45 seconds.");
    }, 45_000);
    const timeout = win.setTimeout(() => {
      timeoutFailure("No bridge handshake within 10 seconds.");
    }, 10_000);
    nav.addEventListener("abort", () => {
      win.clearTimeout(timeout);
      win.clearTimeout(completion);
      win.clearTimeout(fallback);
      win.clearTimeout(renderWatchdog);
    }, { once: true });
    child.addEventListener("load", () => {
      if (!painted) fallback = win.setTimeout(() => { fallbackElapsed = true; reveal(); }, 1800);
    }, { signal: nav, once: true });
    win.addEventListener("message", event => {
      if (!child.contentWindow || event.source !== child.contentWindow || event.origin !== origin) return;
      const data = event.data;
      if (!data || typeof data !== "object" || Array.isArray(data) || connection === "disconnected") return;
      switch (data.type) {
        case "lh-marimo-ready":
          if (ready) return;
          note("bridge-ready");
          win.clearTimeout(timeout);
          observeStage(stage, child, origin, nav, () => {
            if (expanded) sendLayout(true);
          });
          ready = true;
          progress.textContent = "Waiting for notebook output…";
          if (!painted && !renderFailed && renderWatchdog === undefined) {
            renderWatchdog = win.setTimeout(() => {
              if (fallback === undefined) return timeoutFailure("No iframe load or paint within 4.5 seconds of connecting.");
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
        case "lh-marimo-paint":
        case "lh-marimo-painted":
          if (painted) return;
          note("paint-hint");
          painted = true;
          reveal();
          break;
        case "lh-marimo-rendered":
        case "lh-marimo-settled":
          if (!settled && (ready || data.type === "lh-marimo-rendered")) {
            settled = painted = true;
            win.clearTimeout(timeout);
            win.clearTimeout(completion);
            note("settled");
            connection = "complete";
            if (!renderFailed) {
              banner.hidden = true;
              onState("ready");
            }
            dismiss.hidden = false;
            status.hidden = true;
            reveal();
            stage.dataset.preview = "false";
          }
          break;
        case "lh-marimo-disconnected":
          connection = "disconnected";
          child.inert = true;
          fail(typeof data.reason === "string" && data.reason.trim() ? data.reason : "Connection to the Python kernel lost.",
            "Reload to start a new Python session.", "Notebook session disconnected");
          break;
        case "lh-marimo-height":
        case "lh-marimo-resize":
          if (!expanded && Number.isFinite(data.height) && data.height > 0) sizer.autoResize(data.height);
          break;
        case "lh-marimo-error":
          if (!renderFailed) {
            renderFailed = true;
            fail(typeof data.message === "string" && data.message ? data.message : "Notebook reported an error.");
          }
          break;
      }
    }, { signal: nav });
    child.src = url;
    stage.append(child);
  }
  function reload() {
    if (signal.aborted) return;
    if (!store.state.loaded || store.state.error) {
      clearSettingsWait(); void store.resync(); return;
    }
    if (!trusted()) return;
    const stalled = startupStalled;
    const refreshRuntime = connection === "timed-out" || connection === "disconnected" || store.state.runtime.phase !== "ready";
    endStartupWait();
    clearFrame();
    if (stalled) {
      watchStartup();
      void store.resync();
      return;
    }
    if (refreshRuntime) { watchStartup(); void start(); }
    else render();
  }
  signal.addEventListener("abort", () => {
    clearSettingsWait(); endStartupWait(); io?.disconnect(); clearFrame(); root.remove();
  }, { once: true });
  store.subscribe(signal, render);
  return { reload, syncLayout };
}
