// Browser frontend entrypoint, reactive plugin state store, and settings view.
import type { PluginFrontendContext, PluginNotification, PluginSettingsRow, PluginUi } from "learnharness-plugin-api";
import {
  DEFAULT_SETTINGS, RPC_OPS, TOOL_NAMES, TOPICS, errorMessage, isThemeMode, normalizePackageList, parsePluginEvent,
  type ExportFormat, type ExportResult, type LearnerForkResult, type PluginSettings,
  type PluginStateSnapshot, type RestoreVisualizerResult, type RevisionSource,
  type RuntimeStatus, type SettingsPatch,
} from "./contract.ts";
import { toolRenderer } from "./ui-card.ts";
import { button, dropParked, element } from "./ui-frame.ts";

export type { SettingsPatch };
export const message = errorMessage;

export interface UiState extends PluginStateSnapshot {
  deletedIds: string[];
  loaded: boolean;
  loading: boolean;
  error: string | null;
}

export function initialState(): UiState {
  return {
    settings: DEFAULT_SETTINGS,
    visualizers: [],
    deletedIds: [],
    loaded: false,
    loading: true,
    error: null,
    runtime: {
      phase: "idle", port: null, baseUrl: null, venvReady: false,
      marimoVersion: null, installedPackages: [], progressMessage: null, error: null,
    },
  };
}

type Notice = Pick<PluginNotification, "topic" | "data">;

export function reduceNotification(state: UiState, { topic, data }: Notice): UiState {
  const event = parsePluginEvent(topic, data);
  if (!event) return state;
  switch (event.topic) {
    case TOPICS.runtimeStatus:
      return { ...state, runtime: event.data };
    case TOPICS.settingsChanged:
      return event.data.revision > state.settings.revision ? { ...state, settings: event.data } : state;
    case TOPICS.visualizerCreated:
    case TOPICS.visualizerUpdated: {
      const record = event.data;
      const previous = state.visualizers.find(item => item.id === record.id);
      const deletedIds = state.deletedIds.includes(record.id) ? state.deletedIds.filter(id => id !== record.id) : state.deletedIds;
      if (previous && previous.revision >= record.revision) {
        return deletedIds === state.deletedIds ? state : { ...state, deletedIds };
      }
      return { ...state, deletedIds, visualizers: [record, ...state.visualizers.filter(item => item !== previous)] };
    }
    case TOPICS.visualizerDeleted: {
      const { id } = event.data;
      const deletedIds = state.deletedIds.includes(id) ? state.deletedIds : [...state.deletedIds, id];
      return { ...state, deletedIds, visualizers: state.visualizers.filter(item => item.id !== id) };
    }
  }
}

export function hydrate(state: UiState, snapshot: PluginStateSnapshot, pending: Notice[]): UiState {
  return pending.reduce<UiState>(reduceNotification, {
    ...state, ...snapshot, deletedIds: snapshot.deletedIds ?? [], loaded: true, loading: false, error: null,
  });
}

export function runtimeLabel(runtime: RuntimeStatus): string {
  switch (runtime.phase) {
    case "ready":
      return `Ready on 127.0.0.1:${runtime.port}`;
    case "idle":
    case "bootstrapping":
    case "starting":
    case "error":
      return runtime.phase.charAt(0).toUpperCase() + runtime.phase.slice(1);
  }
}

type Bridge = Pick<PluginFrontendContext, "call" | "signal" | "onNotification" | "onResync">;
type Listener = (state: UiState) => void;

export class PluginStore {
  private current = initialState();
  private listeners = new Set<Listener>();
  private pending: Notice[] | undefined;
  private starting: Promise<RuntimeStatus> | undefined;

  constructor(private ctx: Bridge) {
    if (ctx.signal.aborted) return;
    const off = ctx.onNotification(event => this.receive(event));
    const stop = ctx.onResync(() => void this.resync());
    ctx.signal.addEventListener("abort", () => { off(); stop(); this.listeners.clear(); this.pending = undefined; }, { once: true });
    void this.resync();
  }

