/* Strictly typed iframe bridge: bootCore() (inline bootstrap) & bootExt() (deferred widget/Plotly/SVG engine). */

interface LayoutMode { expanded: boolean; availableHeight: number }
interface BridgeTheme {
  dark: boolean; bg?: string; fg?: string; border?: string; muted?: string; mutedFg?: string; fontSans?: string; fontMono?: string;
}
interface BridgeHandle {
  deep(this: void, selector: string, root?: ParentNode): Element[];
  report(this: void, error: string | Error | null | undefined): void;
  layoutMode: LayoutMode;
  readonly isParked: boolean;
  post(payload: Record<string, string | number | boolean | undefined>): void;
  ready?: boolean;
  onReady?: () => void;
  onMutation?: (record: MutationRecord) => void;
  onResize?: () => void;
  onPark?: () => void;
  onResume?: (hadMutations: boolean) => void;
  onLayout?: () => void;
  onRelayout?: () => void;
}
type ParentMessage =
  | ({ type: "lh-marimo-theme" } & BridgeTheme)
  | { type: "lh-marimo-parked" | "lh-marimo-resumed" | "lh-marimo-relayout" }
  | { type: "lh-marimo-layout"; expanded?: boolean; availableHeight?: number };

interface MathJaxOptions {
  enableMenu: boolean; enableAssistiveMml: boolean; enableExplorer: boolean; enableComplexity: boolean; enableEnrichment: boolean;
  menuOptions: { settings: { renderer: string; assistiveMml: boolean; explorer: boolean; collapsible: boolean; autocollapse: boolean } };
}
interface MatchableNode {
  nodeType?: number; childElementCount?: number; textContent?: string | null; innerText?: string; href?: string;
  parentElement?: Element | null; shadowRoot?: ShadowRoot | null;
  matches?(selector: string): boolean; closest?(selector: string): Element | null;
  querySelector?(selector: string): Element | null; querySelectorAll?(selector: string): NodeListOf<Element>;
  checkVisibility?(opts?: CheckVisibilityOptions): boolean;
}

interface PlotMeta { lhAutoHeight?: boolean; lhSquare?: boolean; lhBaseHeight?: number }
interface PlotFont { size?: number }
interface PlotTitleObj { text?: string; standoff?: number; font?: PlotFont }
interface PlotAxis {
  type?: string | null; domain?: [number, number]; range?: [number, number]; title?: string | PlotTitleObj;
  side?: string; tickfont?: PlotFont; tickangle?: number; ticklabelstandoff?: number; _offset?: number; _length?: number;
}
interface PlotMargin { l?: number; r?: number; t?: number; b?: number }
interface PlotTitle { text?: string; yanchor?: string; font?: PlotFont; pad?: { t?: number } }
interface PlotLegend { orientation?: string; x?: number | null; y?: number | null }
interface PlotAnnotation { yref?: string; y?: number }
interface SceneVec { x: number; y: number; z: number }
interface SceneCamera { eye?: SceneVec }
interface SceneRatio { x?: number; y?: number; z?: number }
interface SceneSpec { dragmode?: string; camera?: SceneCamera | null; aspectmode?: string | null; aspectratio?: SceneRatio | null }
type ScenePropVal = SceneCamera | SceneRatio | string | null;
interface PlotMark { type?: string; x0?: number; x1?: number; y0?: number; y1?: number }
type PlotValue =
  | PlotAxis | SceneSpec | PlotTitle | PlotMargin | PlotLegend | PlotMeta | PlotAnnotation[]
  | PlotMark[] | PlotFont | SceneCamera | SceneRatio | string | number | boolean | null | undefined;
interface PlotLayout {
  autosize?: boolean; width?: number; height?: number; barmode?: string; dragmode?: boolean | string | undefined;
  showlegend?: boolean; font?: PlotFont; title?: PlotTitle; margin?: PlotMargin; legend?: PlotLegend; meta?: PlotMeta;
  xaxis?: PlotAxis; xaxis2?: PlotAxis; yaxis?: PlotAxis; yaxis2?: PlotAxis; annotations?: PlotAnnotation[]; uirevision?: string;
  [key: string]: PlotValue;
}
interface PlotTrace { type?: string; name?: string; scene?: string; xaxis?: string; yaxis?: string; showlegend?: boolean }
interface PlotConfig { displayModeBar?: boolean; scrollZoom?: string | boolean }
interface PlotlyNode extends Element {
  data?: PlotTrace[]; layout?: PlotLayout; _fullLayout?: PlotLayout; _fullData?: PlotTrace[];
  on?(event: string, fn: (data?: PlotLayout) => void): void; removeListener?(event: string, fn: () => void): void;
}
interface RelayoutPatch {
  autosize?: boolean; width?: number; height?: number; legend?: PlotLegend | null; annotations?: PlotAnnotation[];
  "yaxis2.side"?: string | null; "title.text"?: string; "title.pad.t"?: number; "margin.t"?: number | null;
  "margin.b"?: number; "xaxis.title.standoff"?: number; [key: string]: PlotValue;
}
interface CompactRestore { legend?: PlotLegend | null; "yaxis2.side"?: string | null }
interface PlotlyGlobal {
  react: ((node: PlotlyNode, data: PlotTrace[], layout?: PlotLayout, config?: PlotConfig) => Promise<PlotlyNode>) & { __lhWrapped?: boolean };
  relayout(node: PlotlyNode, changes: RelayoutPatch): Promise<PlotlyNode>;
  redraw?(node: PlotlyNode): Promise<PlotlyNode>;
}
interface SizePlan { width: number; height: number; squareMode?: string; fixedHeight?: boolean; flow?: boolean; rowExtra?: number }
interface PlotInfo { raw: string; managed: boolean; square: boolean; solid: boolean; base: number; title: string; ratio?: number; x?: number; y?: number }
interface ParsedNum { pre: string; plus: boolean; minus: string; dec: number; suf: string; num: number }
interface MetricTrack extends ParsedNum { cur: number; target: number; node: Text | null; dd: Element | null; rawText?: string; lastAt: number; at?: number; streaming?: boolean }
interface SvgPart {
  kind: number; index: number; attr: string; raw: string; tpl: string[]; nums: Float64Array;
  rawText: string | undefined; text: ParsedNum | null; current?: { nums: Float64Array; value: number | undefined } | null;
}
interface SvgSnap { sig: string; parts: SvgPart[]; at?: number }
interface SvgTrack {
  part: SvgPart; i: number; el: Element; attr: string; raw: string; displayed?: string;
  node: Text | null; text: ParsedNum | null; rawText: string | undefined; displayText?: string; tol: number;
}
interface ActiveSvg { tracks: Set<SvgTrack>; at: number; streaming: boolean }
interface PendingMorph { relayout?: boolean; streaming?: boolean; target?: SvgSnap; watch(): void; commit(): void }
interface ComposedState { key: string; sizes: WeakMap<Element, SizePlan | null>; rows: [Element, number][] }
interface DrawnEntry { key: string | undefined; at: number; result: Promise<PlotlyNode>; expiry?: ReturnType<typeof setTimeout> }
interface RowCol { cell: HTMLElement | null; plots: HTMLElement[] }
interface CheckableEl { checkVisibility?(opts?: CheckVisibilityOptions): boolean; getBoundingClientRect(): DOMRect }

declare global {
  interface Window {
    MathJax?: { options?: MathJaxOptions; startup?: { promise?: Promise<void> } };
    __lhB?: BridgeHandle;
    __lhWidgetCss?: string;
    Plotly?: PlotlyGlobal;
    __lhSmoothStats?: { frames: number; totalMs: number; maxMs: number; activePlots: number; liveMetrics: number };
  }
}

/* Shared lightweight predicates (tree-shaken independently into core & ext IIFEs). */
const isStr = (v: PlotValue): v is string => v !== null && v !== undefined && v.constructor === String;
const isBool = (v: string | number | boolean | null | undefined): v is boolean => v === true || v === false;
const isMatchable = (n: EventTarget): n is EventTarget & MatchableNode => "matches" in n;
const isParentMessage = (d: ParentMessage | null | undefined): d is ParentMessage =>
  Boolean(d && !Array.isArray(d) && "type" in d && isStr(d.type));
const isPlain = (v: PlotValue): v is PlotAxis & SceneSpec & PlotTitleObj & PlotLayout =>
  v !== null && v !== undefined && Object.prototype.toString.call(v) === "[object Object]";
const isEl = (n: EventTarget | Node | null | undefined): n is Element =>
  Boolean(n && (n instanceof HTMLElement || "matches" in n || ("nodeType" in n && n.nodeType === 1) || ("Element" in window && n instanceof Element)));
const isText = (n: EventTarget | Node | null | undefined): n is Text =>
  Boolean(n && (("nodeType" in n && n.nodeType === 3) || ("Text" in window && n instanceof Text)));
const isImg = (n: EventTarget | Node | null | undefined): n is HTMLImageElement =>
  Boolean(n && "HTMLImageElement" in window && n instanceof HTMLImageElement);
const isSvgEl = (n: EventTarget | Node | null | undefined): n is SVGElement =>
  Boolean(n && "SVGElement" in window && n instanceof SVGElement);
const isScriptEl = (n: EventTarget | Node | null | undefined): n is HTMLScriptElement =>
  Boolean(n && "HTMLScriptElement" in window && n instanceof HTMLScriptElement);
const isKeyEvent = (e: Event): e is KeyboardEvent => "KeyboardEvent" in window && e instanceof KeyboardEvent;
const isShadowRoot = (r: Node | undefined): r is ShadowRoot => Boolean(r && "host" in r);
const hostOf = (node: Node | null | undefined): Element | undefined => {
  const root = node?.getRootNode?.();
  return isShadowRoot(root) ? root.host : undefined;
};
const all = (root: ParentNode, sel: string): Iterable<Element> => root.querySelectorAll?.(sel) ?? [];
const one = (root: ParentNode, sel: string): Element | null => root.querySelector?.(sel) ?? null;
const rect = (el: CheckableEl) => el.getBoundingClientRect();

