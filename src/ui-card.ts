import type { PluginToolRenderer, PluginToolRenderProps, PluginUi } from "learnharness-plugin-api";
import { Type } from "typebox";
import { Check } from "typebox/value";
import { KEPT_REVISIONS, isMarimoToolDetails, isString, type ExportFormat, type VisualizerRecord } from "./contract.ts";
import { button, element, followHostScheme, localExecutionChoice, mountMarimoFrame } from "./ui-frame.ts";
import { message, type PluginStore } from "./main.ts";

type ToolOutput = Pick<PluginToolRenderProps, "state" | "result" | "output" | "errorText">;

const DiagPayloadSchema = Type.Object({ stage: Type.Optional(Type.String()), error: Type.Optional(Type.String()) });
const FailedDraftSchema = Type.Object({ stage: Type.String({ minLength: 1 }), error: Type.String({ minLength: 1 }) });
const InputTitleSchema = Type.Object({ title: Type.String() });
const ActiveRootSchema = Type.Object({ activeElement: Type.Any() });
const FocusableSchema = Type.Object({ focus: Type.Any() });
const MatchableSchema = Type.Object({ matches: Type.Any() });

export function extractToolDiagnostic(tool: ToolOutput): string | null {
  let stage = "";
  let error = "";
  for (const value of [tool.result?.details, tool.output]) {
    if (!Check(DiagPayloadSchema, value)) continue;
    if (value.stage) stage ||= value.stage.trim().slice(0, 32);
    if (value.error) error ||= value.error.trim();
  }
  if (!error && tool.state !== "output-error" && !tool.result?.isError) return null;
  error ||= tool.errorText?.trim() || tool.result?.content.find(part => part.type === "text")?.text.trim() || "No diagnostic provided.";
  const summary = error.length > 300 ? `${error.slice(0, 299)}…` : error;
  return `${stage || "Visualizer error"}: ${summary}`;
}

/** A draft the tutor is about to fix, not something the learner has to act on. */
export function isFailedDraft(tool: ToolOutput): boolean {
  const details = tool.result?.details ?? tool.output;
  return tool.state === "output-available" && !tool.result?.isError && Check(FailedDraftSchema, details);
}

export function extractToolDetails(tool: ToolOutput, diagnostic = extractToolDiagnostic(tool)) {
  if (tool.state !== "output-available" || diagnostic) return null;
  const details = tool.result?.details ?? tool.output;
  return isMarimoToolDetails(details) ? details : null;
}

const paths = {
  code: '<path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M3 16v3a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/>',
  reload: '<path d="M3 12a9 9 0 1 1 3 6.7M3 4v8h8"/>',
  previous: '<path d="m15 5-7 7 7 7"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  maximize: '<path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/>',
  minimize: '<path d="M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6"/>',
} as const;