  get state() { return this.current; }
  get disposed() { return this.ctx.signal.aborted; }

  subscribe(signal: AbortSignal, listener: Listener) {
    if (signal.aborted || this.ctx.signal.aborted) return;
    this.listeners.add(listener);
    signal.addEventListener("abort", () => this.listeners.delete(listener), { once: true });
    listener(this.current);
  }

  private publish(state: UiState) {
    if (this.ctx.signal.aborted || state === this.current) return;
    this.current = state;
    for (const listener of this.listeners) {
      if (state !== this.current) break;
      listener(state);
    }
  }

  private receive(event: Notice) {
    if (this.ctx.signal.aborted) return;
    this.pending?.push(event);
    this.publish(reduceNotification(this.current, event));
  }

  async resync() {
    if (this.ctx.signal.aborted) return;
    const pending: Notice[] = [];
    this.pending = pending;
    this.publish({ ...this.current, loading: true, error: null });
    try {
      const snapshot = await this.ctx.call<PluginStateSnapshot>(RPC_OPS.getState);
      if (this.pending === pending) this.publish(hydrate(this.current, snapshot, pending));
    } catch (cause) {
      if (this.pending === pending) this.publish({ ...this.current, loading: false, error: message(cause) });
    } finally {
      if (this.pending === pending) this.pending = undefined;
    }
  }

  private async request<T, I = undefined>(op: string, input?: I, signal?: AbortSignal) {
    this.ctx.signal.throwIfAborted();
    signal?.throwIfAborted();
    const value = await this.ctx.call<T>(op, input);
    this.ctx.signal.throwIfAborted();
    signal?.throwIfAborted();
    return value;
  }

  ensureReady() {
    if (!this.starting) {
      const before = this.current.runtime;
      this.starting = this.request<RuntimeStatus>(RPC_OPS.ensureReady).then(runtime => {
        if (this.current.runtime === before) this.receive({ topic: TOPICS.runtimeStatus, data: runtime });
        return runtime;
      }).finally(() => { this.starting = undefined; });
    }
    return this.starting;
  }

  getSource(id: string, signal?: AbortSignal, expectedRevision?: number) {
    return this.request<RevisionSource, { id: string; expectedRevision?: number | undefined }>(RPC_OPS.getSource, { id, expectedRevision }, signal);
  }
  runLearnerFork(input: { id: string; expectedRevision: number; code: string; forkId?: string | undefined; expectedForkRevision?: number | undefined }, signal?: AbortSignal) {
    return this.request<LearnerForkResult, typeof input>(RPC_OPS.runLearnerFork, input, signal);
  }
  exportVisualizer(id: string, format: ExportFormat, signal?: AbortSignal, expectedRevision?: number) {
    return this.request<ExportResult, { id: string; format: ExportFormat; expectedRevision?: number | undefined }>(RPC_OPS.exportVisualizer, { id, format, expectedRevision }, signal);
  }
  async restoreVisualizer(input: { id: string; revision: number; sessionId?: string | undefined }, signal?: AbortSignal) {
    const result = await this.request<RestoreVisualizerResult, typeof input>(RPC_OPS.restoreVisualizer, input, signal);
    switch (result.status) {
      case "restored": this.receive({ topic: TOPICS.visualizerCreated, data: result.record }); break;
      case "deleted": this.receive({ topic: TOPICS.visualizerDeleted, data: { id: input.id } }); break;
      case "not-found": break;
    }
    return result;
  }
  deleteVisualizer(id: string, expectedRevision: number, signal?: AbortSignal) {
    return this.request<{ errors: number }, { id: string; expectedRevision: number }>(RPC_OPS.deleteVisualizer, { id, expectedRevision }, signal);
  }
  pruneRevisions(signal?: AbortSignal) {
    return this.request<{ removed: number; retained: number; errors: number }>(RPC_OPS.pruneRevisions, undefined, signal);
  }
  async updateSettings(patch: SettingsPatch, signal?: AbortSignal) {
    const data = await this.request<PluginSettings, { patch: SettingsPatch }>(RPC_OPS.updateSettings, { patch }, signal);
    this.receive({ topic: TOPICS.settingsChanged, data });
  }
  installPackages(packages: string[], signal?: AbortSignal) {
    return this.request<RuntimeStatus, { packages: string[] }>(RPC_OPS.installPackages, { packages }, signal);
  }
  discardStagedPackages(signal?: AbortSignal) { return this.request<RuntimeStatus>(RPC_OPS.discardStagedPackages, undefined, signal); }
  restart(signal?: AbortSignal) { return this.request<RuntimeStatus>(RPC_OPS.restart, undefined, signal); }
}