/* ==================== CORE INLINE BOOTSTRAP ==================== */
export function bootCore() {
  try { localStorage.removeItem("MathJax-Menu-Settings"); } catch { /* sandboxed */ }
  window.MathJax = Object.assign(window.MathJax || {}, {
    options: {
      enableMenu: false, enableAssistiveMml: false, enableExplorer: false, enableComplexity: false, enableEnrichment: false,
      menuOptions: { settings: { renderer: "SVG", assistiveMml: false, explorer: false, collapsible: false, autocollapse: false } },
    },
  });

  const html = document.documentElement;
  const params = new URLSearchParams(location.search);
  if (params.get("embed") === "true") html.classList.add("lh-embed");
  if (params.get("inline") === "1") html.classList.add("lh-inline");

  const SHADOW_CONTAINERS = "marimo-tabs, marimo-form";
  const deep = (selector: string, root: ParentNode = document): Element[] => {
    const out: Element[] = [];
    const visit = (scope: ParentNode | null | undefined) => {
      if (!scope?.querySelectorAll) return;
      for (const el of scope.querySelectorAll(selector)) out.push(el);
      for (const host of scope.querySelectorAll(SHADOW_CONTAINERS)) if (host.shadowRoot) visit(host.shadowRoot);
    };
    visit(root);
    const rootNode: MatchableNode = root;
    if (rootNode.matches?.(SHADOW_CONTAINERS) && rootNode.shadowRoot) visit(rootNode.shadowRoot);
    return out;
  };

  const layoutMode: LayoutMode = { expanded: false, availableHeight: 0 };
  const COLOR_KEYS = [["bg", "bg"], ["fg", "fg"], ["border", "border"], ["muted", "muted"], ["mutedFg", "muted-fg"]] as const;

  const applyTheme = (theme: BridgeTheme) => {
    const mode = theme.dark ? "dark" : "light";
    html.dataset.theme = mode;
    html.style.colorScheme = mode;
    for (const el of [html, document.body]) {
      if (!el) continue;
      el.classList.toggle("dark", theme.dark);
      el.classList.toggle("dark-theme", theme.dark);
    }
    if (document.body) document.body.dataset.vscodeThemeKind = `vscode-${mode}`;
    for (const [key, cssVar] of COLOR_KEYS) {
      const val = theme[key];
      if (isStr(val) && CSS.supports("color", val)) html.style.setProperty(`--lh-${cssVar}`, val);
      else html.style.removeProperty(`--lh-${cssVar}`);
    }
    for (const [cssVar, val] of [["sans", theme.fontSans], ["mono", theme.fontMono]] as const) {
      if (isStr(val) && /^[\w "'.,-]{1,512}$/.test(val) && CSS.supports("font-family", val)) html.style.setProperty(`--lh-${cssVar}`, val);
      else html.style.removeProperty(`--lh-${cssVar}`);
    }
  };

  let activeTheme: BridgeTheme = { dark: params.get("theme") === "dark" };
  applyTheme(activeTheme);

  const embedded = window !== parent;
  const referrerOrigin = document.referrer ? new URL(document.referrer).origin : "";
  const isTrustedParent = (event: MessageEvent): boolean => {
    if (!embedded || event.source !== parent) return false;
    if (referrerOrigin && referrerOrigin !== "null" && event.origin !== referrerOrigin) return false;
    return !event.origin || event.origin === "null" || /^(?:app|file):\/\//.test(event.origin) ||
      /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(event.origin);
  };

  const reportError = (reason: string | Error | null | undefined) => {
    const msg = String(reason || "").slice(-1500);
    if (embedded && msg && !/ResizeObserver loop/i.test(msg)) bridge.post({ type: "lh-marimo-error", message: msg });
  };
  addEventListener("error", e => reportError(e.message));
  addEventListener("unhandledrejection", e => reportError(e.reason));

  let parked = false, mutatedWhileParked = false;
  const bridge: BridgeHandle = window.__lhB = {
    deep, report: reportError, layoutMode,
    get isParked() { return parked; },
    post(payload) { parent.postMessage(payload, "*"); },
  };
  addEventListener("message", event => {
    if (isTrustedParent(event) && isParentMessage(event.data) && event.data.type === "lh-marimo-theme" && isBool(event.data.dark)) {
      activeTheme = event.data;
      applyTheme(activeTheme);
    }
  });

  const boot = () => {
    applyTheme(activeTheme);
    if (embedded) bridge.post({ type: "lh-marimo-ready" });
    let app = document.getElementById("App");
    const isInline = html.classList.contains("lh-inline");
    let painted = false, settled = false, disconnected = false, frameId = 0, lastSentHeight = 0;

    const BUSY_SEL = '.animate-spin, .animate-pulse, .spinner, .loading, .running-app-icon, .lucide-hourglass, [role="progressbar"], [aria-busy="true"], [data-testid*="loading"]';
    const DISCONNECT_SEL = '[data-testid="disconnected-indicator"], .disconnected-gradient, [aria-label="App disconnected"], [aria-label="Reconnect to app"]';
    const ALERT_SEL = '[role="alert"], [role="dialog"], [role="status"], .marimo-error, h1, h2';
    const WIDGETS = "marimo-plotly, marimo-vega, marimo-anywidget";

    const isVisibleMark = (el: Element) =>
      !el.closest(`style, script, ${BUSY_SEL}`) && el.getBoundingClientRect().height >= 16 &&
      el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    const isKernelMissing = (el: MatchableNode | null | undefined) =>
      Boolean(el && !el.closest?.(".marimo-cell") && /kernel not found/i.test(el.textContent ?? "") && el.checkVisibility?.());

    const checkDisconnect = (records?: MutationRecord[]) => {
      if (!embedded || disconnected) return;
      let hasIndicator = false, hasKernelErr = false;
      const scanNode = (node: MatchableNode) => {
        hasIndicator = Boolean(node.matches?.(DISCONNECT_SEL) || node.querySelector?.(DISCONNECT_SEL));
        if (!hasIndicator) hasKernelErr = isKernelMissing(node.closest?.(ALERT_SEL)) || [...(node.querySelectorAll?.(ALERT_SEL) ?? [])].some(isKernelMissing);
        return hasIndicator || hasKernelErr;
      };
      const scanMutation = (rec: MutationRecord): boolean => {
        const rawTarget: MatchableNode | null | undefined = rec.target;
        const target = rawTarget?.nodeType === 3 ? rawTarget.parentElement : rawTarget;
        if (target?.matches?.(DISCONNECT_SEL)) { hasIndicator = true; return true; }
        if (target && (isKernelMissing(target.closest?.(ALERT_SEL)) ||
            ((target.childElementCount ?? 9) < 3 && /^kernel not found[.!]?$/i.test((target.textContent ?? "").trim()) && isKernelMissing(target)))) {
          hasKernelErr = true; return true;
        }
        for (const added of rec.addedNodes) {
          const item: MatchableNode = added;
          if (item.nodeType === 1 && (scanNode(item) || ((item.childElementCount ?? 9) < 3 && (hasKernelErr = isKernelMissing(item))))) return true;
        }
        return false;
      };
      if (!records?.length) scanNode(document);
      else for (const rec of records) if (scanMutation(rec)) break;
      if (!hasIndicator && !hasKernelErr) return;
      disconnected = true;
      stopPolling();
      bridge.post({ type: "lh-marimo-disconnected", reason: hasKernelErr ? "Kernel not found" : "App disconnected" });
    };

    const hasData = (n: Node): n is Text => "data" in n;
    const hasMeaningfulText = (root: Node): boolean => {
      if (!document.createTreeWalker) return false;
      const walker = document.createTreeWalker(root, "NodeFilter" in window ? NodeFilter.SHOW_TEXT : 4);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const txt = ((hasData(node) ? node.data : node.nodeValue) ?? "").trim();
        if (txt && !/^(?:loading|running|connecting|initializing|kernel not found|app disconnected|[⌛⏳]\uFE0F?)(?:[.…]+)?$/i.test(txt) &&
            node.parentElement && isVisibleMark(node.parentElement)) return true;
      }
      return false;
    };

    const isWidgetPainted = (widget: Element): boolean => {
      const sr = widget.shadowRoot;
      if (!sr) return false;
      const sel = widget.localName === "marimo-plotly" ? ".main-svg"
        : widget.localName === "marimo-vega" ? "canvas, svg"
        : 'canvas, svg, input, button, select, [role="slider"], img, a, [tabindex]';
      for (const node of sr.querySelectorAll(sel)) if (isVisibleMark(node)) return true;
      return widget.localName === "marimo-anywidget" &&
        (hasMeaningfulText(sr) || Boolean(widget.closest?.("[data-wf-root]")?.querySelector(":scope > .wf-board > svg.wf-svg")));
    };

    let shadowObserver: MutationObserver | undefined;
    const watchPendingWidget = (widget: Element) => {
      if (widget.shadowRoot) {
        shadowObserver ??= new MutationObserver(scheduleMeasure);
        shadowObserver.observe(widget.shadowRoot, { childList: true, subtree: true, characterData: true, attributes: true });
      } else if (customElements.get(widget.localName)) appObserver.observe(widget);
      else void customElements.whenDefined(widget.localName).then(scheduleMeasure);
    };

    const scanWidgets = (roots: Iterable<ParentNode>) => {
      let pending = false, paintedAny = false;
      for (const root of roots) {
        for (const w of deep(WIDGETS, root)) {
          if (!w.checkVisibility()) continue;
          if (isWidgetPainted(w)) { paintedAny = true; continue; }
          pending = true;
          watchPendingWidget(w);
        }
      }
      return { pending, paintedAny };
    };

    const isReadyToPaint = (): boolean => {
      if (disconnected || !app || (app.getBoundingClientRect?.().height ?? 16) < 16 ||
          document.querySelector?.('.running-app-icon, [data-testid="loading-indicator"]')) return false;
      const cells = [...app.querySelectorAll('.marimo-cell, [id^="cell-"]')];
      const { pending, paintedAny } = scanWidgets(cells);
      if (pending) return false;
      if (isInline && !pollTimedOut && ([...app.querySelectorAll("img")].some(img => !img.complete && img.checkVisibility() && img.loading !== "lazy") || document.fonts?.status === "loading")) {
        return false;
      }
      if (paintedAny) return true;
      for (const cell of cells) {
        for (const el of cell.querySelectorAll("canvas, svg:not(.lucide), img, table, input, select, button")) {
          if (isVisibleMark(el) && !el.querySelector(BUSY_SEL)) return true;
        }
        if (hasMeaningfulText(cell)) return true;
      }
      return false;
    };

    let pollInterval: ReturnType<typeof setInterval> | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    let pollCutoff: ReturnType<typeof setTimeout> | undefined;
    let slowTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimedOut = false;
    const stopPolling = () => {
      clearInterval(pollInterval); clearTimeout(pollCutoff); clearTimeout(settleTimer); clearTimeout(slowTimer);
      shadowObserver?.disconnect();
    };

    const isSettledNow = (): boolean => {
      if (!app?.isConnected || !painted || disconnected || app.querySelector('.marimo-cell[aria-busy="true"]')) return false;
      if ([...document.querySelectorAll('.running-app-icon, [data-testid="loading-indicator"]')].some(el => el.checkVisibility())) return false;
      if ([...app.querySelectorAll(BUSY_SEL)].some(el => el.checkVisibility() && el.getBoundingClientRect().height > 0)) return false;
      const errCell: MatchableNode | null = app.querySelector(".marimo-cell.has-error");
      if (errCell) {
        reportError(errCell.innerText || errCell.textContent || "A notebook cell failed. Retry or review the source.");
        settled = true; stopPolling(); return false;
      }
      const { pending, paintedAny } = scanWidgets([app]);
      return !pending && (paintedAny ? (app.getBoundingClientRect?.().height ?? 16) >= 16 : isReadyToPaint());
    };

    const checkSettled = () => {
      if (settled || disconnected || !embedded || parked) return;
      if (!isSettledNow()) { clearTimeout(settleTimer); settleTimer = undefined; return; }
      settleTimer ??= setTimeout(() => {
        settleTimer = undefined;
        if (settled || disconnected || parked || !isSettledNow()) return;
        settled = true; stopPolling(); postHeight(true); bridge.post({ type: "lh-marimo-settled" });
      }, 250);
    };

    const pollTick = () => {
      if (parked || settled || disconnected) return;
      if (!painted && app) { if (frameId) cancelAnimationFrame(frameId); measure(); }
      else checkSettled();
    };
    const scheduleSlowPoll = () => {
      if (pollTimedOut && !settled && !disconnected && !parked && !painted && slowTimer === undefined) {
        slowTimer = setTimeout(() => { slowTimer = undefined; pollTick(); }, 100);
      }
    };
    if (embedded) {
      pollInterval = setInterval(pollTick, 80);
      pollCutoff = setTimeout(() => { clearInterval(pollInterval); pollTimedOut = true; scheduleSlowPoll(); }, 45_000);
    }

    const activePointers = new Set<number>();
    let scrubCooldownUntil = 0, shrinkReleaseAt = 0;
    let shrinkTimer: ReturnType<typeof setTimeout> | undefined;
    let pendingShrinkHeight: number | undefined;
    const clearShrinkHold = () => { clearTimeout(shrinkTimer); shrinkTimer = undefined; pendingShrinkHeight = undefined; };

    if (isInline) {
      const endScrub = () => { scrubCooldownUntil = performance.now() + 350; scheduleMeasure(); };
      const releaseAll = () => { if (activePointers.size) { activePointers.clear(); endScrub(); } };
      const onPointerEnd = (e: PointerEvent) => { if (activePointers.delete(e.pointerId) && !activePointers.size) endScrub(); };
      addEventListener("pointerdown", e => { activePointers.add(e.pointerId); clearShrinkHold(); }, true);
      addEventListener("pointerup", onPointerEnd, true);
      addEventListener("pointercancel", onPointerEnd, true);
      addEventListener("pointermove", e => { if (activePointers.size && e.buttons === 0) releaseAll(); }, true);
      addEventListener("blur", releaseAll);
    }

    let suppressResize = false, stablePaintHeight: number | undefined;
    const measureAppHeight = () => Math.ceil(Math.max(app!.scrollHeight, app!.getBoundingClientRect().height));

    const postHeight = (force: boolean) => {
      if (!isInline || layoutMode.expanded || suppressResize || !app) return;
      const height = measureAppHeight(), delta = height - lastSentHeight;
      if ((!painted && height < 60) || height === lastSentHeight || (!force && (delta > 0 ? delta < 2 : -delta < 8))) {
        if (height !== pendingShrinkHeight) clearShrinkHold();
        return;
      }
      if (lastSentHeight && activePointers.size) return;
      if (lastSentHeight && ((!force && height < lastSentHeight) || (scrubCooldownUntil && performance.now() < scrubCooldownUntil))) {
        const now = performance.now();
        if (height !== pendingShrinkHeight) {
          clearShrinkHold();
          pendingShrinkHeight = height;
          shrinkReleaseAt = Math.max(now + 300, scrubCooldownUntil);
        }
        if (document.querySelector?.('.running-app-icon, .marimo-cell[aria-busy="true"]')) shrinkReleaseAt = Math.max(shrinkReleaseAt, now + 300);
        if (now < shrinkReleaseAt) {
          shrinkTimer ??= setTimeout(() => { shrinkTimer = undefined; if (frameId) cancelAnimationFrame(frameId); measure(); }, shrinkReleaseAt - now);
          return;
        }
      }
      clearShrinkHold();
      lastSentHeight = height;
      bridge.post({ type: "lh-marimo-resize", height });
    };

    const measure = (force = false) => {
      frameId = 0;
      if (!app || parked) return;
      if (!painted && isReadyToPaint()) {
        if (isInline && document.fonts && !pollTimedOut) {
          const h = measureAppHeight();
          if (h !== stablePaintHeight) { stablePaintHeight = h; scheduleMeasure(); return; }
        }
        painted = true; clearTimeout(slowTimer); postHeight(true);
        bridge.post({ type: "lh-marimo-painted", height: isInline && !layoutMode.expanded ? lastSentHeight : undefined });
        if (!isInline) appObserver.disconnect();
        checkSettled();
        return;
      }
      postHeight(force);
    };

    const scheduleMeasure = () => {
      if (parked) return;
      if (painted) checkSettled(); else scheduleSlowPoll();
      if (embedded && !frameId && (!painted || isInline)) frameId = requestAnimationFrame(() => measure());
    };

    const appObserver = new ResizeObserver(scheduleMeasure);
    new MutationObserver(records => {
      for (const rec of records) {
        bridge.onMutation?.(rec);
        if (parked) {
          mutatedWhileParked = true;
          const targetNode: MatchableNode | null | undefined = rec.target;
          const errEl: MatchableNode | undefined = targetNode?.closest?.(".marimo-cell.has-error") ??
            [...rec.addedNodes].find((n: MatchableNode) => n.matches?.(".marimo-cell.has-error") || Boolean(n.querySelector?.(".marimo-cell.has-error")));
          if (errEl) reportError(errEl.innerText || errEl.textContent || "A notebook cell failed.");
        }
      }
      if (!app?.isConnected) {
        app = document.getElementById("App");
        if (app && embedded && (isInline || !painted)) appObserver.observe(app);
        scheduleMeasure();
      } else if (!painted) scheduleMeasure();
      else if (!settled) checkSettled();
      checkDisconnect(records);
    }).observe(document.body, {
      childList: true, subtree: true, characterData: true,
      attributeFilter: ["src", "aria-busy", "hidden", "class", "aria-label", "data-testid", "role"],
    });

    checkDisconnect();
    bridge.ready = true;
    bridge.onReady?.();
    if (!embedded) return;

    const POPUP_SEL = 'dialog[open], [role="dialog"], [role="listbox"], select, [aria-expanded="true"], input[list], input[aria-haspopup], [contenteditable][aria-haspopup]';
    const INTERACTIVE_SEL = 'input, textarea, select, audio, video, canvas, [contenteditable], [tabindex="0"], [role="slider"], [role="tab"], [role="radio"], [role="listbox"], [role="option"]';
    addEventListener("keydown", e => {
      if (e.key === "Escape" && (layoutMode.expanded || !e.defaultPrevented) && !e.composedPath().some(n => isMatchable(n) && Boolean(n.matches?.(POPUP_SEL)))) {
        bridge.post({ type: "lh-marimo-escape" });
      }
    }, true);
    addEventListener("keydown", e => {
      if (layoutMode.expanded && !e.defaultPrevented && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey &&
          /^Arrow(Left|Right)$/.test(e.key) && !e.composedPath().some(n => isMatchable(n) && Boolean(n.matches?.(INTERACTIVE_SEL)))) {
        bridge.post({ type: "lh-marimo-step", step: e.key === "ArrowLeft" ? -1 : 1 });
      }
    });
    addEventListener("click", e => {
      const link = e.composedPath().find((n): n is EventTarget & MatchableNode => isMatchable(n) && Boolean(n.matches?.("a[href], area[href]")));
      if (!link?.href) return;
      const url = new URL(link.href, location.href);
      if (/^https?:$/.test(url.protocol) && url.origin !== location.origin) e.preventDefault();
    }, true);

    let dispatchingResize = false, lastWidth = window.innerWidth;
    let relayoutTimers: ReturnType<typeof setTimeout>[] = [];
    const scheduleRelayoutSettle = () => {
      if (parked || dispatchingResize || (!isInline && painted)) return;
      for (const t of relayoutTimers) clearTimeout(t);
      relayoutTimers = [0, 100, 280].map(ms => setTimeout(() => { if (frameId) cancelAnimationFrame(frameId); measure(true); }, ms));
    };
    addEventListener("resize", () => {
      if (parked || lastWidth === window.innerWidth) return;
      lastWidth = window.innerWidth;
      bridge.onResize?.();
      scheduleRelayoutSettle();
    });

    addEventListener("message", event => {
      if (!isTrustedParent(event) || dispatchingResize || !isParentMessage(event.data)) return;
      const msg = event.data;
      if (msg.type === "lh-marimo-parked") {
        parked = true; bridge.onPark?.(); clearShrinkHold(); activePointers.clear();
        for (const t of relayoutTimers) clearTimeout(t);
        clearTimeout(settleTimer); clearTimeout(slowTimer); settleTimer = slowTimer = undefined;
        if (frameId) { cancelAnimationFrame(frameId); frameId = 0; }
        for (const root of [document, ...[...document.querySelectorAll("*")].flatMap(el => (el.shadowRoot ? [el.shadowRoot] : []))]) {
          for (const media of root.querySelectorAll<HTMLMediaElement>("audio, video")) media.pause();
          for (const btn of root.querySelectorAll<HTMLElement>(".play-slider-btn:has(rect)")) btn.click();
        }
        return;
      }
      if (msg.type === "lh-marimo-resumed") {
        if (!parked) return;
        parked = false;
        const needsWork = mutatedWhileParked || Math.abs(window.innerWidth - lastWidth) >= 2;
        lastWidth = window.innerWidth; checkSettled();
        if (!needsWork) { frameId = requestAnimationFrame(() => measure(true)); return; }
        bridge.onResume?.(mutatedWhileParked);
        mutatedWhileParked = false;
      } else if (msg.type !== "lh-marimo-layout" && msg.type !== "lh-marimo-relayout") {
        return;
      }
      const collapsing = msg.type === "lh-marimo-layout" && layoutMode.expanded && !msg.expanded;
      if (msg.type === "lh-marimo-layout") {
        layoutMode.expanded = Boolean(msg.expanded);
        layoutMode.availableHeight = Number(msg.availableHeight) || 0;
        if (layoutMode.expanded) clearShrinkHold();
        bridge.onLayout?.();
        if (layoutMode.expanded) html.style.setProperty("--lh-board-height", `${Math.max(320, layoutMode.availableHeight - 230)}px`);
        else html.style.removeProperty("--lh-board-height");
      }
      if (parked) return;
      bridge.onRelayout?.();
      if (document.querySelector("marimo-vega")) {
        dispatchingResize = true;
        try { window.dispatchEvent(new Event("resize")); } finally { dispatchingResize = false; }
      }
      if (msg.type === "lh-marimo-resumed") frameId = requestAnimationFrame(() => measure(true));
      else if (collapsing) {
        suppressResize = true;
        requestAnimationFrame(() => requestAnimationFrame(() => { suppressResize = false; if (frameId) cancelAnimationFrame(frameId); measure(true); }));
      } else if (msg.type === "lh-marimo-relayout") scheduleRelayoutSettle();
    });

    if (app) appObserver.observe(app);
    scheduleMeasure();
  };

  if (document.readyState === "loading") addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
}

/* ==================== DEFERRED WIDGET / PLOTLY / SVG EXTENSION ==================== */
export function bootExt() {
  const B = window.__lhB;
  if (!B) return;
  const { deep, layoutMode, report } = B;
  const { abs, round, min, max, ceil, floor } = Math;
  const MARKS_KEY = "shapes";
  const hasOffsetHeight = (el: Element): el is HTMLElement => "offsetHeight" in el && Number(el.offsetHeight) > 0;
  const hasOffsetWidth = (el: Element): el is HTMLElement => "offsetWidth" in el && Number(el.offsetWidth) > 0;
  const findPlot = (host: Element | null | undefined): PlotlyNode | null => host?.shadowRoot?.querySelector?.(".js-plotly-plot") ?? null;
  const sceneNames = (layout: PlotLayout | null | undefined) => Object.keys(layout ?? {}).filter(k => /^scene\d*$/.test(k));
  const is3dTrace = (trace: PlotTrace | null | undefined) => /3d$|^(surface|cone|streamtube|volume|isosurface)$/.test(trace?.type ?? "");
  const equalSpan = (rowW: number, gap: number, count: number) => floor((rowW - 2 - gap * (count - 1)) / count);

  /* 1. Double-buffered image swaps. */
  const rasters = new WeakMap<HTMLImageElement, { generation: number; last?: string; held?: boolean; original?: string }>();
  if ("HTMLImageElement" in window) {
    const proto = HTMLImageElement.prototype, desc = Object.getOwnPropertyDescriptor(proto, "src"), inflight = new WeakMap<HTMLImageElement, HTMLImageElement>();
    if (desc?.set) {
      const setSrc = (el: HTMLImageElement, val: string) => { desc.set?.call(el, val); };
      Object.defineProperty(proto, "src", {
        ...desc,
        set(this: HTMLImageElement, next: string) {
          inflight.delete(this);
          if (rasters.has(this) || !this.complete || !this.naturalWidth || !/^data:image\/(png|jpeg|webp)|\/virtual-file\//i.test(next) || this.src === next) {
            setSrc(this, next); return;
          }
          const loader = new Image(), prev = this.src;
          inflight.set(this, loader);
          setSrc(loader, next);
          void loader.decode().then(() => {
            if (inflight.get(this) === loader && this.src === prev) { inflight.delete(this); setSrc(this, next); }
          }, () => { if (inflight.get(this) === loader) inflight.delete(this); });
        },
      });
    }
  }
  function holdRaster(img: HTMLImageElement) {
    let state = rasters.get(img);
    if (!img.src || img.srcset || !img.decode) {
      if (state?.held) img.style.content = state.original ?? "";
      rasters.delete(img); return;
    }
    if (!state) { state = { generation: 0 }; rasters.set(img, state); }
    const gen = ++state.generation, src = img.src;
    if (state.last && state.last !== src && !state.held) {
      state.original = img.style.content; state.held = true;
      img.style.content = `url(${JSON.stringify(state.last)})`;
    }
    void img.decode().then(() => {
      if (gen !== state.generation || src !== img.src) return;
      if (state.held) { img.style.content = state.original ?? ""; state.held = false; }
      state.last = src;
    }, () => {});
  }

  /* 2. Shadow DOM stylesheet & traversal helpers. */
  const styled = new WeakSet<ShadowRoot>();
  let widgetSheet: CSSStyleSheet | undefined;
  const ensureSheet = () => {
    if (!widgetSheet) {
      widgetSheet = new CSSStyleSheet();
      widgetSheet.replaceSync(window.__lhWidgetCss || document.getElementById("lh-widget-styles")?.textContent || "");
    }
  };
  if (window.__lhWidgetCss) { ensureSheet(); document.adoptedStyleSheets.push(widgetSheet!); }

  const WIDGET_SEL =
    'marimo-anywidget, marimo-stat, marimo-callout-output, marimo-matrix, marimo-table, marimo-slider, marimo-range-slider, marimo-image-comparison, marimo-vega, marimo-plotly, marimo-tex, marimo-tabs, marimo-form, marimo-code-editor, marimo-button[data-kind*="neutral"], marimo-button:not([data-kind])';
  const ROWS_SEL = ':is([style*="flex-flow: wrap"], [style*="flex-direction: row"], [style*="flex-direction:row"]):has(> :nth-child(2))';
  const containsDeep = (ancestor: Element, node: Node | null | undefined): boolean => {
    for (let cur: Node | null | undefined = node; cur; cur = hostOf(cur)) if (ancestor.contains(cur)) return true;
    return false;
  };
  const closestDeep = (node: Element | null | undefined, sel: string): Element | null => {
    for (let cur: Element | null | undefined = node; cur; cur = hostOf(cur)) { const hit = cur.closest?.(sel); if (hit) return hit; }
    return null;
  };
  const inFlow = (el: Element) => Boolean(closestDeep(el.parentElement ?? hostOf(el), "[data-wf-root]"));
  const lensTabs = new Map<string, string>();
  const lensKey = (el: Element) => {
    const cell = closestDeep(el, ".marimo-cell");
    const tabs = [...(el.shadowRoot?.querySelectorAll('[role="tab"]') ?? [])].map(n => n.textContent?.trim() ?? "").join("|");
    return cell && tabs ? `${cell.id}|${tabs}` : null;
  };

  /* 3. Plotly responsive layout composition & header/axis fitting. */
  let plotsRO: ResizeObserver | undefined, peersRO: ResizeObserver | undefined, plotFrame = 0, rowFrame = 0;
  const compact = new WeakMap<PlotlyNode, CompactRestore>(), widths = new WeakMap<Element, number>(), heights = new WeakMap<Element, number>();
  const locking = new WeakSet<PlotlyNode>(), bound = new WeakSet<PlotlyNode>();
  const expectedByPlot = new WeakMap<PlotlyNode, { width: number; height: number }>();
  const pendingFits = new Map<HTMLElement, number>();

  const sizeChanged = (plot: PlotlyNode, t: { width: number; height: number }) =>
    plot.layout?.autosize !== false || abs((plot.layout?.height || 0) - t.height) >= 2 || abs((plot.layout?.width || 0) - t.width) >= 2 ||
    abs((plot._fullLayout?.height || 0) - t.height) >= 2 || abs((plot._fullLayout?.width || 0) - t.width) >= 2;

  const peerHeight = (el: Element, cap: number) => {
    const row = el.closest?.(ROWS_SEL);
    if (!row?.querySelectorAll) return 0;
    let best = 0;
    for (const peer of all(row, "marimo-anywidget, marimo-image-comparison")) {
      if (peer === el || peer.contains?.(el)) continue;
      const box = peer.querySelector?.(".lh-smooth-compare, .lh-cmp") || peer.shadowRoot?.querySelector?.(".lh-smooth-compare, .lh-cmp, canvas, img") || peer;
      const h = round(rect(box).height);
      if (h >= 220 && h <= cap && h > best) best = h;
    }
    return best;
  };
  const hasPeer = (el: Element) => {
    const row = el.closest?.(ROWS_SEL);
    return Boolean(row?.querySelectorAll && [...all(row, "marimo-plotly")].some(p => p !== el && Boolean(findPlot(p)?._fullLayout?.meta && !findPlot(p)?._fullLayout?.meta?.lhSquare)));
  };

  const infos = new WeakMap<Element, PlotInfo>();
  const plotInfo = (el: Element): PlotInfo => {
    const raw = el.getAttribute?.("data-figure") ?? "", cached = infos.get(el);
    if (cached?.raw === raw) return cached;
    const info: PlotInfo = { raw, managed: raw.includes('"lhAutoHeight":true'), square: raw.includes('"lhSquare":true'), solid: false, base: 360, title: "" };
    if (info.managed) {
      try {
        const parsed: { layout?: PlotLayout; data?: PlotTrace[] } = JSON.parse(raw);
        const layout = parsed.layout ?? {}, margin = layout.margin ?? {};
        info.base = Number(layout.meta?.lhBaseHeight ?? layout.height) || 360;
        info.title = isStr(layout.title?.text) ? layout.title.text : "";
        info.solid = sceneNames(layout).length > 0 || (Array.isArray(parsed.data) && parsed.data.some(is3dTrace));
        if (info.square) {
          const span = (ax: PlotAxis | undefined) => (Array.isArray(ax?.range) ? abs(ax.range[1] - ax.range[0]) : 0);
          const ratio = span(layout.xaxis) / span(layout.yaxis);
          info.ratio = ratio > 0.4 && ratio < 2.5 ? ratio : 1;
          info.base = Number(layout.meta?.lhBaseHeight ?? layout.height) || 400;
          info.x = Number(margin.l ?? 50) + Number(margin.r ?? 16);
          info.y = Number(margin.t ?? 72) + Number(margin.b ?? 46);
        }
      } catch { info.square = false; }
    }
    infos.set(el, info);
    return info;
  };

  const tabRows = new WeakMap<Element, { span: number; rest: number; height: number; rowWidth: number }>();
  const insideTabs = new WeakMap<Element, { rowWidth: number; height: number; cols: { span: number; square: boolean; title: string }[] }>();
  const composed: ComposedState = { key: "", sizes: new WeakMap(), rows: [] };
  const panePeers = new WeakMap<Element, HTMLElement>();
  const slots = new WeakMap<Element, { width: number; rail: number; expanded: boolean; hasFooter: boolean; size: SizePlan }>();
  const paneSizes = new ResizeObserver(entries => {
    if (B.isParked) return;
    for (const { target } of entries) { const host = panePeers.get(target); if (host?.isConnected) queuePlot(host, rect(host).width); }
  });
  const visiblePlot = (el: CheckableEl, w = rect(el).width) => w > 0 && el.checkVisibility?.({ visibilityProperty: true }) !== false;
  const squareSlot = (el: Element, width: number, span: number): SizePlan => {
    const size = round(min(width, span));
    return { width: round(size * min(1, plotInfo(el).ratio ?? 1)), height: size, squareMode: "center", fixedHeight: true };
  };

  const panePlotSize = (el: HTMLElement, layout: PlotLayout, width: number, base: number, budget: number): SizePlan | undefined => {
    if (window.innerWidth <= 780) return undefined;
    const rightPane = closestDeep(el, '[data-lh-pane="right"]');
    if (!rightPane || closestDeep(el, ROWS_SEL)) return undefined;
    const peers = deep("marimo-plotly", rightPane);
    if (peers.some(p => p !== el && visiblePlot(p))) return undefined;
    let prev = rightPane.closest(".marimo-cell")?.previousElementSibling;
    while (prev && !hasOffsetHeight(prev)) prev = prev.previousElementSibling;
    const leftPane = prev?.querySelector('[data-lh-pane="left"]');
    if (!(leftPane instanceof HTMLElement) || !(rightPane instanceof HTMLElement)) return undefined;
    for (const pane of [leftPane, rightPane]) if (panePeers.get(pane) !== el) { panePeers.set(pane, el); paneSizes.observe(pane); }
    const railH = leftPane.offsetHeight, w = round(width), span = max(base, railH);
    if (layout.meta?.lhSquare) return squareSlot(el, w, span);
    const tabs = closestDeep(el, "marimo-tabs");
    if (tabs && peers.some(p => plotInfo(p).square && containsDeep(tabs, p))) return { width: w, height: min(w, span), fixedHeight: true };
    const footerH = max(0, rightPane.offsetHeight - el.offsetHeight), hasFooter = footerH > 0, cached = slots.get(leftPane);
    if (cached && abs(cached.width - w) < 2 && abs(cached.rail - railH) < 8 && cached.expanded === layoutMode.expanded && (cached.hasFooter || !hasFooter)) return cached.size;
    const floorH = !one(rightPane, "dl, marimo-stat") && footerH < 80 ? max(420, base) : 240;
    const size: SizePlan = { width: w, height: max(floorH, (railH >= 420 ? railH : budget || max(railH, base + footerH)) - footerH), fixedHeight: true };
    if (railH > 0 && w > 0) slots.set(leftPane, { width: w, rail: railH, expanded: layoutMode.expanded, hasFooter, size });
    return size;
  };

  let fitted = { key: "", height: 0 };
  const heightBudget = (rows?: Element[]) => {
    const { expanded, availableHeight } = layoutMode;
    if (!expanded || availableHeight <= 450) return 0;
    const key = `${availableHeight}|${window.innerWidth}`;
    if (fitted.key === key) return fitted.height;
    const appH = document.getElementById("App")?.getBoundingClientRect?.().height;
    if (!appH || !rows?.length) return round(max(420, min(680, availableHeight * 0.64)));
    const bands: { top: number; bottom: number }[] = [];
    for (const { top, bottom } of [...rows, ...all(document, '[data-lh-pane="left"]')].map(rect).sort((a, b) => a.top - b.top)) {
      const prev = bands.at(-1);
      if (prev && top < prev.bottom - 8) prev.bottom = max(prev.bottom, bottom);
      else bands.push({ top, bottom });
    }
    const chrome = appH - bands.reduce((sum, b) => sum + b.bottom - b.top, 0);
    fitted = { key, height: round(max(380, min(900, (availableHeight - chrome - 16) / bands.length))) };
    return fitted.height;
  };

  const rowSizes = new ResizeObserver(() => {
    if (!B.isParked && composed.rows.some(([el, w]) => !el.isConnected || (el.clientWidth && el.clientWidth !== w))) compose();
  });

  const NO_DEFAULT_LEGEND = /^(contour|heatmap|surface|mesh3d|volume|isosurface|choropleth|density|histogram2d|parcoords|sankey|treemap|sunburst|icicle|table|indicator)/;
  const fitHeader = (traces: PlotTrace[] | undefined, layout: PlotLayout | undefined, width: number, flow?: boolean) => {
    const text = layout?.title?.text ?? "", fontSize = Number(layout?.font?.size) || 12;
    const titleSize = Number(layout?.title?.font?.size) || fontSize * 1.4;
    const inset = flow && text && layout?.title?.yanchor === "top" ? max(ceil(titleSize * 0.65), Number(layout.title.pad?.t) || 0) : 0;
    if (!isStr(text) || width >= 560 || /[$]|<[/a-z]/i.test(text)) return inset ? { text, top: layout?.margin?.t, extra: 0, pad: inset } : null;
    const maxChars = max(12, floor((width - (sceneNames(layout).length ? 108 : 12)) / (titleSize * 0.49)));
    const lines = [""];
    for (const word of text.split(/\s+/)) {
      const last = lines.at(-1)!;
      if (last && last.length + word.length + 1 > maxChars) lines.push(word);
      else lines[lines.length - 1] = last ? `${last} ${word}` : word;
    }
    const legendTraces = (traces ?? []).filter(t => t.showlegend === true || (t.showlegend !== false && !NO_DEFAULT_LEGEND.test(t.type ?? "")));
    const legend = layout?.legend ?? {};
    let legendRows = 0;
    if (layout?.showlegend !== false && (legendTraces.length > 1 || legendTraces.some(t => t.showlegend)) && legend.orientation === "h" && (legend.y ?? 0) >= 1) {
      const maxEst = max(...legendTraces.map(t => String(t.name ?? "trace 0").length * fontSize * 0.56 + 46));
      const avail = max(120, width - Number(layout?.margin?.l ?? 56) - Number(layout?.margin?.r ?? 18));
      legendRows = ceil(legendTraces.length / max(1, floor(avail / maxEst)));
    }
    const topMargin = Number(layout?.margin?.t ?? 72);
    if (!text) {
      const noteSpace = (layout?.annotations ?? []).some(a => a.yref === "paper" && (a.y ?? 0) >= 1) ? 24 : 0;
      const extra = legendRows ? max(0, ceil(14 + legendRows * fontSize * 1.55 + noteSpace - topMargin)) : 0;
      return extra ? { text: "", top: topMargin + extra, extra, pad: 0 } : null;
    }
    const pad = max(inset, lines.length > 1 ? round(titleSize * 0.7) : 0);
    const extra = max(0, ceil(14 + pad + lines.length * titleSize * 1.3 + (legendRows ? legendRows * fontSize * 1.55 + 8 : 0) - topMargin));
    return !pad && !extra ? null : { text: lines.join("<br>"), top: topMargin + extra, extra, pad };
  };

  const alignRowHeaders = (rowPlots: HTMLElement[], fixed: boolean) => {
    let rowExtra = 0;
    if (!fixed) {
      for (const p of rowPlots) {
        const plan = composed.sizes.get(p);
        if (!plan || plotInfo(p).solid) continue;
        try { const parsed: { data?: PlotTrace[]; layout?: PlotLayout } = JSON.parse(plotInfo(p).raw); rowExtra = max(rowExtra, fitHeader(parsed.data, parsed.layout, plan.width)?.extra ?? 0); }
        catch { /* ignore */ }
      }
    }
    for (const p of rowPlots) {
      const plan = composed.sizes.get(p);
      if (!plan) continue;
      const next: SizePlan = { ...plan };
      if (fixed) next.fixedHeight = true;
      if (rowExtra > 0 && !plotInfo(p).solid) next.rowExtra = rowExtra;
      composed.sizes.set(p, next);
    }
  };

  const lockCellFlex = (cell: HTMLElement | null, flex: string) => {
    if (!cell) return;
    cell.style.setProperty("flex", flex, "important");
    cell.style.setProperty("min-width", "0", "important");
  };

  const composeNonSquareRow = (
    owner: Element, rowPlots: HTMLElement[], cols: RowCol[], rowW: number, colGap: number, budget: number,
    hostTab: Element | null, tabCol: RowCol | undefined, childTab: Element | null,
  ) => {
    if (rowW < 660 || rowPlots.length < 2 || cols.some(c => c.plots.length > 1)) return;
    const inTabs = Boolean(hostTab || childTab);
    const maxBase = max(...rowPlots.map(p => plotInfo(p).base || 380));
    let targetH = inTabs ? budget || max(460, min(480, maxBase)) : budget || max(maxBase, min(440, round(maxBase * 1.12)));
    const eq = equalSpan(rowW, colGap, cols.length);
    let colSpans: number[] | null = eq >= 280 ? cols.map(() => eq) : null;
    if (childTab && tabCol) {
      const saved = tabRows.get(childTab), keepSaved = Boolean(saved && abs(saved.rowWidth - rowW) < 4);
      const isSolid = Boolean(tabCol.plots[0] && plotInfo(tabCol.plots[0]).solid);
      const tabSpan = keepSaved ? saved!.span : isSolid && cols.length === 2 ? min(eq, max(380, round(targetH * 0.9))) : eq;
      if (keepSaved) targetH = saved!.height;
      const availRest = (rowW - 2 - colGap * (cols.length - 1) - tabSpan) / max(1, cols.length - 1);
      const restSpan = keepSaved && saved!.rest ? saved!.rest : floor(min(availRest, targetH * 2.3));
      colSpans = tabSpan >= 280 && restSpan >= 300 ? cols.map(c => (c === tabCol ? tabSpan : restSpan)) : null;
    } else if (hostTab) {
      const saved = insideTabs.get(hostTab);
      const matchesSaved = Boolean(saved && abs(saved.rowWidth - rowW) < 4 && saved.cols.length === cols.length &&
        saved.cols.every((s, idx) => !s.square || Boolean(cols[idx]?.plots[0] && plotInfo(cols[idx].plots[0]).solid)) &&
        saved.cols.some((s, idx) => !s.square && s.title && cols[idx]?.plots[0] && plotInfo(cols[idx].plots[0]).title === s.title));
      if (matchesSaved) { targetH = saved!.height; colSpans = saved!.cols.map(c => c.span); }
      else if (cols.length === 2 && rowPlots.filter(p => plotInfo(p).solid).length === 1) {
        const solidW = min(eq, max(380, round(targetH * 0.9))), otherW = floor(min(rowW - 2 - colGap - solidW, targetH * 2.3));
        colSpans = solidW >= 280 && otherW >= 300 ? cols.map(c => (c.plots[0] && plotInfo(c.plots[0]).solid ? solidW : otherW)) : null;
      }
    }
    if (!colSpans) return;
    cols.forEach(({ cell, plots: [plot] }, idx) => {
      const span = colSpans[idx]!;
      if (plot) {
        plot.style.removeProperty("max-width"); plot.style.removeProperty("margin-inline");
        composed.sizes.set(plot, inTabs ? { width: span, height: targetH, squareMode: "", fixedHeight: true } : { width: span, height: targetH, squareMode: "" });
      }
      if (inTabs) lockCellFlex(cell, `0 0 ${span}px`);
    });
    alignRowHeaders(rowPlots, inTabs);
    if (inTabs && owner instanceof HTMLElement) owner.style.justifyContent = "center";
  };

  const compose = () => {
    if (rowFrame || B.isParked) return;
    rowFrame = requestAnimationFrame(() => { rowFrame = 0; });
    const managed = deep("marimo-plotly").filter((el): el is HTMLElement => el instanceof HTMLElement && !inFlow(el) && plotInfo(el).managed && visiblePlot(el));
    if (!managed.length) {
      if (composed.rows.length) {
        rowSizes.disconnect(); composed.rows = []; composed.key = ""; composed.sizes = new WeakMap();
        document.documentElement.style.removeProperty("--lh-stage");
      }
      return;
    }
    const leftWidths = [...all(document, '[data-lh-pane="left"]')].map(el => (el instanceof HTMLElement ? el.offsetWidth : 0));
    const sig = JSON.stringify([window.innerWidth, layoutMode, leftWidths, managed.map(el => { const { square, ratio, base, x, y } = plotInfo(el); return [square, ratio, base, x, y]; })]);
    if (sig === composed.key && managed.every(el => composed.sizes.has(el)) && composed.rows.every(([el, w]) => el.clientWidth === w)) return;
    const hadKey = Boolean(composed.key);
    composed.key = sig;
    const rootStyle = document.documentElement.style;
    rootStyle.removeProperty("--lh-stage");
    const stageWrap = one(document, "#App > div");
    const groups = new Map<Element, HTMLElement[]>();
    for (const el of managed) {
      const owner = closestDeep(el, ROWS_SEL) ?? closestDeep(el, "[data-lh-pane]") ?? el.parentElement;
      if (!owner) continue;
      groups.set(owner, [...(groups.get(owner) ?? []), el]);
      composed.sizes.set(el, null);
    }
    const budget = heightBudget([...groups.keys()]);
    let minSpare = Infinity;

    for (const [owner, rowPlots] of groups) {
      const isRow = owner.matches(ROWS_SEL);
      const cols: RowCol[] = isRow ? [...owner.children].map(cell => ({ cell: cell instanceof HTMLElement ? cell : null, plots: rowPlots.filter(p => containsDeep(cell, p)) })) : [{ cell: null, plots: rowPlots }];
      const squares = rowPlots.filter(p => plotInfo(p).square), rowW = floor(owner.clientWidth);
      const colGap = (isRow && parseFloat(getComputedStyle(owner).columnGap)) || 0;
      const hostTab = hostOf(owner)?.localName === "marimo-tabs" ? hostOf(owner)! : null;
      const tabCol = isRow ? cols.find(c => c.cell?.querySelector?.("marimo-tabs")) : undefined;
      const childTab = tabCol?.cell?.querySelector?.("marimo-tabs") ?? null;
      const inTabs = Boolean(hostTab || childTab);

      if (rowPlots.length === 1 && (owner.matches('[data-lh-pane="right"]') || (hostTab && !isRow && squares.length))) { minSpare = 0; continue; }
      if (!squares.length || !rowW || cols.some(c => c.plots.length > 1) || squares.some(p => peerHeight(p, 580) >= 220)) {
        if (isRow) composeNonSquareRow(owner, rowPlots, cols, rowW, colGap, budget, hostTab, tabCol, childTab);
        minSpare = 0; continue;
      }

      const nonSquares = cols.filter(c => !squares.includes(c.plots[0]!));
      const maxH = budget || max(inTabs ? 460 : 440, min(480, max(...rowPlots.map(p => plotInfo(p).base || 400))));
      const fitSquare = (el: HTMLElement, maxW: number): SizePlan => {
        const { ratio = 1, x = 66, y = 118 } = plotInfo(el);
        const side = max(150, min(maxH - y, (maxW - x) / ratio));
        return { width: floor(side * ratio + x), height: round(side + y), squareMode: "center" };
      };
      let colsPerRow = cols.length, colCap = rowW, sqPlans: SizePlan[] = [], peerW = 0;
      for (; colsPerRow > 1; colsPerRow--) {
        colCap = equalSpan(rowW, colGap, colsPerRow);
        if (nonSquares.length) {
          if (colsPerRow < cols.length) continue;
          const isMatrix = nonSquares.length === 1 && Boolean(nonSquares[0]?.cell && one(nonSquares[0].cell, "marimo-matrix"));
          const minPeer = isMatrix ? min(300, rowW * 0.26) : 300;
          const sqBudget = isMatrix ? rowW - 2 - colGap * (colsPerRow - 1) - minPeer : min(rowW * 0.6, rowW - (colGap + minPeer) * nonSquares.length);
          sqPlans = squares.map(el => fitSquare(el, sqBudget / squares.length));
          peerW = (rowW - 2 - colGap * (colsPerRow - 1) - sqPlans.reduce((sum, s) => sum + s.width, 0)) / nonSquares.length;
          if (peerW >= minPeer && sqPlans.every(s => s.width >= (isMatrix ? 230 : 280))) break;
        } else if (colCap >= 280) break;
      }
      if (colsPerRow === 1 || !nonSquares.length) sqPlans = squares.map(el => fitSquare(el, colsPerRow === 1 ? rowW : colCap));
      const rowH = max(...sqPlans.map(s => s.height));
      if (colsPerRow > 1 && nonSquares.length) peerW = floor(min(peerW, rowH * 2.3));
      squares.forEach((el, idx) => {
        const plan: SizePlan = inTabs ? { ...sqPlans[idx]!, fixedHeight: true } : { ...sqPlans[idx]! };
        composed.sizes.set(el, plan);
        el.style.maxWidth = `${plan.width}px`; el.style.marginInline = "auto";
      });
      let usedW = 0;
      for (const { cell, plots: [plot] } of cols) {
        const existing = plot ? composed.sizes.get(plot) : null;
        const w = existing?.width ?? (colsPerRow > 1 ? peerW : rowW);
        if (!existing && plot && colsPerRow > 1) {
          composed.sizes.set(plot, inTabs ? { width: peerW, height: rowH, squareMode: "", fixedHeight: true } : { width: peerW, height: rowH, squareMode: "" });
        }
        usedW = colsPerRow > 1 ? usedW + w : max(usedW, w);
        lockCellFlex(cell, colsPerRow > 1 || !nonSquares.length ? `0 0 ${w}px` : "1 1 100%");
      }
      if (colsPerRow > 1 && childTab && tabCol?.plots[0]) {
        const firstPlan = composed.sizes.get(tabCol.plots[0]);
        if (firstPlan) tabRows.set(childTab, { span: firstPlan.width, rest: peerW, height: rowH, rowWidth: rowW });
      }
      if (colsPerRow > 1 && hostTab) {
        insideTabs.set(hostTab, {
          rowWidth: rowW, height: rowH,
          cols: cols.map(({ plots: [p] }) => ({ span: (p ? composed.sizes.get(p)?.width : undefined) ?? peerW, square: Boolean(p && plotInfo(p).square), title: p ? plotInfo(p).title : "" })),
        });
      }
      if (colsPerRow > 1) { alignRowHeaders(rowPlots, inTabs); usedW = min(rowW, (usedW / cols.length) * colsPerRow + colGap * (colsPerRow - 1) + 2); }
      if (isRow && owner instanceof HTMLElement) owner.style.justifyContent = "center";
      minSpare = min(minSpare, rowW - usedW);
    }

    const stageW = stageWrap?.clientWidth ?? 0, targetStage = max(640, stageW - floor(minSpare));
    if (!leftWidths.length && !one(document, "marimo-tabs,[data-wf-root]") && Number.isFinite(minSpare) && targetStage < stageW - 8) {
      rootStyle.setProperty("--lh-stage", `${targetStage}px`);
    }
    composed.rows = [...groups.keys()].map(el => [el, el.clientWidth]);
    rowSizes.disconnect();
    for (const [el] of composed.rows) rowSizes.observe(el);
    if (hadKey) for (const el of managed) if (findPlot(el)?._fullLayout) queuePlot(el, rect(el).width);
  };

  const managedSize = (el: HTMLElement, layout: PlotLayout, width: number): SizePlan => {
    const base = Number(layout?.meta?.lhBaseHeight) || Number(layout?.height) || 360;
    if (inFlow(el)) return { width: round(width), height: base, fixedHeight: true, flow: true };
    compose();
    const planned = composed.sizes.get(el);
    if (planned) return planned;
    const budget = heightBudget(), pane = panePlotSize(el, layout, width, base, budget);
    if (pane) return pane;
    const peerH = peerHeight(el, budget ? max(budget, 580) : 480);
    if (layout?.meta?.lhSquare && !closestDeep(el, ROWS_SEL) && closestDeep(el, 'marimo-tabs,[data-lh-pane="right"]')) return squareSlot(el, width, base);
    if (peerH >= 220) return { width: round(layout?.meta?.lhSquare ? min(width, peerH + 76) : width), height: peerH, squareMode: layout?.meta?.lhSquare ? "center" : "" };
    if (layout?.meta?.lhSquare) {
      const peer = hasPeer(el), m = layout?.margin ?? {};
      const cap = budget ? min(budget, 640) : peer ? min(440, round(base * 1.18)) : min(460, max(base, 440));
      const h = width < 400 ? max(240, min(base, round(width * 0.92))) : peer ? min(cap, base) : max(base, min(cap, round(width * 0.86)));
      const inner = max(160, h - Number(m.t ?? 72) - Number(m.b ?? 46));
      return { width: round(min(width, max(round(inner + Number(m.l ?? 50) + Number(m.r ?? 16) + 24), min(width, 410)))), height: h, squareMode: "center" };
    }
    const maxH = min(440, round(base * 1.18));
    const h = width < 440 ? max(240, min(base, round(width * 0.85))) : max(base, min(maxH, round(width * (width < 760 ? 0.52 : 0.42))));
    return { width: round(width), height: budget ? max(h, min(budget, round(max(400, width * 0.65)))) : h, squareMode: "" };
  };

  const setSquare = (el: HTMLElement, plan: { squareMode?: string; width?: number }) => {
    el.classList.toggle("lh-square", Boolean(plan.squareMode));
    el.classList.toggle("lh-square-center", plan.squareMode === "center");
    if (plan.squareMode === "center" && plan.width !== undefined) el.style.setProperty("--lh-plot-width", `${plan.width}px`);
    else el.style.removeProperty("--lh-plot-width");
  };
  const isSinglePlot = (el: Element) => !layoutMode.expanded && !closestDeep(el, ROWS_SEL);

  /* 4. Smooth SVG morphing & metric interpolation. */
  const authored = new WeakMap<PlotlyNode, { data: PlotTrace[]; layout: PlotLayout }>();
  const drawn = new WeakMap<PlotlyNode, DrawnEntry>(), retried = new WeakSet<PlotlyNode>(), marks = new WeakMap<PlotlyNode, string>();

  const figureKey = (plot: PlotlyNode, data: PlotTrace[], layout?: PlotLayout) => {
    const axes = Object.fromEntries(
      Object.entries(layout ?? {}).filter(([k]) => /^[xy]axis\d*$/.test(k)).map(([k, v]) => {
        const ax = isPlain(v) ? v : undefined, fullAx = plot?._fullLayout?.[k];
        return [k, { ...ax, type: ax?.type ?? (isPlain(fullAx) ? fullAx.type : null) ?? null }];
      }),
    );
    return JSON.stringify([data, { ...layout, ...axes }], (k, v: PlotValue) => {
      if (k[0] === "_") return undefined;
      return isPlain(v) && !Array.isArray(v) && !ArrayBuffer.isView(v)
        ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : v;
    });
  };

  const moveMarks = (plot: PlotlyNode, layout: PlotLayout | undefined, promise: Promise<PlotlyNode>, morphHandle: PendingMorph) => {
    if (!plot || !layout) return promise;
    const key = JSON.stringify([layout[MARKS_KEY], layout.annotations], (k, v: PlotValue) => (k[0] === "_" ? undefined : v));
    const prev = marks.get(plot);
    marks.set(plot, key);
    if (prev === undefined || prev === key) return promise;
    const update: RelayoutPatch = { [MARKS_KEY]: plot.layout?.[MARKS_KEY] ?? layout[MARKS_KEY] ?? [] };
    if (layout.annotations?.length) update.annotations = plot.layout?.annotations ?? layout.annotations;
    return Promise.resolve(promise).then(async out => {
      if (marks.get(plot) !== key || !plot.isConnected) return out;
      const alreadyLocked = locking.has(plot);
      locking.add(plot); morphHandle.relayout = true; morphHandle.watch();
      try { await window.Plotly!.relayout(plot, update); } finally { if (!alreadyLocked) locking.delete(plot); }
      return out;
    });
  };

  const keepNotesInside = (plot: PlotlyNode) => {
    const bounds = plot?.querySelector?.(".main-svg")?.getBoundingClientRect();
    if (!bounds?.width) return;
    for (const note of all(plot, ".annotation")) {
      if (one(note, ".annotation-arrow-g") || !(isSvgEl(note) || note instanceof HTMLElement)) continue;
      note.style.transform = "";
      const box = rect(note);
      const shift = box.width >= bounds.width ? 0 : max(0, bounds.left + 2 - box.left) - max(0, box.right - bounds.right + 2);
      if (shift) note.style.transform = `translateX(${shift}px)`;
    }
  };

  const motion = "matchMedia" in globalThis ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  const reduced = () => Boolean(motion?.matches);
  const parseNum = (text: string | null | undefined): ParsedNum | null => {
    if (!isStr(text) || text.length > 48) return null;
    const m = /^([^0-9+\-\u2212]*)([+\-\u2212]?)(\d+(?:\.\d+)?)([^0-9]*)$/.exec(text);
    if (!m) return null;
    const sign = m[2]!, digits = m[3]!, num = (sign === "-" || sign === "−" ? -1 : 1) * Number(digits);
    return Number.isFinite(num) ? { pre: m[1]!, plus: sign === "+", minus: sign === "−" ? "−" : "-", dec: digits.includes(".") ? digits.split(".")[1]!.length : 0, suf: m[4]!, num } : null;
  };
  const formatNum = (val: number, s: ParsedNum) => {
    const n = abs(val) < 0.5 * Math.pow(10, -s.dec) ? 0 : val;
    return `${s.pre}${n < 0 ? s.minus : s.plus && n > 0 ? "+" : ""}${abs(n).toFixed(s.dec)}${s.suf}`;
  };

  const METRICS_SEL = 'dl[data-lh-metrics], dl[style*="auto-fit"], [data-lh-metric]';
  const metricState = new Map<string, MetricTrack>(), liveMetrics = new Set<MetricTrack>(), written = new WeakMap<Text, string>();
  const writeMetric = (node: Text, value: string) => { written.set(node, value); if (node.data !== value) node.data = value; };
  const endMetric = (track: MetricTrack) => { liveMetrics.delete(track); track.dd?.classList?.remove("lh-metric-live"); };
  const pruneMetrics = () => {
    for (const [k, track] of metricState) if (!track.node?.isConnected) { endMetric(track); metricState.delete(k); track.node = track.dd = null; }
  };

  const syncMetrics = (root: Node | null | undefined) => {
    if (B.isParked || reduced() || !root) return;
    const parentRoot: ParentNode | null = isEl(root) ? root : root === document ? document : null;
    if (!parentRoot) return;
    const lists = isEl(root) && root.matches?.(METRICS_SEL) ? [root] : [...all(parentRoot, METRICS_SEL)];
    if (!lists.length) return;
    pruneMetrics();
    const now = performance.now();
    for (const list of lists) {
      const cell = list.closest?.(".marimo-cell");
      const prefix = `${cell?.id ?? ""}|${Array.prototype.indexOf.call((cell || document).querySelectorAll(METRICS_SEL), list)}|`;
      for (const [idx, dd] of [...all(list, "dd")].entries()) {
        const first = dd.firstChild;
        if (!isText(first) || !first.isConnected || written.get(first) === first.data) continue;
        const parsed = parseNum(first.data), key = `${prefix}${idx}|${dd.previousElementSibling?.textContent?.trim() ?? ""}`, prev = metricState.get(key);
        if (!parsed || !prev || prev.pre !== parsed.pre || prev.suf !== parsed.suf) {
          if (prev) endMetric(prev);
          if (parsed) metricState.set(key, { ...parsed, cur: parsed.num, target: parsed.num, node: first, dd, lastAt: 0 });
          else metricState.delete(key);
          continue;
        }
        const changed = parsed.num !== prev.target;
        Object.assign(prev, { node: first, dd, rawText: first.data, dec: parsed.dec, plus: parsed.plus, minus: parsed.minus });
        if (changed) {
          prev.streaming = prev.lastAt > 0 && now - prev.lastAt < 180; prev.lastAt = prev.at = now; prev.target = parsed.num;
          prev.cur += (parsed.num - prev.cur) * (prev.streaming ? 0.82 : 0.35);
          writeMetric(first, formatNum(prev.cur, prev)); dd.classList?.add("lh-metric-live"); liveMetrics.add(prev);
        } else if (liveMetrics.has(prev)) writeMetric(first, formatNum(prev.cur, prev));
      }
    }
    kickAnim();
  };

  const activeSvg = new Map<PlotlyNode, ActiveSvg>(), svgByKey = new Map<string, SvgSnap>();
  const svgGen = new WeakMap<PlotlyNode, number>(), svgAt = new WeakMap<PlotlyNode, number>();
  const svgSlow = new WeakSet<PlotlyNode>(), strikes = new WeakSet<PlotlyNode>(), guarded = new WeakSet<PlotlyNode>();
  const SVG_SELS = [".barlayer .trace .point path", ".barlayer .trace text.bartext", ".scatterlayer .trace .lines path.js-line", ".scatterlayer .trace .points path.point", ".shapelayer path", ".scatterlayer .trace path.js-fill"];
  const COORD_RE = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

  const svgSnap = (plot: PlotlyNode, els?: Element[]): SvgSnap | null => {
    const fl = plot._fullLayout;
    if (!fl) return null;
    const parts: SvgPart[] = [];
    const sig = JSON.stringify([
      fl.barmode, round(fl.width || 0), round(fl.height || 0),
      ...(plot._fullData || []).map(d => [d.type, d.xaxis || "x", d.yaxis || "y"]),
      ...Object.keys(fl).filter(k => /^[xy]axis\d*$/.test(k)).sort().map(k => {
        const ax = isPlain(fl[k]) ? fl[k] : undefined;
        return [k, ax?.type, ax?.domain, ax?.range, ax?._offset, ax?._length];
      }),
    ]);
    let totalNums = 0;
    for (let kind = 0; kind < SVG_SELS.length; kind++) {
      const matches = [...all(plot, SVG_SELS[kind]!)];
      if (kind === 3 && matches.length > 300) continue;
      const attr = kind === 1 || kind === 3 ? "transform" : "d";
      for (const [idx, el] of matches.entries()) {
        const raw = el.getAttribute(attr);
        if (!raw || raw.length > 24_000 || (attr === "d" && /[Aa]/.test(raw))) continue;
        const found = raw.match(COORD_RE);
        if (!found || found.length > 800) continue;
        if ((totalNums += found.length) > 2400) return null;
        const nums = Float64Array.from(found, Number);
        if (!nums.every(Number.isFinite)) continue;
        const rawText = kind === 1 && isText(el.firstChild) ? el.firstChild.data : undefined;
        parts.push({ kind, index: idx, attr, raw, tpl: raw.split(COORD_RE), nums, rawText, text: parseNum(rawText) });
        els?.push(el);
      }
    }
    return { sig, parts };
  };

  const restoreTrack = (t: SvgTrack) => { t.el.setAttribute(t.attr, t.raw); t.part.current = null; if (t.node && t.rawText !== undefined) t.node.data = t.rawText; };
  const finishSvg = (plot: PlotlyNode) => { const a = activeSvg.get(plot); if (!a) return; for (const t of a.tracks) restoreTrack(t); activeSvg.delete(plot); };

  const paintSvg = (active: ActiveSvg, alpha: number) => {
    for (const t of active.tracks) {
      const { nums, tpl, current } = t.part, cur = current!.nums;
      let built = tpl[0]!, maxDiff = 0;
      for (let i = 0; i < nums.length; i++) {
        cur[i]! += (nums[i]! - cur[i]!) * alpha;
        maxDiff = max(maxDiff, abs(nums[i]! - cur[i]!));
        built += cur[i]! + tpl[i + 1]!;
      }
      if (t.node && t.text && current!.value !== undefined) current!.value += (t.text.num - current!.value) * alpha;
      const textDone = !t.node || !t.text || current!.value === undefined || abs(t.text.num - current!.value) < t.tol;
      if (maxDiff < (active.streaming ? 0.75 : 0.25) && textDone) { restoreTrack(t); active.tracks.delete(t); }
      else {
        t.displayed = built; t.el.setAttribute(t.attr, built);
        if (t.node && t.text && current!.value !== undefined) { t.displayText = formatNum(current!.value, t.text); t.node.data = t.displayText; }
      }
    }
  };

  const stats = { frames: 0, totalMs: 0, maxMs: 0 };
  Object.defineProperty(window, "__lhSmoothStats", { get: () => ({ ...stats, activePlots: activeSvg.size, liveMetrics: liveMetrics.size }) });
  let animFrame = 0, epoch = 0;
  const kickAnim = () => { if (!animFrame && (activeSvg.size || liveMetrics.size)) animFrame = requestAnimationFrame(stepAnim); };
  const stepAnim = (ts: number) => {
    const start = performance.now(); animFrame = 0;
    for (const [plot, active] of activeSvg) {
      const t0 = performance.now(), dt = max(1, ts - active.at); active.at = ts;
      paintSvg(active, 1 - Math.exp(-dt / (active.streaming ? 6.5 : 18)));
      if (!active.tracks.size) activeSvg.delete(plot);
      else if (performance.now() - t0 > 4) { if (strikes.has(plot)) { svgSlow.add(plot); finishSvg(plot); } else strikes.add(plot); }
    }
    for (const m of liveMetrics) {
      const dt = max(1, ts - (m.at ?? ts)); m.at = ts; const before = m.cur;
      m.cur += (m.target - m.cur) * (1 - Math.exp(-dt / (m.streaming ? 6.5 : 20)));
      if (abs(m.target - m.cur) < 0.45 * Math.pow(10, -m.dec) || m.cur === before) {
        m.cur = m.target; if (m.node && m.rawText !== undefined) writeMetric(m.node, m.rawText); endMetric(m);
      } else if (m.node) writeMetric(m.node, formatNum(m.cur, m));
    }
    kickAnim();
    const elapsed = performance.now() - start;
    stats.frames++; stats.totalMs += elapsed; stats.maxMs = max(stats.maxMs, elapsed);
  };
  const stopSmooth = () => {
    pruneMetrics(); epoch++;
    if (animFrame) cancelAnimationFrame(animFrame);
    animFrame = 0;
    for (const plot of activeSvg.keys()) finishSvg(plot);
    for (const m of liveMetrics) { m.cur = m.target; if (m.node && m.rawText !== undefined) writeMetric(m.node, m.rawText); endMetric(m); }
  };
  motion?.addEventListener?.("change", stopSmooth);

  const morph = (plot: PlotlyNode, prev: SvgSnap | null | undefined, next: SvgSnap, els: Element[], streaming: boolean, at: number) => {
    if (!prev || prev.sig !== next.sig || prev.parts.length !== next.parts.length) return;
    const tracks = new Set<SvgTrack>();
    next.parts.forEach((part, idx) => {
      const old = prev.parts[idx]!;
      if (old === part || old.kind !== part.kind || old.index !== part.index || old.tpl.length !== part.tpl.length || !old.tpl.every((seg, i) => seg === part.tpl[i])) return;
      const oldNums = old.current?.nums ?? old.nums, oldVal = old.current?.value ?? old.text?.num;
      const hasText = Boolean(old.text && part.text && old.text.pre === part.text.pre && old.text.suf === part.text.suf && oldVal !== part.text.num);
      if (!hasText && !oldNums.some((v, i) => abs(v - part.nums[i]!) > 0.25)) return;
      part.current = { nums: old.current ? oldNums.slice() : oldNums, value: oldVal };
      const textNode = hasText && isText(els[idx]!.firstChild) ? els[idx]!.firstChild : null;
      const tol = hasText && part.text ? max(0.45 * Math.pow(10, -part.text.dec), Number.EPSILON * abs(part.text.num)) : 0;
      tracks.add({ part, i: idx, el: els[idx]!, attr: part.attr, raw: part.raw, node: textNode, text: part.text, rawText: part.rawText, tol });
    });
    if (!tracks.size) return;
    if (!guarded.has(plot)) {
      guarded.add(plot);
      const cancel = () => finishSvg(plot);
      for (const evt of ["pointerenter", "pointermove"]) plot.addEventListener(evt, cancel, { passive: true, capture: true });
    }
    const active: ActiveSvg = { tracks, at, streaming };
    paintSvg(active, streaming ? 0.82 : 0.38);
    if (!tracks.size) return;
    const existing = activeSvg.get(plot);
    if (existing) for (const t of tracks) existing.tracks.add(t); else activeSvg.set(plot, active);
    kickAnim();
  };

  const reconcileActiveSvg = (plot: PlotlyNode, nextSnap: SvgSnap | null, baseline: SvgSnap | null | undefined, els: Element[]) => {
    const active = activeSvg.get(plot);
    if (!active) return;
    const sameSig = Boolean(nextSnap && baseline && nextSnap.sig === baseline.sig && nextSnap.parts.length === baseline.parts.length);
    for (const t of active.tracks) {
      const p = nextSnap?.parts[t.i], el = els[t.i];
      if (!p || !el || p.kind !== t.part.kind || p.index !== t.part.index) { active.tracks.delete(t); continue; }
      if (el === t.el && p.raw === t.displayed) { p.raw = t.part.raw; p.nums = t.part.nums; p.tpl = t.part.tpl; }
      if (t.node && el.firstChild === t.node && p.rawText === t.displayText) { p.rawText = t.part.rawText; p.text = t.part.text; }
      if (sameSig && nextSnap && p.raw === t.part.raw && p.rawText === t.part.rawText) {
        nextSnap.parts[t.i] = t.part; t.el = el;
        if (t.displayed !== undefined && el.getAttribute(t.attr) !== t.displayed) el.setAttribute(t.attr, t.displayed);
        if (t.node && isText(el.firstChild)) { t.node = el.firstChild; if (t.displayText !== undefined && t.node.data !== t.displayText) t.node.data = t.displayText; }
        continue;
      }
      el.setAttribute(p.attr, p.raw);
      if (p.text && isText(el.firstChild) && p.rawText !== undefined) el.firstChild.data = p.rawText;
      active.tracks.delete(t);
    }
    if (!active.tracks.size) activeSvg.delete(plot);
  };

  const pendingMorph = new WeakMap<PlotlyNode, PendingMorph>(), views = new Map<string, Map<string, ScenePropVal>>();
  const viewKey = (host: Element | undefined) => {
    const cell = host ? closestDeep(host, ".marimo-cell") : null;
    return cell && host ? `${cell.id}/${deep("marimo-plotly", cell).indexOf(host)}` : null;
  };

  const drawOnce = (origReact: PlotlyGlobal["react"], ctx: PlotlyGlobal, plot: PlotlyNode, data: PlotTrace[], layout?: PlotLayout, config?: PlotConfig) => {
    let key: string | undefined;
    try { if (config?.displayModeBar === false) key = figureKey(plot, data, layout); } catch { /* ignore */ }
    const prevDraw = drawn.get(plot), fresh = !plot?._fullLayout, missingSvg = Boolean(plot && "querySelector" in plot && !one(plot, ".main-svg"));
    if (key && !fresh && !missingSvg && prevDraw?.key === key && performance.now() - prevDraw.at < 250) return prevDraw.result;
    const host = hostOf(plot), vKey = viewKey(host), gen = (svgGen.get(plot) || 0) + 1, startEpoch = epoch;
    if (plot) svgGen.set(plot, gen);
    const canMorph = () => !B.isParked && !reduced() && plot?.isConnected && !svgSlow.has(plot) && Boolean(plot._fullLayout) && !sceneNames(plot._fullLayout).length && Boolean(plot.querySelector?.(".main-svg"));
    const prevSnap = canMorph() ? svgSnap(plot) : (fresh || missingSvg) && vKey ? svgByKey.get(vKey) : null;
    finishSvg(plot);

    let observer: MutationObserver | undefined;
    const commit = () => {
      observer?.disconnect();
      if (svgGen.get(plot) !== gen || startEpoch !== epoch || !canMorph()) return;
      const els: Element[] = [], nextSnap = svgSnap(plot, els), baseline = handle.target || prevSnap, now = performance.now();
      reconcileActiveSvg(plot, nextSnap, baseline, els);
      if (!nextSnap) { if (vKey) svgByKey.delete(vKey); return; }
      if (handle.target) { if (baseline?.at !== undefined) nextSnap.at = baseline.at; }
      else {
        const prevTime = svgAt.get(plot) || prevSnap?.at || 0;
        handle.streaming = prevTime > 0 && now - prevTime < 180;
        if (prevSnap) { nextSnap.at = now; svgAt.set(plot, now); }
      }
      handle.target = nextSnap;
      if (vKey) { svgByKey.delete(vKey); if (svgByKey.size >= 32) svgByKey.delete(svgByKey.keys().next().value!); svgByKey.set(vKey, nextSnap); }
      morph(plot, baseline, nextSnap, els, Boolean(handle.streaming), now);
    };
    const handle: PendingMorph = {
      watch() {
        if (!prevSnap || plot.nodeType !== 1 || pendingMorph.get(plot) !== handle) return;
        observer ??= new MutationObserver(recs => {
          const sel = handle.relayout ? ".shapelayer" : ".barlayer,.scatterlayer,.shapelayer";
          if (recs.some(r => isEl(r.target) && Boolean(r.target.closest(sel)))) commit();
        });
        observer.observe(plot, { subtree: true, childList: true, attributeFilter: ["d", "transform"] });
      },
      commit,
    };
    if (plot) {
      pendingMorph.set(plot, handle);
      if (!bound.has(plot) && plot.on && plot.removeListener) plot.on("plotly_afterplot", commit);
      handle.watch();
    }
    const cleanup = () => { observer?.disconnect(); plot?.removeListener?.("plotly_afterplot", commit); if (pendingMorph.get(plot) === handle) pendingMorph.delete(plot); };
    const finish = () => { cleanup(); commit(); };
    let promise: Promise<PlotlyNode>;
    try { promise = origReact.call(ctx, plot, data, layout, config); } catch (err) { cleanup(); throw err; }
    const chained = moveMarks(plot, layout, promise, handle);
    if (chained && "then" in chained) void chained.then(finish, cleanup); else finish();
    if (layout?.annotations?.length) void Promise.resolve(chained).then(() => keepNotesInside(plot)).catch(() => {});
    if (key && fresh) key = figureKey(plot, data, layout);
    if (plot) {
      clearTimeout(prevDraw?.expiry);
      const entry: DrawnEntry = { key, at: performance.now(), result: Promise.resolve(chained) };
      if (key) entry.expiry = setTimeout(() => { entry.key = undefined; }, 300);
      drawn.set(plot, entry);
      void entry.result.catch(err => {
        if (drawn.get(plot) === entry) drawn.delete(plot);
        if (retried.has(plot)) { report(err instanceof Error ? err : String(err)); return; }
        retried.add(plot);
        setTimeout(() => { if (plot.isConnected) void window.Plotly?.react(plot, data, layout, config); }, 150);
      });
    }
    return chained;
  };

  /* 5. 3D scene camera persistence, zoom/reset buttons & slider play button. */
  const liveScene = (data: PlotTrace[], layout?: PlotLayout, config?: PlotConfig): [PlotLayout | undefined, PlotConfig | undefined] => {
    const names = [...new Set([...sceneNames(layout), ...(Array.isArray(data) ? data : []).filter(is3dTrace).map(t => t.scene || "scene")])];
    if (!names.length) return [layout, config];
    const base: PlotLayout = layout?.dragmode === false ? { ...layout, dragmode: undefined } : { ...layout };
    for (const n of names) { const existing = isPlain(base[n]) ? base[n] : undefined; base[n] = { ...existing, dragmode: existing?.dragmode || "turntable" }; }
    return [{ uirevision: "lh", ...base }, { ...config, scrollZoom: "gl3d" }];
  };
  const stepBack = (layout: PlotLayout): PlotLayout => {
    const next: PlotLayout = { ...layout };
    for (const k of sceneNames(layout)) {
      const scene = isPlain(layout[k]) ? layout[k] : undefined, eye = scene?.camera?.eye;
      if (eye) next[k] = { ...scene, camera: { ...scene.camera, eye: { x: eye.x * 1.18, y: eye.y * 1.18, z: eye.z * 1.18 } } };
    }
    return next;
  };
  const isScenePropVal = (v: PlotValue): v is ScenePropVal => v === null || isStr(v) || isPlain(v);
  const saveView = (host: Element, relayoutData?: PlotLayout) => {
    const key = viewKey(host);
    if (!key) return;
    const kept = Object.entries(relayoutData ?? {}).filter((p): p is [string, ScenePropVal] => /^scene\d*\.(camera|aspect)/.test(p[0]) && Boolean(p[1]) && isScenePropVal(p[1]));
    if (!kept.length) return;
    const entry = views.get(key) ?? new Map<string, ScenePropVal>();
    for (const [k, v] of kept) entry.set(k, v);
    views.set(key, entry);
  };
  const withView = (host: Element | undefined, layout?: PlotLayout): PlotLayout | undefined => {
    const key = viewKey(host), saved = key && views.size ? views.get(key) : undefined;
    if (!saved || !layout) return layout;
    const next: PlotLayout = { ...layout };
    for (const [k, v] of saved) {
      const [sceneKey, prop] = k.split("."), existing = sceneKey ? next[sceneKey] : undefined;
      if (sceneKey && prop && isPlain(existing)) next[sceneKey] = { ...existing, [prop]: v };
    }
    return next;
  };

  const ICONS = { reset: ["Reset view", "M3 12a9 9 0 1 0 3-6.7M3 4v5h5"], in: ["Zoom in", "M12 5v14M5 12h14"], out: ["Zoom out", "M5 12h14"] } as const;
  const addViews = (host: ParentNode | null | undefined, getTarget: () => Element | null, onReset: () => void) => {
    if (!host || [...host.children].some(el => el.classList.contains("lh-view"))) return;
    const bar = document.createElement("div"); bar.className = "lh-view";
    const wheel = (deltaY: number) => getTarget()?.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true, composed: true }));
    for (const [icon, fn] of [["out", () => wheel(120)], ["in", () => wheel(-120)], ["reset", onReset]] as const) {
      const btn = document.createElement("button"); btn.type = "button"; btn.title = ICONS[icon][0]; btn.setAttribute("aria-label", ICONS[icon][0]);
      btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[icon][1]}"/></svg>`;
      btn.addEventListener("click", fn); bar.append(btn);
    }
    host.append(bar);
  };
  const resetScene = (plot: PlotlyNode) => {
    const orig = authored.get(plot)?.layout ?? {}, update: RelayoutPatch = {};
    for (const k of sceneNames(plot._fullLayout)) {
      const s = isPlain(orig[k]) ? orig[k] : undefined;
      update[`${k}.camera`] = s?.camera ?? null; update[`${k}.aspectmode`] = s?.aspectmode ?? null; update[`${k}.aspectratio`] = s?.aspectratio ?? null;
    }
    return window.Plotly!.relayout(plot, update);
  };

  let activeScene: EventTarget | undefined, lastDraw = 0;
  const sceneAt = (e: Event) => e.composedPath().find(n => isEl(n) && Boolean(n.matches?.(".gl-container, .three-widget-container")));
  addEventListener("pointerdown", e => { activeScene = sceneAt(e); }, true);
  addEventListener("pointermove", e => { if (activeScene && !e.buttons && sceneAt(e) !== activeScene) activeScene = undefined; }, true);
  addEventListener("wheel", e => { if (e.isTrusted && !layoutMode.expanded && sceneAt(e) && sceneAt(e) !== activeScene) e.stopImmediatePropagation(); }, { capture: true, passive: true });
  addEventListener("lh-scene", e => {
    const target = e.composedPath()[0];
    if (!isEl(target)) return;
    const container = one(target, ".three-widget-container");
    addViews(container, () => (container ? one(container, "canvas") : null), () => target.dispatchEvent(new CustomEvent("lh-view-reset")));
  });

  let stopPlaying: ((() => void) & { host?: HTMLElement }) | undefined;
  const addPlayButton = (slider: HTMLElement) => {
    const sr = slider.shadowRoot;
    if (!sr) return;
    const { start, stop, step, steps, disabled, orientation = "" } = slider.dataset;
    const parsedSteps: number[] = JSON.parse(steps || "[]") ?? [];
    const total = parsedSteps.length ? parsedSteps.length - 1 : round((Number(stop) - Number(start)) / (Number(step) || (Number(stop) - Number(start)) / 100));
    if (!(total >= 5) || disabled === "true" || orientation.includes("vertical") || slider.getRootNode() !== document || one(sr, ".lh-play")) return;
    const btn = document.createElement("button"); btn.type = "button"; btn.className = "lh-play";
    const setPlaying = (on: boolean) => {
      btn.innerHTML = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="${on ? "M2 1h3v10H2zM7 1h3v10H7z" : "M2.5 1v10l8-5z"}"/></svg>`;
      btn.title = on ? "Pause" : "Play through every value"; btn.setAttribute("aria-label", btn.title); btn.setAttribute("aria-pressed", String(on));
    };
    const sendKey = (key: string) => one(sr, '[role="slider"]')?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true }));
    const stride = max(1, round(total / min(total, 36))), paceMs = max(210, min(620, round(8200 / max(1, ceil(total / stride)))));
    btn.addEventListener("click", () => {
      if (stopPlaying?.host === slider) { stopPlaying(); return; }
      stopPlaying?.();
      let timer: ReturnType<typeof setTimeout> | undefined;
      stopPlaying = Object.assign(() => { clearTimeout(timer); stopPlaying = undefined; setPlaying(false); }, { host: slider });
      setPlaying(true);
      const thumb = () => one(sr, '[role="slider"]');
      const atEnd = () => !slider.isConnected || !thumb() || thumb()!.getAttribute("aria-valuenow") === thumb()!.getAttribute("aria-valuemax");
      if (atEnd()) sendKey("Home");
      const tick = () => {
        if (atEnd()) { stopPlaying?.(); return; }
        const sentAt = performance.now();
        for (let k = 0; k < stride; k++) sendKey("ArrowRight");
        const waitDraw = () => {
          const busy = Boolean(one(document, "marimo-plotly")) && lastDraw < sentAt && performance.now() - sentAt < 900;
          timer = setTimeout(busy ? waitDraw : tick, busy ? 60 : 0);
        };
        timer = setTimeout(waitDraw, paceMs);
      };
      timer = setTimeout(tick, 250);
    });
    setPlaying(false);
    const attach = () => { const row = one(sr, '[role="slider"]')?.closest(".flex.items-center.gap-2"); if (row && row.lastElementChild !== btn) row.append(btn); };
    attach(); new MutationObserver(attach).observe(sr, { childList: true, subtree: true });
  };
  for (const evt of ["pointerdown", "keydown"]) {
    addEventListener(evt, e => { if (e.isTrusted && stopPlaying && !e.composedPath().some(n => isEl(n) && n.classList.contains("lh-play"))) stopPlaying(); }, true);
  }

  /* 6. Plotly sizing lifecycle & widget mounting. */
  const clearManaged = (el: HTMLElement) => {
    if (!el.classList.contains("lh-managed")) return;
    el.classList.remove("lh-managed", "lh-single-plot"); el.style.removeProperty("--lh-plot-height"); setSquare(el, {});
  };
  const planManaged = (el: HTMLElement, plot: PlotlyNode, layout: PlotLayout, width: number, orig?: { data: PlotTrace[]; layout: PlotLayout }) => {
    const sized = managedSize(el, layout, width), baseLayout = orig?.layout ?? layout;
    const fit = orig || sized.flow ? fitHeader(orig?.data ?? plot.data, baseLayout, sized.width, sized.flow) : null;
    const extra = max(fit?.extra ?? 0, sized.rowExtra ?? 0);
    const expected = { width: sized.width, height: sized.fixedHeight ? sized.height : sized.height + extra };
    const baseTop = Number(baseLayout.margin?.t ?? layout.margin?.t ?? 72);
    const top = extra > 0 ? (sceneNames(baseLayout).length ? baseTop + round(extra * 0.45) : fit ? (fit.top ?? baseTop) + (extra - fit.extra) : baseTop + extra) : fit ? fit.top : baseLayout.margin?.t;
    el.classList.add("lh-managed"); el.style.setProperty("--lh-plot-height", `${expected.height}px`); setSquare(el, sized); expectedByPlot.set(plot, expected);
    return { sized, fit, extra, expected, top };
  };
  const queuePlots = (root: ParentNode = document) => {
    for (const el of deep("marimo-plotly", root)) { if (el instanceof HTMLElement) { const w = rect(el).width; if (visiblePlot(el, w)) queuePlot(el, w); } }
  };

  const byPlot = new WeakMap<PlotlyNode, { b: number; s: number }>(), cleanAxes = new WeakMap<PlotlyNode, string>(), floors = new Map<string, { b: number; s: number }>();
  const applyAxisFloor = (host: Element | undefined, plot: PlotlyNode, layout: PlotLayout): PlotLayout => {
    if (!layout || sceneNames(layout).length) return layout;
    const key = viewKey(host), floorVal = byPlot.get(plot) ?? (key ? floors.get(key) : undefined);
    if (!floorVal) return layout;
    const titleObj = layout.xaxis?.title, needB = floorVal.b > Number(layout.margin?.b ?? 0);
    const needS = Boolean(isStr(titleObj) ? titleObj : titleObj?.text) && floorVal.s > Number(isPlain(titleObj) ? titleObj.standoff ?? 0 : 0);
    if (!needB && !needS) return layout;
    const next: PlotLayout = { ...layout };
    if (needB) next.margin = { ...layout.margin, b: floorVal.b };
    if (needS) next.xaxis = { ...layout.xaxis, title: { ...(isStr(titleObj) ? { text: titleObj } : titleObj ? { ...titleObj } : { text: "" }), standoff: floorVal.s } };
    return next;
  };
  const fixAxisOverlap = (plot: PlotlyNode) => {
    const fl = plot?._fullLayout;
    if (!fl || locking.has(plot) || sceneNames(fl).length || !window.Plotly?.relayout) return;
    const titleEl = plot.querySelector?.(".g-xtitle text, .xtitle"), ticks = plot.querySelectorAll?.(".xtick text");
    if (!titleEl || !ticks?.length) return;
    const ax = fl.xaxis, titleObj = isPlain(ax?.title) ? ax.title : undefined;
    const sig = JSON.stringify([fl.width, fl.height, fl.margin, ax?.range, ax?.domain, ax?.tickfont, ax?.tickangle, ax?.ticklabelstandoff, titleObj?.standoff, titleObj?.font, titleEl.textContent, titleEl.childElementCount, Array.from(ticks, t => [t.textContent, t.childElementCount, isSvgEl(t) ? t.style.fontSize : ""])]);
    if (cleanAxes.get(plot) === sig) return;
    cleanAxes.delete(plot);
    const titleBox = titleEl.getBoundingClientRect?.();
    if (!titleBox?.height) return;
    let tickBottom = 0;
    for (const t of ticks) { const r = t.getBoundingClientRect?.(); if (r && r.bottom > tickBottom) tickBottom = r.bottom; }
    if (!tickBottom) return;
    const gap = titleBox.top - tickBottom, curB = Number(fl.margin?.b ?? 48), curS = Number(titleObj?.standoff ?? 12);
    if (gap >= 6 || curB >= 130) { cleanAxes.set(plot, sig); return; }
    const bump = min(44, ceil(8 - gap)), nextB = min(130, max(curB, ceil(curB + bump))), nextS = min(48, ceil(curS + bump));
    if (nextB <= curB && nextS <= curS) return;
    const prev = byPlot.get(plot), nextFloor = { b: max(prev?.b ?? 0, nextB), s: max(prev?.s ?? 0, nextS) };
    byPlot.set(plot, nextFloor);
    const key = viewKey(hostOf(plot)); if (key) floors.set(key, nextFloor);
    locking.add(plot);
    void Promise.resolve(window.Plotly.relayout(plot, { "margin.b": nextB, "xaxis.title.standoff": nextS })).catch(() => {}).finally(() => locking.delete(plot));
  };

  const drawManaged = (orig: PlotlyGlobal["react"], ctx: PlotlyGlobal, host: HTMLElement, plot: PlotlyNode, data: PlotTrace[], rawLayout: PlotLayout, config?: PlotConfig) => {
    const w = round(rect(host).width);
    if (w <= 0) return drawOnce(orig, ctx, plot, data, withView(host, rawLayout), config);
    const layout = w < 380 ? stepBack(rawLayout) : rawLayout;
    authored.set(plot, { data, layout });
    const { fit, extra, expected, top } = planManaged(host, plot, layout, w, { data, layout });
    locking.add(plot);
    const merged: PlotLayout = { ...withView(host, layout), autosize: false, ...expected };
    if (fit) merged.title = { ...layout.title, text: fit.text, pad: { ...layout.title?.pad, t: fit.pad } };
    if ((fit || extra > 0) && top !== undefined) merged.margin = { ...layout.margin, t: top };
    return Promise.resolve(drawOnce(orig, ctx, plot, data, merged, config)).finally(() => {
      locking.delete(plot);
      if (B.isParked) return;
      fixAxisOverlap(plot);
      const afterW = round(rect(host).width);
      if (host.isConnected && afterW > 0 && abs(afterW - w) >= 2) queuePlot(host, afterW);
    });
  };

  const wrapPlotlyReact = () => {
    const plotly = window.Plotly;
    if (!plotly?.react || plotly.react.__lhWrapped) return;
    const orig = plotly.react;
    plotly.react = Object.assign(function (this: PlotlyGlobal, plot: PlotlyNode, data: PlotTrace[], rawLayout?: PlotLayout, rawConfig?: PlotConfig) {
      lastDraw = performance.now();
      try {
        const host = hostOf(plot);
        let [layout, config] = liveScene(data, rawLayout, rawConfig);
        if (!B.isParked && host instanceof HTMLElement && host.localName === "marimo-plotly" && layout && isPlain(layout)) {
          const flow = inFlow(host);
          layout = applyAxisFloor(host, plot, layout);
          if (!flow && layout.meta?.lhAutoHeight === false) clearManaged(host);
          else if (flow || layout.meta?.lhAutoHeight) {
            const single = !flow && isSinglePlot(host);
            if (host.classList.contains("lh-single-plot") !== single) host.classList.toggle("lh-single-plot", single);
            return drawManaged(orig, this, host, plot, data, layout, config);
          }
        }
        return drawOnce(orig, this, plot, data, withView(host, layout), config);
      } catch { return drawOnce(orig, this, plot, data, withView(hostOf(plot), rawLayout), rawConfig); }
    }, { __lhWrapped: true });
  };

  const checkPlot = (host: HTMLElement, plot: PlotlyNode) => {
    if (B.isParked) return;
    wrapPlotlyReact();
    if (!plot?._fullLayout || locking.has(plot) || pendingFits.has(host)) return;
    const expected = expectedByPlot.get(plot);
    if (expected ? sizeChanged(plot, expected) : Boolean(plot._fullLayout.meta?.lhAutoHeight || inFlow(host))) queuePlot(host, rect(host).width);
    else fixAxisOverlap(plot);
  };
  const bindPlot = (host: HTMLElement): PlotlyNode | null => {
    wrapPlotlyReact();
    const plot = findPlot(host);
    if (plot?._fullLayout && !bound.has(plot)) {
      const onAfter = () => { pendingMorph.get(plot)?.commit(); checkPlot(host, plot); };
      plot.on?.("plotly_afterplot", onAfter); plot.addEventListener?.("plotly_afterplot", onAfter);
      bound.add(plot);
      if (sceneNames(plot._fullLayout).length) {
        addViews(host.shadowRoot, () => one(plot, ".gl-container canvas"), () => { const k = viewKey(host); if (k) views.delete(k); void resetScene(plot); });
      }
      plot.on?.("plotly_relayout", rel => saveView(host, rel));
    }
    return plot;
  };

  const fitPlots = () => {
    plotFrame = 0;
    if (B.isParked) return;
    wrapPlotlyReact();
    for (const [host, width] of pendingFits) {
      if (!host.isConnected) continue;
      const plot = bindPlot(host), fl = plot?._fullLayout;
      if (!plot || !fl) continue;
      const flow = inFlow(host), optedOut = !flow && fl.meta?.lhAutoHeight === false;
      if (optedOut) clearManaged(host);
      const managed = flow || (!optedOut && (Boolean(fl.meta?.lhAutoHeight) || host.classList.contains("lh-managed")));
      if (!managed && !fl.autosize) continue;
      const single = managed && !flow && isSinglePlot(host);
      let w = width;
      if (host.classList.contains("lh-single-plot") !== single) { host.classList.toggle("lh-single-plot", single); w = rect(host).width; }
      if (!w) continue;
      const savedCompact = compact.get(plot);
      let changes: RelayoutPatch | undefined;
      if (w <= 480 && !savedCompact && fl.xaxis2?.domain && fl.xaxis?.domain && fl.xaxis2.domain[0] >= fl.xaxis.domain[1]) {
        const { legend, yaxis2 } = plot.layout ?? {}, restore: CompactRestore = {};
        if (fl.showlegend && !legend?.orientation && legend?.x == null && legend?.y == null) { restore.legend = legend ?? null; changes = { legend: { ...legend, orientation: "h", y: -0.4 } }; }
        const y2Title = isPlain(yaxis2?.title) ? yaxis2.title.text : yaxis2?.title;
        if (y2Title && !yaxis2?.side && fl.xaxis2.domain[1] === 1) { restore["yaxis2.side"] = null; changes = { ...changes, "yaxis2.side": "right" }; }
        if (changes) compact.set(plot, restore);
      } else if (w > 480 && savedCompact) { compact.delete(plot); changes = { ...savedCompact }; }
      if (managed) {
        const orig = authored.get(plot), { fit, expected, top } = planManaged(host, plot, fl, w, orig);
        const nextText = fit ? fit.text : orig?.layout.title?.text;
        if (nextText && (plot.layout?.title?.text !== nextText || (fit && (plot.layout?.title?.pad?.t ?? 0) !== fit.pad))) {
          changes = { ...changes, "title.text": nextText, "title.pad.t": fit?.pad ?? 0, "margin.t": top ?? null };
        } else if (top !== undefined && plot.layout?.margin?.t !== top) changes = { ...changes, "margin.t": top };
        if (changes || sizeChanged(plot, expected)) changes = { ...changes, autosize: false, ...expected };
      } else if (changes || abs((fl.width ?? 0) - w) >= 2) changes = { autosize: true, ...changes };
      if (changes && window.Plotly?.relayout) {
        locking.add(plot);
        void Promise.resolve(window.Plotly.relayout(plot, changes)).catch(report).finally(() => { locking.delete(plot); if (!B.isParked && plot.isConnected) fixAxisOverlap(plot); });
      } else fixAxisOverlap(plot);
    }
    pendingFits.clear();
  };
  const queuePlot = (host: HTMLElement, width: number) => {
    if (B.isParked) return;
    if (!pendingFits.size) plotFrame = requestAnimationFrame(fitPlots);
    pendingFits.set(host, width);
  };

  const formulas = new Set<HTMLElement>(), fitters = new WeakMap<HTMLElement, () => void>();
  const refitMath = () => { for (const el of formulas) { if (!el.isConnected) formulas.delete(el); else if (!B.isParked) fitters.get(el)?.(); } };
  document.fonts?.addEventListener("loadingdone", refitMath);

  const watchMath = (host: HTMLElement) => {
    const sr = host.shadowRoot;
    if (!sr) return;
    const isTex = host.localName === "marimo-tex";
    if (fitters.has(host)) { formulas.add(host); return; }
    if (!isTex && !one(sr, ".latex-tangle, .formula-animation")) return;
    let stage: HTMLElement | null = null, lastW: number | undefined;
    const TEX_FLOOR_PX = 18, TEX_SOFT = 0.86;
    const setScale = (el: HTMLElement, s: number) =>
      (s < 0.995 ? el.style.setProperty("--lh-tex-scale", s.toFixed(3)) : el.style.removeProperty("--lh-tex-scale"));
    const fit = () => {
      if (B.isParked || !stage?.clientWidth) return;
      const html = one(stage, isTex ? ".katex-html" : ".latex-tangle__formula .katex-html, .formula-animation .katex-html");
      if (!html) return;
      stage.style.removeProperty("--lh-tex-scale");
      stage.removeAttribute("data-lh-wrap");
      stage.removeAttribute("data-lh-scroll");
      const cs = getComputedStyle(stage), avail = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const span = () => {
        if (isTex) return html.scrollWidth;
        const bases = [...all(html, ".base")].map(rect);
        return bases.length ? max(...bases.map(r => r.right)) - min(...bases.map(r => r.left)) : html.scrollWidth;
      };
      let need = span();
      if (need <= avail) return;
      const floorScale = min(1, TEX_FLOOR_PX / (parseFloat(getComputedStyle(html).fontSize) || 24));
      if (avail / need >= max(floorScale, TEX_SOFT)) { setScale(stage, (avail / need) * 0.98); return; }
      if (isTex && [...all(html, ":scope > .base")].length > 1) {
        stage.setAttribute("data-lh-wrap", "");
        need = html.scrollWidth;
        if (need <= avail) return;
      }
      const nextScale = max(floorScale, (avail / need) * 0.98);
      setScale(stage, nextScale);
      if (nextScale <= floorScale + 1e-3 && span() > avail + 1) stage.setAttribute("data-lh-scroll", "");
    };
    const ro = new ResizeObserver(([e]) => { if (!B.isParked && e && abs(e.contentRect.width - (lastW ?? -1)) >= 1) { lastW = e.contentRect.width; fit(); } });
    const rebind = () => {
      if (B.isParked) return;
      const next = one(sr, isTex ? ".katex-display" : ".latex-tangle__stage, .formula-animation");
      const nextEl = next instanceof HTMLElement ? next : null;
      if (nextEl === stage) return;
      if (stage) ro.unobserve(stage);
      stage = nextEl; lastW = undefined;
      if (stage) ro.observe(stage);
    };
    formulas.add(host); fitters.set(host, () => { rebind(); fit(); }); rebind();
    new MutationObserver(rebind).observe(sr, { childList: true, subtree: true });
  };

  const watchPeerHeight = (host: HTMLElement) => {
    peersRO ??= new ResizeObserver(entries => {
      if (B.isParked) return;
      for (const { target, contentRect } of entries) {
        if (!(target instanceof HTMLElement)) continue;
        if (target.localName === "marimo-anywidget" && !fitters.has(target)) watchMath(target);
        const h = round(contentRect.height);
        if (h < 220 || abs(h - (heights.get(target) ?? -1)) < 4) continue;
        heights.set(target, h);
        const row = target.closest?.(ROWS_SEL);
        if (row?.querySelectorAll) for (const p of all(row, "marimo-plotly.lh-managed")) if (p instanceof HTMLElement && rect(p).width > 0) queuePlot(p, rect(p).width);
      }
    });
    peersRO.observe(host);
  };

  const WIDGET_HOOKS = {
    "marimo-slider"(host) { if (host.dataset.showValue !== "true") host.dataset.showValue = "true"; addPlayButton(host); },
    "marimo-range-slider"(host) { if (host.dataset.showValue !== "true") host.dataset.showValue = "true"; },
    "marimo-matrix"(host, sr) {
      const scaleMatrix = () => {
        const tbl = one(sr, "table");
        if (tbl && hasOffsetWidth(tbl) && host.clientWidth) host.style.setProperty("--lh-matrix-scale", String(min(1, max(1, host.clientWidth - 12) / tbl.offsetWidth)));
      };
      new ResizeObserver(scaleMatrix).observe(host); new MutationObserver(scaleMatrix).observe(sr, { childList: true, subtree: true });
    },
    "marimo-plotly"(host, sr) {
      plotsRO ??= new ResizeObserver(entries => {
        if (B.isParked) return;
        for (const { target, contentRect } of entries) {
          if (target instanceof HTMLElement && abs(contentRect.width - (widths.get(target) ?? -1)) >= 2) { widths.set(target, contentRect.width); queuePlot(target, contentRect.width); }
        }
      });
      plotsRO.observe(host); bindPlot(host);
      new MutationObserver(recs => {
        if (B.isParked) return;
        const plot = bindPlot(host);
        if (!plot || locking.has(plot) || pendingFits.has(host)) return;
        checkPlot(host, plot);
        if (pendingFits.has(host)) return;
        for (const rec of recs) {
          if (rec.type === "attributes") continue;
          for (const n of rec.addedNodes) if (isEl(n) && (n.matches?.(".js-plotly-plot, .main-svg") || n.querySelector?.(".js-plotly-plot, .main-svg"))) { queuePlot(host, rect(host).width); return; }
        }
      }).observe(sr, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "height", "width"] });
    },
    "marimo-anywidget"(host, sr) {
      watchPeerHeight(host);
      sr.addEventListener("load", ({ target }) => {
        if (isImg(target) && target.matches?.(".hover-zoom-img") && target.naturalHeight) target.style.aspectRatio = `auto ${target.naturalWidth} / ${target.naturalHeight}`;
      }, true);
    },
    "marimo-image-comparison"(host) {
      watchPeerHeight(host);
      let lastW: number | undefined;
      const lockH = (h: number) => { host.style.minHeight = `${round(h)}px`; host.style.setProperty("--lh-img-compare-height", host.style.minHeight); };
      new ResizeObserver(([e]) => {
        if (B.isParked || !e) return;
        const { width, height } = e.contentRect;
        if (lastW !== undefined && abs(width - lastW) >= 2) {
          lastW = width; host.style.minHeight = ""; host.style.removeProperty("--lh-img-compare-height");
          requestAnimationFrame(() => { if (!B.isParked) { const r = rect(host); if (r.height >= 64 && abs(r.width - lastW!) < 2) lockH(r.height); } });
        } else if (height >= 64) { lastW ??= width; lockH(height); }
      }).observe(host);
    },
    "marimo-form"(host, sr) {
      const scan = () => { if (!B.isParked) installAll(host); };
      scan(); new MutationObserver(scan).observe(sr, { childList: true, subtree: true });
    },
    "marimo-code-editor"(host, sr) {
      sr.addEventListener("keydown", e => {
        if (!isKeyEvent(e) || e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.isComposing) return;
        const form = closestDeep(host, "marimo-form");
        const submit = form?.shadowRoot?.querySelector('button[type="submit"], [data-testid="form-submit-button"], button:not([disabled])') ??
          form?.shadowRoot?.querySelector("marimo-button")?.shadowRoot?.querySelector("button:not([disabled])");
        if (submit instanceof HTMLElement) { e.preventDefault(); e.stopPropagation(); submit.click(); }
      }, true);
    },
    "marimo-tabs"(host, sr) {
      let tabFrame = 0;
      const schedule = () => { if (!tabFrame) tabFrame = requestAnimationFrame(() => { tabFrame = 0; if (B.isParked) return; installAll(host); composed.key = ""; compose(); queuePlots(closestDeep(host, ROWS_SEL) ?? host); refitMath(); }); };
      const restoreTab = () => {
        const key = lensKey(host), saved = key ? lensTabs.get(key) : undefined;
        if (!saved) return;
        const tabs = [...all(sr, '[role="tab"]')], active = tabs.find(t => t.getAttribute("aria-selected") === "true"), target = tabs.find(t => t.textContent?.trim() === saved);
        if (target instanceof HTMLElement && active !== target) target.click();
      };
      sr.addEventListener("click", e => {
        const tab = e.composedPath().find(n => isEl(n) && n.getAttribute?.("role") === "tab");
        const key = e.isTrusted && isEl(tab) ? lensKey(host) : null;
        if (key && isEl(tab)) lensTabs.set(key, tab.textContent?.trim() ?? "");
        schedule();
      }, true);
      sr.addEventListener("keydown", e => {
        if (isKeyEvent(e) && /^Arrow(Left|Right|Up|Down)|Home|End$/.test(e.key)) {
          requestAnimationFrame(() => { const active = one(sr, '[role="tab"][aria-selected="true"]'), key = active ? lensKey(host) : null; if (key && active) lensTabs.set(key, active.textContent?.trim() ?? ""); schedule(); });
        }
      }, true);
      const onMut = (recs: MutationRecord[]) => {
        if (B.isParked) return;
        let dirty = false;
        for (const r of recs) { for (const n of r.addedNodes) { inspect(n); dirty = true; } if (r.type === "attributes") dirty = true; }
        if (dirty) schedule();
      };
      new MutationObserver(onMut).observe(sr, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "data-state", "aria-selected"] });
      new MutationObserver(onMut).observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "data-state", "style"] });
      requestAnimationFrame(() => { restoreTab(); schedule(); });
    },
  } satisfies Record<string, (host: HTMLElement, sr: ShadowRoot) => void>;
  const widgetHookMap = new Map<string, (h: HTMLElement, s: ShadowRoot) => void>(Object.entries(WIDGET_HOOKS));

  const styleWidget = (host: HTMLElement) => {
    const sr = host.shadowRoot;
    if (B.isParked || !sr) return;
    if (host.localName === "marimo-tex" || host.localName === "marimo-anywidget") watchMath(host);
    if (styled.has(sr)) return;
    styled.add(sr); ensureSheet(); sr.adoptedStyleSheets.push(widgetSheet!);
    widgetHookMap.get(host.localName)?.(host, sr);
  };
  const install = (el: HTMLElement) => { if (el.shadowRoot) styleWidget(el); else void customElements.whenDefined(el.localName).then(() => requestAnimationFrame(() => styleWidget(el))); };
  const installAll = (root: ParentNode = document) => { for (const el of deep(WIDGET_SEL, root)) if (el instanceof HTMLElement) install(el); };
  const inspect = (node: Node) => {
    if (!(node instanceof HTMLElement)) return;
    if (isImg(node)) holdRaster(node);
    if (node.matches(WIDGET_SEL)) install(node);
    if (node.childElementCount && !node.closest(".js-plotly-plot, .katex")) {
      for (const el of all(node, `${WIDGET_SEL},img`)) { if (isImg(el)) holdRaster(el); else if (el instanceof HTMLElement) install(el); }
    }
  };

  document.addEventListener("load", async e => {
    const t = e.target;
    if (!isScriptEl(t) || !t.src.endsWith("/mathjax/tex-mml-svg.js")) return;
    await window.MathJax?.startup?.promise;
    for (const host of deep("marimo-plotly")) {
      const plot = findPlot(host);
      const needsRedraw = [...(plot?.querySelectorAll('text[data-math="N"]') ?? [])].some(n => isSvgEl(n) && /\$[^$]+\$/.test(n.dataset.unformatted ?? "") && (!n.parentNode || !one(n.parentNode, '[data-math="Y"]')));
      if (plot && needsRedraw) await window.Plotly?.redraw?.(plot);
    }
  }, true);

  B.onReady = () => { inspect(document.body); syncMetrics(document.body); wrapPlotlyReact(); if (document.querySelector?.("marimo-plotly")) queuePlots(); };
  B.onMutation = rec => {
    if (rec.attributeName === "src" && isImg(rec.target)) holdRaster(rec.target);
    if (!B.isParked) {
      for (const added of rec.addedNodes) { inspect(added); syncMetrics(added); }
      const targetText = isText(rec.target) ? rec.target : null, targetEl = isEl(rec.target) ? rec.target : null;
      if ((rec.type === "characterData" && targetText && written.get(targetText) !== targetText.data) || (rec.type === "childList" && targetEl?.localName === "dd")) {
        const list = (targetEl ?? targetText?.parentElement)?.closest?.(METRICS_SEL);
        if (list) syncMetrics(list);
      }
    }
    if (rec.removedNodes?.length) {
      pruneMetrics();
      for (const el of formulas) if (!el.isConnected) formulas.delete(el);
      if (composed.rows.length && !B.isParked && [...rec.removedNodes].some(n => isEl(n) && (n.matches?.("marimo-plotly") || Boolean(n.querySelector?.("marimo-plotly"))))) compose();
    }
  };
  B.onResize = () => { stopSmooth(); floors.clear(); queuePlots(); };
  B.onPark = () => { stopPlaying?.(); stopSmooth(); if (plotFrame) cancelAnimationFrame(plotFrame); plotFrame = 0; pendingFits.clear(); };
  B.onResume = hadMutations => { if (hadMutations) syncMetrics(document.body); installAll(); refitMath(); };
  B.onLayout = () => { fitted = { key: "", height: 0 }; };
  B.onRelayout = () => queuePlots();
  if (B.ready) B.onReady();
}