function setIcon(node: HTMLButtonElement, icon: keyof typeof paths) {
  node.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[icon]}</svg>`;
}

function iconButton(parent: HTMLElement, icon: keyof typeof paths, label: string, signal: AbortSignal, click: () => void) {
  const node = button(parent, "", signal, click);
  node.className = "lh-marimo-icon";
  node.title = label;
  node.setAttribute("aria-label", label);
  setIcon(node, icon);
  return node;
}

function promotePopover(el: HTMLElement): boolean {
  if (!el.showPopover) return false;
  el.setAttribute("popover", "manual");
  try { el.showPopover(); return true; }
  catch { el.removeAttribute("popover"); return false; }
}

function demotePopover(el: HTMLElement, removeAttr = false) {
  try { el.hidePopover?.(); } catch { /* host may already have detached the element */ }
  if (removeAttr) el.removeAttribute("popover");
}

const lessons = new Map<HTMLElement, (expanded: boolean) => void>();
const lessonOrder = () =>
  [...lessons.keys()].filter(card => card.isConnected)
    .sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));

function addExpandToggle(card: HTMLElement, controls: HTMLElement, signal: AbortSignal, syncLayout: (expanded: boolean) => void) {
  const doc = card.ownerDocument;
  const win = doc.defaultView!;
  let promoted = false;
  let returnFocus: { focus(opts?: FocusOptions): void; isConnected?: boolean } | undefined;
  const steps = element(controls, "div", "steps");
  const previous = iconButton(steps, "previous", "Previous lesson (Left arrow)", signal, () => step(-1));
  const place = element(steps, "span", "place");
  const next = iconButton(steps, "next", "Next lesson (Right arrow)", signal, () => step(1));

  function step(by: number) {
    const all = lessonOrder();
    const target = all[(all.indexOf(card) + by + all.length) % all.length];
    if (!target || target === card || card.dataset.expanded !== "true") return;
    returnFocus = undefined;
    setExpanded(false);
    target.scrollIntoView({ block: "nearest" });
    lessons.get(target)?.(true);
  }

  const toggle = iconButton(controls, "maximize", "Expand visualizer", signal, () => {
    setExpanded(card.dataset.expanded !== "true");
  });
  toggle.title = "Expand view (Esc to exit)";
  toggle.setAttribute("aria-pressed", "false");

  function onKey(event: KeyboardEvent) {
    if (event.defaultPrevented) return;
    if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const blocked = event.composedPath().some(node =>
        node !== toggle && node !== previous && node !== next && Check(MatchableSchema, node) &&
        node.matches('input, textarea, select, button, pre, [contenteditable="true"], [role=separator], [role="menuitem"], [role="slider"]'),
      );
      if (blocked) return;
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    if (event.key !== "Escape") return;
    event.preventDefault();
    setExpanded(false);
  }

  function onBackdrop(event: MouseEvent) {
    const path = event.composedPath();
    if (path[0] !== card && path.includes(card)) return;
    const { left, right, top, bottom } = card.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
    }
  }

  function setExpanded(expanded: boolean) {
    if (expanded === (card.dataset.expanded === "true")) return;
    if (expanded) {
      const all = lessonOrder();
      steps.hidden = all.length < 2;
      place.textContent = `${all.indexOf(card) + 1} / ${all.length}`;
      const rootNode = card.getRootNode?.();
      const active = (Check(ActiveRootSchema, rootNode) ? rootNode.activeElement : null) ?? doc.activeElement;
      returnFocus = active && active !== doc.body && Check(FocusableSchema, active) ? active : toggle;
      card.dataset.expanded = "true";
      promoted = promotePopover(card);
      win.addEventListener("keydown", onKey, { signal });
      win.addEventListener("click", onBackdrop, { capture: true, signal });
    } else {
      win.removeEventListener("keydown", onKey);
      win.removeEventListener("click", onBackdrop, true);
      if (promoted) { demotePopover(card, true); promoted = false; }
      delete card.dataset.expanded;
    }
    setIcon(toggle, expanded ? "minimize" : "maximize");
    if (expanded) element(toggle, "span", "exit-label", "Exit");
    toggle.title = expanded ? "Exit expanded view (Esc)" : "Expand view (Esc to exit)";
    toggle.setAttribute("aria-label", expanded ? "Exit expanded view" : "Expand visualizer");
    toggle.setAttribute("aria-pressed", String(expanded));
    syncLayout(expanded);
    if (expanded) toggle.focus({ preventScroll: true });
    else {
      if (!signal.aborted) (returnFocus?.isConnected === false ? toggle : returnFocus)?.focus({ preventScroll: true });
      returnFocus = undefined;
    }
  }

  lessons.set(card, setExpanded);
  signal.addEventListener("abort", () => { if (lessons.get(card) === setExpanded) lessons.delete(card); }, { once: true });
  return { exit: () => setExpanded(false), step };
}

type Notebook = Pick<VisualizerRecord, "id" | "revision" | "title" | "routeSlug" | "file">;
type HighlightUi = Pick<PluginUi, "highlightCode">;

async function decorateSource(pre: HTMLElement, text: string, ui: HighlightUi, signal: AbortSignal) {
  if (!text || text.length > 32_768) return;
  try {
    const result = await ui.highlightCode({ text, language: "python" }, { signal });
    if (signal.aborted || result.status !== "highlighted" || !result.ranges.length || result.ranges.length > 2048) return;
    const doc = pre.ownerDocument;
    const fragment = doc.createDocumentFragment();
    let last = 0;
    for (const { from, to, light, dark } of result.ranges) {
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < last || from >= to || to > text.length) return;
      if (last !== from) fragment.append(text.slice(last, from));
      const span = doc.createElement("span");
      span.textContent = text.slice(from, to);
      span.style.color = `light-dark(${light || "currentColor"}, ${dark || "currentColor"})`;
      fragment.append(span);
      last = to;
    }
    if (last < text.length) fragment.append(text.slice(last));
    const selection = doc.getSelection?.();
    if (!selection || selection.isCollapsed || !selection.containsNode(pre, true)) pre.replaceChildren(fragment);
  } catch { /* Native highlighter unavailable: keep visible source. */ }
}

const formats = [
  ["py", "Python notebook (.py)", "Marimo source · offline"],
  ["ipynb", "Jupyter notebook (.ipynb)", "Jupyter / Colab · offline"],
  ["html-wasm", "Interactive HTML (WASM)", "Runs in any browser · loads Pyodide online"],
  ["html-static", "Static Snapshot (.html)", "Read-only study sheet"],
] as const;

function addExportMenu(controls: HTMLElement, feedback: HTMLElement, store: PluginStore, signal: AbortSignal, active: () => Notebook) {
  const win = controls.ownerDocument.defaultView!;
  const wrap = element(controls, "div", "export-wrap");
  const download = iconButton(wrap, "download", "Download notebook", signal, () => (menu.hidden ? open() : close()));
  download.setAttribute("aria-haspopup", "menu");
  download.setAttribute("aria-expanded", "false");
  const menu = element(wrap, "div", "export-menu");
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Download notebook");
  let promoted = false;
  menu.hidden = true;
  const items = formats.map(([format, title, hint]) => {
    const item = button(menu, title, signal, () => { if (!item.disabled && !menu.hidden) void save(format, title); });
    item.className = "lh-marimo-export-item";
    item.setAttribute("role", "menuitem");
    item.tabIndex = -1;
    element(item, "small", "muted", hint);
    return item;
  });

  store.subscribe(signal, ({ loaded, settings }) => {
    formats.forEach(([format], i) => {
      if (!format.startsWith("html-")) return;
      const item = items[i]!;
      item.disabled = !loaded || !settings.trustLocalPython;
      item.title = item.disabled ? "Allow local Python in settings to export HTML." : "";
    });
  });

  async function save(format: ExportFormat, title: string) {
    close();
    download.disabled = true;
    feedback.dataset.busy = "true";
    feedback.textContent = `Exporting ${title}…`;
    try {
      const { id, revision } = active();
      const result = await store.exportVisualizer(id, format, signal, revision);
      if (signal.aborted) return;
      if (result.format !== format) throw new Error("The returned export does not match this format.");
      const link = controls.ownerDocument.createElement("a");
      link.href = URL.createObjectURL(new Blob([result.content], { type: result.mimeType }));
      link.download = result.filename;
      try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(link.href), 0); }
      feedback.textContent = "";
    } catch (cause) {
      if (!signal.aborted) feedback.textContent = message(cause);
    } finally {
      delete feedback.dataset.busy;
      download.disabled = false;
    }
  }

  let session: AbortController | undefined;
  function close() {
    session?.abort();
    session = undefined;
    if (promoted) { demotePopover(menu); promoted = false; }
    menu.hidden = true;
    download.setAttribute("aria-expanded", "false");
  }
  function open(last = false) {
    if (!menu.hidden || download.disabled) return;
    menu.hidden = false;
    download.setAttribute("aria-expanded", "true");
    menu.style.maxHeight = menu.style.top = menu.style.left = "";
    promoted = promotePopover(menu);
    if (promoted) {
      const rect = download.getBoundingClientRect();
      const below = win.innerHeight - rect.bottom;
      const above = below < menu.offsetHeight + 12 && rect.top > below;
      menu.style.maxHeight = `${Math.max(0, (above ? rect.top : below) - 12)}px`;
      menu.style.top = `${above ? rect.top - menu.offsetHeight - 4 : rect.bottom + 4}px`;
      menu.style.left = `${Math.max(6, rect.right - menu.offsetWidth)}px`;
    }
    session = new AbortController();
    const opts = { signal: session.signal, capture: true };
    win.addEventListener("click", event => { if (!event.composedPath().includes(wrap)) close(); }, opts);
    win.addEventListener("blur", close, { signal: session.signal });
    win.addEventListener("resize", close, opts);
    win.addEventListener("scroll", event => { if (!event.composedPath().includes(menu)) close(); }, opts);
    items.filter(item => !item.disabled).at(last ? -1 : 0)?.focus({ preventScroll: true });
  }

  wrap.addEventListener("keydown", event => {
    const { key } = event;
    if (!menu.hidden && key === "Escape") { event.preventDefault(); close(); download.focus(); return; }
    if (key === "Tab") { close(); return; }
    if (key === "ArrowDown" || key === "ArrowUp" || (!menu.hidden && (key === "Home" || key === "End"))) {
      event.preventDefault();
      if (menu.hidden) { open(key === "ArrowUp"); return; }
      const enabled = items.filter(item => !item.disabled);
      const index = enabled.findIndex(item => item === event.target);
      const next = key === "Home" ? 0 : key === "End" ? -1 : (index + (key === "ArrowUp" ? -1 : 1)) % enabled.length;
      enabled.at(next)?.focus({ preventScroll: true });
    }
  }, { signal });
  signal.addEventListener("abort", close, { once: true });
}

let drawerId = 0;

function mountNotebook(
  body: HTMLElement,
  bar: HTMLElement,
  dot: HTMLElement,
  store: PluginStore,
  signal: AbortSignal,
  record: Notebook,
  ui?: HighlightUi,
  openSettings?: () => void,
  shouldPark?: () => boolean,
) {
  const controls = element(bar, "div", "controls");
  const feedback = element(body, "div", "error");
  feedback.setAttribute("role", "status");
  const drawer = element(body, "section", "drawer");
  followHostScheme(drawer, signal);
  drawer.id = `lh-marimo-source-${++drawerId}`;
  drawer.hidden = true;
  drawer.setAttribute("aria-label", "Python source");
  const header = element(drawer, "header", "source-bar");
  element(header, "strong", "caption", "Python source");
  const code = element(drawer, "pre", "source");
  code.tabIndex = 0;
  code.setAttribute("aria-label", "Notebook source code");
  const editor = element(drawer, "textarea", "source-editor");
  editor.setAttribute("aria-label", "Edit Python source");
  editor.spellcheck = false;
  editor.wrap = "off";
  const error = element(drawer, "div", "source-error");
  error.setAttribute("role", "alert");
  const badge = element(controls, "span", "fork-badge", "Edited");
  const restore = button(controls, "Reset", signal, resetSource);
  restore.title = "Return to the tutor’s original notebook";

  let fork: (Notebook & { code: string }) | undefined;
  let original: string | undefined;
  let editing = false, hasDraft = false;
  let read: AbortController | undefined;

  async function readRevision(request: AbortSignal) {
    const result = await store.getSource(record.id, request, record.revision);
    if (result.id !== record.id || result.revision !== record.revision || result.file !== record.file ||
        result.routeSlug !== record.routeSlug || !isString(result.code)) {
      throw new Error("The returned source does not match this notebook revision.");
    }
    return result;
  }

  const edit = button(header, "Edit & Run", signal, () => {
    if (edit.hidden || original === undefined) return;
    if (!hasDraft) editor.value = original;
    hasDraft = editing = true;
    read?.abort();
    syncEditor();
    editor.focus();
  });
  const run = button(header, "Run", signal, runDraft);
  run.title = "Run (Ctrl+Enter or Cmd+Enter)";
  run.setAttribute("aria-keyshortcuts", "Control+Enter Meta+Enter");
  const undo = button(header, "Reset", signal, resetSource);
  const view = button(header, "View", signal, () => { editing = false; syncEditor(); showSource(); code.focus(); });

  function syncEditor() {
    const trusted = store.state.loaded && store.state.settings.trustLocalPython;
    if (!trusted) editing = false;
    badge.hidden = restore.hidden = !fork;
    edit.hidden = editing || !trusted || original === undefined;
    run.hidden = view.hidden = editor.hidden = error.hidden = !editing;
    undo.hidden = !editing || (!fork && editor.value === original);
    code.hidden = editing;
    drawer.dataset.editing = String(editing);
  }

  editor.addEventListener("input", () => { error.textContent = ""; syncEditor(); }, { signal });
  editor.addEventListener("keydown", event => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault();
      void runDraft();
    }
  }, { signal });

  async function runDraft() {
    if (!editing || run.disabled) return;
    run.disabled = undo.disabled = restore.disabled = true;
    run.textContent = "Running…";
    error.textContent = "";
    const text = editor.value;
    try {
      const forkInput = fork
        ? { id: record.id, expectedRevision: record.revision, code: text, forkId: fork.id, expectedForkRevision: fork.revision }
        : { id: record.id, expectedRevision: record.revision, code: text };
      const result = await store.runLearnerFork(forkInput, signal);
      if (signal.aborted) return;
      if (!result.ok) {
        error.textContent = result.error || "Could not run this notebook.";
        return;
      }
      fork = { id: result.visualizerId, revision: result.revision, routeSlug: result.routeSlug, file: result.file, title: record.title, code: text };
      frame = mountFrame();
      showSource();
    } catch (reason) {
      if (!signal.aborted) error.textContent = message(reason);
    } finally {
      run.disabled = undo.disabled = restore.disabled = false;
      run.textContent = "Run";
      syncEditor();
    }
  }

  function resetSource() {
    if (original === undefined || run.disabled) return;
    editor.value = original;
    error.textContent = "";
    if (fork) { fork = undefined; frame = mountFrame(); showSource(); }
    syncEditor();
  }

  function showSource() {
    if (drawer.hidden || original === undefined) return;
    read?.abort();
    read = new AbortController();
    const text = fork?.code ?? original;
    code.textContent = text;
    copy.disabled = false;
    if (ui && !editing) void decorateSource(code, text, ui, read.signal);
  }

  let reset: ReturnType<typeof setTimeout> | undefined;
  const copy = button(header, "Copy", signal, async () => {
    const current = read;
    if (original === undefined) return;
    let label = "Copied";
    try { await body.ownerDocument.defaultView!.navigator.clipboard.writeText(editing ? editor.value : fork?.code ?? original); }
    catch { label = "Copy failed"; }
    if (signal.aborted || current !== read) return;
    copy.textContent = label;
    clearTimeout(reset);
    reset = setTimeout(() => { copy.textContent = "Copy"; }, 1500);
  });
  button(header, "Close", signal, () => { closeSource(); source.focus(); });

  function closeSource() {
    read?.abort();
    read = undefined;
    if (!hasDraft) original = undefined;
    editing = false;
    syncEditor();
    clearTimeout(reset);
    copy.textContent = "Copy";
    drawer.hidden = true;
    code.setAttribute("aria-busy", "false");
    code.textContent = "";
    source.setAttribute("aria-expanded", "false");
  }

  signal.addEventListener("abort", () => expand.exit(), { once: true });
  let frameController: AbortController;
  function mountFrame() {
    frameController?.abort();
    frameController = new AbortController();
    const mounted = mountMarimoFrame(body, {
      routeSlug: (fork ?? record).routeSlug,
      title: record.title,
      store,
      signal: AbortSignal.any([signal, frameController.signal]),
      openSettings,
      shouldPark,
      onEscape: () => expand.exit(),
      onStep: by => expand.step(by),
      onState(state) { dot.dataset.state = state; dot.title = `Notebook: ${state}`; },
    });
    mounted.syncLayout(body.dataset.expanded === "true");
    return mounted;
  }

  let frame = mountFrame();
  const source = iconButton(controls, "code", "View Python Source", signal, async () => {
    if (!drawer.hidden || source.hidden) { closeSource(); return; }
    drawer.hidden = false;
    source.setAttribute("aria-expanded", "true");
    code.focus();
    if (original !== undefined) { showSource(); return; }
    copy.disabled = true;
    code.setAttribute("aria-busy", "true");
    code.textContent = "Loading Python source…";
    read = new AbortController();
    const request = AbortSignal.any([signal, read.signal]);
    try {
      const result = await readRevision(request);
      if (request.aborted) return;
      original = result.code;
      code.setAttribute("aria-busy", "false");
      showSource();
      syncEditor();
    } catch (cause) {
      if (!request.aborted) code.textContent = message(cause);
    } finally { if (!request.aborted) code.setAttribute("aria-busy", "false"); }
  });

  drawer.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); closeSource(); source.focus(); }
  }, { signal });
  source.setAttribute("aria-controls", drawer.id);
  source.setAttribute("aria-expanded", "false");
  element(source, "span", "source-label", "Source");
  const reload = iconButton(controls, "reload", "Reset all controls", signal, () => frame.reload());

  store.subscribe(signal, ({ settings, loaded }) => {
    reload.hidden = !loaded || !settings.trustLocalPython;
    source.hidden = !settings.includeCode;
    if (source.hidden && !drawer.hidden) closeSource();
    syncEditor();
  });

  addExportMenu(controls, feedback, store, signal, () => fork ?? record);
  const expand = addExpandToggle(body, controls, signal, expanded => frame.syncLayout(expanded));
  signal.addEventListener("abort", () => { closeSource(); controls.remove(); feedback.remove(); drawer.remove(); }, { once: true });
}

type RestoreStatus =
  | { kind: "idle" }
  | { kind: "running"; controller: AbortController }
  | { kind: "failed"; error: string }
  | { kind: "deleted" };

export function toolRenderer(toolName: string, store: PluginStore, ui?: HighlightUi, openSettings?: () => void): PluginToolRenderer {
  return { toolName, mount(container, tool) {
    if (tool.signal.aborted) return;
    const root = element(container, "section", "card");
    const bar = element(root, "header", "bar");
    const dot = element(bar, "span", "dot");
    dot.setAttribute("aria-hidden", "true");
    const title = element(bar, "strong", "title");
    const diagnostic = extractToolDiagnostic(tool);
    const details = extractToolDetails(tool, diagnostic);
    let active: AbortController | undefined;

    if (!details) {
      if (Check(InputTitleSchema, tool.input)) title.textContent = tool.input.title;
      if (diagnostic && isFailedDraft(tool)) {
        dot.dataset.state = "idle";
        const more = element(root, "details", "draft");
        element(more, "summary", "muted", "A first draft that did not pass its checks. The tutor can fix it.");
        element(more, "pre", "diagnostic", diagnostic);
        tool.signal.addEventListener("abort", () => root.remove(), { once: true });
        return;
      }
      const busy = !diagnostic && (tool.state === "input-streaming" || tool.state === "input-available");
      dot.dataset.state = diagnostic ? "error" : busy ? "loading" : "idle";
      const status = element(root, "div", "notice", diagnostic ?? (busy ?
        "Validating Python & building interactive visualizer…" : "No notebook details were returned."));
      status.setAttribute("role", "status");
      if (busy) element(status, "div", "shimmer");
      if (diagnostic) {
        localExecutionChoice(root, store, tool.signal, openSettings);
        const error = element(root, "div", "error");
        error.setAttribute("role", "status");
        const retry = button(root, "Retry", tool.signal, () => void store.resync());
        store.subscribe(tool.signal, state => {
          error.textContent = state.error ? `Couldn't refresh settings: ${state.error}` : "";
          retry.hidden = !state.error;
        });
      }
      tool.signal.addEventListener("abort", () => root.remove(), { once: true });
      return;
    }

    const info = details;
    let revision: number | undefined;
    let restore: RestoreStatus = { kind: "idle" };
    let trustController: AbortController | undefined;
    let trustBox: HTMLElement | undefined;
    let retryButton: HTMLButtonElement | undefined;
    const missing = element(root, "div", "notice", "This visualizer was deleted.");
    missing.setAttribute("role", "status");

    const cancelRestore = () => { if (restore.kind === "running") restore.controller.abort(); };
    const clearTrustBox = () => { trustController?.abort(); trustController = undefined; trustBox?.remove(); trustBox = undefined; };
    const clearRetry = () => { retryButton?.remove(); retryButton = undefined; };
    const clearMissingControls = () => { clearTrustBox(); clearRetry(); };
    const unmountActive = () => { active?.abort(); active = undefined; revision = undefined; };
    const ensureMounted = (record: Notebook) => {
      missing.hidden = true;
      if (revision === record.revision) return;
      active?.abort();
      active = new AbortController();
      revision = record.revision;
      mountNotebook(root, bar, dot, store, AbortSignal.any([tool.signal, active.signal]), record, ui, openSettings,
        () => tool.signal.aborted && !store.disposed);
    };

    function showDeleted() {
      cancelRestore();
      restore = { kind: "deleted" };
      clearMissingControls();
      unmountActive();
      missing.textContent = "This visualizer was deleted.";
      missing.hidden = false;
      dot.dataset.state = "idle";
      dot.title = "";
    }

    function startRestore() {
      if (restore.kind === "running") return;
      clearMissingControls();
      const controller = new AbortController();
      restore = { kind: "running", controller };
      const request = AbortSignal.any([tool.signal, controller.signal]);
      missing.textContent = "Restoring visualizer from chat…";
      missing.hidden = false;
      dot.dataset.state = "loading";
      dot.title = "Restoring visualizer from chat";
      void store.restoreVisualizer({
        id: info.visualizerId,
        revision: info.revision,
        sessionId: info.sessionId || undefined,
      }, request).then(outcome => {
        if (request.aborted) return;
        if (outcome.status === "restored") restore = { kind: "idle" };
        else showDeleted();
      }, reason => {
        if (request.aborted) return;
        restore = { kind: "failed", error: message(reason) };
        syncCard(store.state);
      });
    }

    function syncCard(state: typeof store.state) {
      const saved = state.visualizers.find(item => item.id === info.visualizerId);
      if (restore.kind === "deleted" && !saved) return;
      const record = saved && saved.revision - info.revision >= KEPT_REVISIONS ? saved : { ...info, id: info.visualizerId };
      title.textContent = title.title = record.title;
      if (saved) {
        cancelRestore();
        restore = { kind: "idle" };
        clearMissingControls();
        ensureMounted(record);
        return;
      }
      if (state.deletedIds.includes(info.visualizerId)) { showDeleted(); return; }
      if (!(state.loaded && !state.loading && !state.error)) { ensureMounted(record); return; }

      unmountActive();
      if (!state.settings.trustLocalPython) {
        cancelRestore();
        restore = { kind: "idle" };
        clearRetry();
        missing.textContent = "This visualizer isn’t stored on this device yet. Allow local Python below to restore and run it from this chat.";
        missing.hidden = false;
        dot.dataset.state = "idle";
        dot.title = "";
        if (!trustBox) {
          trustController = new AbortController();
          trustBox = element(root, "div", "missing-trust");
          localExecutionChoice(trustBox, store, AbortSignal.any([tool.signal, trustController.signal]), openSettings);
        }
        return;
      }
      if (restore.kind === "failed") {
        clearTrustBox();
        missing.textContent = `Could not restore this visualizer from chat: ${restore.error}`;
        missing.hidden = false;
        dot.dataset.state = "error";
        dot.title = "Restore failed";
        retryButton ??= button(root, "Retry", tool.signal, () => { restore = { kind: "idle" }; syncCard(store.state); });
        return;
      }
      startRestore();
    }

    store.subscribe(tool.signal, syncCard);
    tool.signal.addEventListener("abort", () => { cancelRestore(); clearMissingControls(); active?.abort(); root.remove(); }, { once: true });
  } };
}