export function renderSettings(container: HTMLElement, signal: AbortSignal, store: PluginStore, ui: PluginUi) {
  if (signal.aborted) return;
  const root = element(container, "div", "settings");
  const loadError = element(root, "div", "error");
  loadError.setAttribute("role", "status");
  const retry = button(root, "Retry", signal, () => void store.resync());
  retry.hidden = true;

  const isInteractive = (state: UiState) => state.loaded && !state.loading && !state.error;
  const save = async (patch: SettingsPatch) => { if (!signal.aborted) await store.updateSettings(patch, signal); };
  const parseNames = (value: string) => normalizePackageList(value.split(",").map(v => v.trim()).filter(Boolean));

  const buildRows = (state: UiState): PluginSettingsRow[] => {
    const disabled = !isInteractive(state);
    return [
      { key: "trustLocalPython", type: "toggle", label: "Trust local Python execution",
        description: "Off by default. Validation and live notebooks can read or change your files, use the network and start processes. Turning this off stops all live notebooks.",
        value: state.settings.trustLocalPython, disabled, onChange: value => save({ trustLocalPython: value }) },
      { key: "allowedExtraPackages", type: "text", label: "Approved extra Python packages",
        description: "Up to eight comma-separated names. Installers run with your permissions. Revoking a staged name discards the entire pending batch, not the active environment.",
        value: state.settings.allowedExtraPackages.join(", "), disabled,
        validate: value => { try { parseNames(value); return undefined; } catch (cause) { return message(cause); } },
        onChange: value => save({ allowedExtraPackages: parseNames(value) }) },
      { key: "themeMode", type: "dropdown", label: "Appearance",
        description: "Follow LearnHarness appearance or lock interactive notebooks to light or dark mode.",
        value: state.settings.themeMode, disabled,
        options: [{ value: "auto", label: "Auto" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }],
        onChange: value => (isThemeMode(value) ? save({ themeMode: value }) : undefined) },
      { key: "preferOverDemo", type: "toggle", label: "Prefer Marimo over built-in HTML demos",
        description: "Steer teaching and practice agents to use reactive Python visualizers instead of HTML demos.",
        value: state.settings.preferOverDemo, disabled, onChange: checked => save({ preferOverDemo: checked }) },
      { key: "includeCode", type: "toggle", label: "Show Python source drawer",
        description: "Show source on chat cards. If a server is running, its own source setting changes only after restart.",
        value: state.settings.includeCode, disabled, onChange: checked => save({ includeCode: checked }) },
      { key: "sessionTtlSeconds", type: "dropdown", label: "Keep lessons live after leaving a chat",
        description: "Coming back within this time restores a lesson instantly, with its controls where you left them. Applies fully at next server start.",
        value: String(state.settings.sessionTtlSeconds), disabled,
        options: [1, 2, 5, 10].map(m => ({ label: `${m} minute${m === 1 ? "" : "s"}`, value: String(m * 60) })),
        onChange: value => save({ sessionTtlSeconds: Number(value) }) },
    ];
  };

  const settingsRows = ui.mountSettingsRows(element(root, "div", "settings-rows"), { rows: buildRows(store.state) }, { signal });
  const runtime = element(root, "div", "runtime");
  const header = element(runtime, "div", "health");
  const labelWrap = element(header, "div", "info");
  element(labelWrap, "div", "runtime-label", "Python runtime");
  const version = element(labelWrap, "div", "muted");
  const badge = ui.mountBadge(element(header, "div", "slot"), { text: runtimeLabel(store.state.runtime) }, { signal });
  let busy = false;
  const restart = ui.mountButton(element(header, "div", "slot"), {
    label: "Restart", size: "sm", variant: "outline", onClick: () => void runtimeAction("restart"),
  }, { signal });
  const progress = element(runtime, "div", "muted");
  progress.setAttribute("role", "status");
  const actionError = element(runtime, "div", "error");
  actionError.setAttribute("role", "alert");
  const notice = element(runtime, "div", "muted");
  notice.setAttribute("role", "status");
  const discard = button(runtime, "Discard staged packages", signal, () => void runtimeAction("discard"));

  const updateRuntimeActions = (state: UiState) => {
    const blocked = busy || !isInteractive(state);
    const pending = !!state.runtime.pendingPackages?.length;
    restart.update({ disabled: blocked || !state.settings.trustLocalPython, label: state.runtime.phase === "error" && !pending ? "Retry" : "Restart" });
    discard.hidden = !pending;
    discard.disabled = blocked || !pending;
  };

  async function runtimeAction(which: "restart" | "discard") {
    const state = store.state;
    if (signal.aborted || busy || !isInteractive(state)) return;
    if (which === "discard" ? !state.runtime.pendingPackages?.length : !state.settings.trustLocalPython) return;
    busy = true; actionError.textContent = ""; updateRuntimeActions(state);
    try {
      if (which === "discard") await store.discardStagedPackages(signal);
      else if (state.runtime.phase === "error" && !state.runtime.pendingPackages?.length) await store.ensureReady();
      else await store.restart(signal);
    } catch (cause) {
      if (!signal.aborted) actionError.textContent = message(cause);
    } finally {
      busy = false;
      if (!signal.aborted) updateRuntimeActions(store.state);
    }
  }

  const pkgWrap = element(runtime, "div", "runtime-packages");
  let packagesExpanded = false, installed: string[] = [];
  const renderPackages = (host: HTMLElement) => {
    const list = element(host, "div", "packages");
    for (const name of installed) element(list, "span", "chip", name);
    return () => list.remove();
  };
  const pkgDisclosure = ui.mountDisclosure(pkgWrap, {
    label: "0 installed packages", expanded: false, content: renderPackages,
    onChange(next) { packagesExpanded = next; pkgDisclosure.update({ expanded: packagesExpanded }); },
  }, { signal });
  pkgWrap.hidden = true;

  const maintenance = element(root, "details", "maintenance");
  element(maintenance, "summary", "label", "Notebook maintenance");
  element(maintenance, "p", "muted", "Download a copy first. Turn off local Python to stop all kernels before maintenance.");
  const choose = element(maintenance, "select", "notebook-select");
  choose.setAttribute("aria-label", "Saved notebook to delete");
  const status = element(maintenance, "p", "muted");
  status.setAttribute("role", "status");
  let armed = "", changing = false, signature = "";
  const reset = () => {
    armed = ""; remove.textContent = "Delete…"; prune.textContent = "Keep last five revisions per notebook…"; status.textContent = "";
  };
  const canMaintain = (state: UiState) => !changing && isInteractive(state) && !state.settings.trustLocalPython && state.runtime.phase === "idle";

  async function perform(kind: "prune" | "delete") {
    const state = store.state;
    if (signal.aborted || !canMaintain(state)) return;
    const item = state.visualizers.find(v => v.id === choose.value);
    if (kind === "delete" && !item) return;
    const key = kind === "prune" ? "prune" : `${item!.id}/${item!.revision}`;
    if (armed !== key) {
      reset(); armed = key;
      status.textContent = kind === "prune"
        ? "Remove older revisions for all notebooks? Those older downloads will no longer work."
        : `Permanently remove “${item!.title}” and its revisions? This cannot be undone.`;
      (kind === "prune" ? prune : remove).textContent = "Confirm permanent removal";
      return;
    }
    reset(); changing = true; draw(state);
    try {
      if (kind === "prune") {
        const r = await store.pruneRevisions(signal);
        status.textContent = `Removed ${r.removed}; retained ${r.retained}; errors ${r.errors}.`;
      } else {
        const r = await store.deleteVisualizer(item!.id, item!.revision, signal);
        status.textContent = r.errors ? `Removed from the library; ${r.errors} file(s) could not be unlinked.` : "Notebook removed.";
      }
    } catch (cause) {
      if (!signal.aborted) status.textContent = message(cause);
    } finally {
      changing = false;
      if (!signal.aborted) draw(store.state);
    }
  }

  const remove = button(maintenance, "Delete…", signal, () => void perform("delete"));
  const prune = button(maintenance, "Keep last five revisions per notebook…", signal, () => void perform("prune"));
  choose.addEventListener("change", reset, { signal });
  maintenance.addEventListener("toggle", () => { if (!maintenance.open) reset(); }, { signal });

  function draw(state: UiState) {
    const key = JSON.stringify(state.visualizers.map(v => [v.id, v.revision]));
    if (key !== signature) {
      const selected = choose.value;
      signature = key; choose.replaceChildren(); reset();
      for (const v of state.visualizers) element(choose, "option", "item", `${v.title} · r${v.revision} · ${v.id.slice(-6)}`).value = v.id;
      if (state.visualizers.some(v => v.id === selected)) choose.value = selected;
    }
    prune.disabled = choose.disabled = !canMaintain(state);
    remove.disabled = prune.disabled || !choose.value;
    if (prune.disabled && armed) reset();
  }

  store.subscribe(signal, state => {
    draw(state);
    retry.hidden = !state.error;
    loadError.textContent = state.error;
    settingsRows.update({ rows: buildRows(state) });
    const current = state.runtime;
    badge.update({ text: runtimeLabel(current) });
    updateRuntimeActions(state);
    const envKind = current.packageManager === "pip" ? "Local Python (pip)" : current.packageManager === "uv" ? "Local uv" : "Local Python";
    version.textContent = current.marimoVersion
      ? `${envKind} environment · marimo ${current.marimoVersion}`
      : "Local Python environment (uses uv if available, otherwise Python + pip)";
    progress.textContent = current.error || current.progressMessage || "";
    notice.textContent = [
      current.restartRequired ? "Restart required to apply saved session retention or source settings." : "",
      current.pendingPackages?.length ? `Staged: ${current.pendingPackages.join(", ")}. Restart to activate, or discard to keep the current environment.` : "",
      current.restartRequired || current.pendingPackages?.length ? "Restart stops live sessions." : "",
    ].filter(Boolean).join(" ");
    progress.classList.toggle("lh-marimo-error", !!current.error);
    const next = current.installedPackages;
    if (installed.length !== next.length || next.some((name, index) => name !== installed[index])) {
      installed = [...next];
      pkgWrap.hidden = installed.length === 0;
      pkgDisclosure.update({
        label: `${installed.length} installed package${installed.length === 1 ? "" : "s"}`,
        expanded: packagesExpanded && installed.length > 0,
        content: renderPackages,
      });
    }
  });
  signal.addEventListener("abort", () => root.remove(), { once: true });
}

export function activate(ctx: PluginFrontendContext) {
  if (ctx.signal.aborted) return;
  const store = new PluginStore(ctx);
  const openSettings = ctx.app?.openSettings ? () => ctx.app?.openSettings?.() : undefined;
  ctx.signal.addEventListener("abort", dropParked, { once: true });
  for (const name of [TOOL_NAMES.visualize, TOOL_NAMES.update]) {
    ctx.registerToolRenderer(toolRenderer(name, store, ctx.ui, openSettings));
  }
  ctx.registerSettings((container, signal) => renderSettings(container, signal, store, ctx.ui));
}
