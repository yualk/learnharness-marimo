import type { PluginFrontendContext, PluginNotification } from "learnharness-plugin-api";
import { DEFAULT_SETTINGS, RPC_OPS, TOPICS, type PluginSettings, type PluginStateSnapshot,
  type RuntimeStatus, type VisualizerRecord, type RevisionSource, type ExportFormat,
  type ExportResult, type LearnerForkResult, type RestoreVisualizerResult } from "./contract.ts";

export interface UiState extends PluginStateSnapshot {
  deletedIds: string[];
  loaded: boolean;
  loading: boolean;
  error: string | null;
}

export function initialState(): UiState {
  return {
    settings: DEFAULT_SETTINGS, visualizers: [], deletedIds: [], loaded: false, loading: true, error: null,
    runtime: { phase: "idle", port: null, baseUrl: null, venvReady: false, marimoVersion: null,
      installedPackages: [], progressMessage: null, error: null },
  };
}

type Notice = Pick<PluginNotification, "topic" | "data">;
export function reduceNotification(state: UiState, { topic, data }: Notice): UiState {
  switch (topic) {
    case TOPICS.runtimeStatus: return { ...state, runtime: data as RuntimeStatus };
    case TOPICS.settingsChanged: {
      const settings = data as PluginSettings;
      return settings.revision > state.settings.revision ? { ...state, settings } : state;
    }
    case TOPICS.visualizerCreated:
    case TOPICS.visualizerUpdated: {
      const record = data as VisualizerRecord;
      const previous = state.visualizers.find(item => item.id === record.id);
      const deletedIds = state.deletedIds.includes(record.id)
        ? state.deletedIds.filter(id => id !== record.id)
        : state.deletedIds;
      if (previous && previous.revision >= record.revision) {
        return deletedIds === state.deletedIds ? state : { ...state, deletedIds };
      }
      return { ...state, deletedIds, visualizers: [record, ...state.visualizers.filter(item => item !== previous)] };
    }
    case TOPICS.visualizerDeleted: {
      const { id } = data as { id: string };
      const deletedIds = state.deletedIds.includes(id) ? state.deletedIds : [...state.deletedIds, id];
      return { ...state, deletedIds, visualizers: state.visualizers.filter(item => item.id !== id) };
    }
    default: return state;
  }
}

export function hydrate(state: UiState, snapshot: PluginStateSnapshot, pending: Notice[]): UiState {
  return pending.reduce<UiState>(reduceNotification, {
    ...state,
    ...snapshot,
    deletedIds: snapshot.deletedIds ?? [],
    loaded: true,
    loading: false,
    error: null,
  });
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function runtimeLabel(runtime: RuntimeStatus) {
  return runtime.phase === "ready" ? `Ready on 127.0.0.1:${runtime.port}` :
    runtime.phase.charAt(0).toUpperCase() + runtime.phase.slice(1);
}

export type SettingsPatch = Partial<Omit<PluginSettings, "version" | "revision">>;
type Bridge = Pick<PluginFrontendContext, "call" | "signal" | "onNotification" | "onResync">;
type Listener = (state: UiState) => void;

export class PluginStore {
  private current = initialState();
  private listeners = new Set<Listener>();
  private pending?: Notice[];
  private starting?: Promise<RuntimeStatus>;

  constructor(private ctx: Bridge) {
    if (ctx.signal.aborted) return;
    const off = ctx.onNotification(event => this.receive(event));
    const stop = ctx.onResync(() => void this.resync());
    ctx.signal.addEventListener("abort", () => {
      off(); stop(); this.listeners.clear(); this.pending = undefined;
    }, { once: true });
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
    // Live hints can overtake the snapshot response. Replay only this request's hints.
    const pending: Notice[] = [];
    this.pending = pending;
    this.publish({ ...this.current, loading: true, error: null });
    try {
      const snapshot = await this.ctx.call<PluginStateSnapshot>(RPC_OPS.getState);
      if (this.pending === pending) this.publish(hydrate(this.current, snapshot, pending));
    } catch (error) {
      if (this.pending === pending) this.publish({ ...this.current, loading: false, error: message(error) });
    } finally {
      if (this.pending === pending) this.pending = undefined;
    }
  }

  private async request<T>(op: string, input?: unknown, signal?: AbortSignal) {
    this.ctx.signal.throwIfAborted(); signal?.throwIfAborted();
    const value = await this.ctx.call<T>(op, input);
    this.ctx.signal.throwIfAborted(); signal?.throwIfAborted();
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
    return this.request<RevisionSource>(RPC_OPS.getSource, { id, expectedRevision }, signal);
  }
  runLearnerFork(input: {
    id: string; expectedRevision: number; code: string; forkId?: string; expectedForkRevision?: number;
  }, signal?: AbortSignal) {
    return this.request<LearnerForkResult>(RPC_OPS.runLearnerFork, input, signal);
  }
  exportVisualizer(id: string, format: ExportFormat, signal?: AbortSignal, expectedRevision?: number) {
    return this.request<ExportResult>(RPC_OPS.exportVisualizer, { id, format, expectedRevision }, signal);
  }
  async restoreVisualizer(input: { id: string; revision: number; sessionId?: string }, signal?: AbortSignal) {
    const result = await this.request<RestoreVisualizerResult>(RPC_OPS.restoreVisualizer, input, signal);
    if (result.status === "restored" && result.record) {
      this.receive({ topic: TOPICS.visualizerCreated, data: result.record });
    } else if (result.status === "deleted") {
      this.receive({ topic: TOPICS.visualizerDeleted, data: { id: input.id } });
    }
    return result;
  }
  deleteVisualizer(id: string, expectedRevision: number, signal?: AbortSignal) {
    return this.request<{errors:number}>(RPC_OPS.deleteVisualizer, { id, expectedRevision }, signal);
  }
  pruneRevisions(signal?: AbortSignal) {
    return this.request<{removed:number;retained:number;errors:number}>(RPC_OPS.pruneRevisions, undefined, signal);
  }
  async updateSettings(patch: SettingsPatch, signal?: AbortSignal) {
    const data = await this.request<PluginSettings>(RPC_OPS.updateSettings, { patch }, signal);
    this.receive({ topic: TOPICS.settingsChanged, data });
  }
  installPackages(packages: string[], signal?: AbortSignal) {
    return this.request(RPC_OPS.installPackages, { packages }, signal);
  }
  discardStagedPackages(signal?: AbortSignal) { return this.request(RPC_OPS.discardStagedPackages, undefined, signal); }
  restart(signal?: AbortSignal) { return this.request(RPC_OPS.restart, undefined, signal); }
}
