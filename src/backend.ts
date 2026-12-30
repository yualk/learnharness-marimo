import type { PluginBackendContext, PluginTools } from "learnharness-plugin-api";
import type { TSchema } from "typebox";
import { DEFAULT_PACKAGES, KEPT_REVISIONS, MAX_CODE_BYTES, MAX_PACKAGES_PER_CALL, MAX_SUMMARY_LENGTH, MAX_TITLE_LENGTH,
  RPC_OPS, TOOL_NAMES, TOPICS, isValidVisualizerId, normalizePackageList,
  type ExportResult, type LearnerForkResult, type MarimoToolDetails, type PluginSettings, type PluginStateSnapshot,
  type RestoreVisualizerResult, type VisualizerRecord } from "./contract.ts";
import { exportFilename, marimoToIpynb } from "./export.ts";
import { applyExactEdit, lineWindow, positive, withoutHelpers } from "./edits.ts";
import { buildTeacherInstructions, failureHelp, getWidgetHelp } from "./instructions.ts";
import { MarimoRuntime } from "./marimo-server.ts";
import { compactStoredHelpers, expandStoredHelpers } from "./source/normalizer.ts";
import { extractVisualizerStepsFromChat, type TranscriptRevisionStep } from "./source/transcript-restore.ts";
import { Store } from "./store.ts";

const objSchema = (properties: Record<string, unknown>, required: string[] = []): TSchema =>
  (required.length ? { type: "object", properties, required } : { type: "object", properties }) as unknown as TSchema;
const str = { type: "string" };
const int = { type: "integer" };
const strList = { type: "array", items: str };
const lesson = { title: str, summary: str, code: str, packages: strList };
const edit = objSchema({ before: str, after: str }, ["before", "after"]);
const MAX_DRAFTS = 16;
const MAX_DRAFT_BYTES = 512 * 1024;
const pkgKey = (name: string) => name.toLowerCase().replace(/[-_.]+/g, "-");

function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Expected an object");
  return input as Record<string, unknown>;
}

function packageList(value: unknown, minimum = 0) {
  if (!Array.isArray(value) || value.length < minimum || value.length > MAX_PACKAGES_PER_CALL) {
    throw new Error(`Expected ${minimum}–${MAX_PACKAGES_PER_CALL} package names`);
  }
  return normalizePackageList(value);
}

function id(value: unknown) {
  if (!isValidVisualizerId(value)) throw new Error("Invalid visualizer ID");
  return value;
}

function text(value: unknown, field: string, limit: number) {
  if (typeof value !== "string" || !value.trim() || value.length > limit) {
    throw new Error(`${field} must contain 1–${limit} characters`);
  }
  return value.trim();
}

function checkedCode(raw: unknown) {
  if (typeof raw === "string" && raw.trim()) {
    const bytes = Buffer.byteLength(raw);
    if (bytes <= MAX_CODE_BYTES) return { raw, bytes };
  }
  throw new Error(`Expected 1–${MAX_CODE_BYTES} bytes of Python code`);
}

function result(message: string, details: unknown) {
  return { content: [{ type: "text" as const, text: message }], details };
}

export function activate(ctx: PluginBackendContext): () => Promise<void> {
  const store = new Store(ctx.dataDirectory);
  ctx.signal.throwIfAborted();
  const releaseActivation = store.acquireActivationLease();
  let settings: PluginSettings, runtime: MarimoRuntime;
  try {
    settings = store.loadSettings();
    runtime = new MarimoRuntime(ctx.dataDirectory, status => ctx.events.emit(TOPICS.runtimeStatus, status), settings, {}, releaseActivation, ctx.directory);
  } catch (error) { releaseActivation(); throw error; }
  const agents: PluginTools["agents"] = ["teacher", "practice"];
  const unregister: Array<() => void> = [];
  const lifetime = new AbortController();
  const active = AbortSignal.any([ctx.signal, lifetime.signal]);
  let disposal: Promise<void> | undefined;
  const dispose = () => {
    if (!disposal) {
      lifetime.abort();
      disposal = runtime.dispose().then(() => {
        if (!runtime.safeToRelease) throw new Error("Runtime shutdown could not verify child cleanup; activation claim retained. Close LearnHarness before reopening.");
      });
      for (const off of unregister.reverse()) off();
    }
    return disposal;
  };
  ctx.cleanup(dispose);
  active.throwIfAborted();
  const agentInstructions = () => settings.trustLocalPython ? buildTeacherInstructions(settings) :
    "Local Python execution is off. Use built-in demos or discuss stored source. Never enable execution or install packages on the learner’s behalf.";
  let removeInstructions = ctx.registerInstructions({ agents, text: agentInstructions() });
  unregister.push(() => removeInstructions());
  let trustScope = new AbortController();
  let settingsQueue: Promise<void> = Promise.resolve();
  let suspendVerified = !settings.trustLocalPython;
  function trusted() {
    if (!settings.trustLocalPython) throw new Error("Local Python is off. Enable trusted local execution in Marimo Visualizer settings.");
  }
  function trustedSignal(signal: AbortSignal) {
    trusted();
    return AbortSignal.any([signal, trustScope.signal]);
  }
  function allowedPackages(names: string[]) {
    const allowed = new Set([...DEFAULT_PACKAGES, ...settings.allowedExtraPackages].map(pkgKey));
    if (names.some(name => !allowed.has(pkgKey(name)))) throw new Error("Package not approved. Review it and add its name in settings first.");
    return names;
  }
  function requireStopped() {
    if (settings.trustLocalPython || !suspendVerified || !runtime.safeToRelease) throw new Error("Turn off local Python and wait for shutdown before notebook maintenance. After an unclean stop, restart the computer.");
  }
  // The last source that failed validation in each chat, so the teacher can send a small fix.
  const drafts = new Map<string, { title: string; summary: string; packages?: string[]; code: string; base?: { id: string; revision: number }; bytes: number }>();
  let draftBytes = 0;
  function forgetDraft(chatId: string) {
    const draft = drafts.get(chatId);
    if (draft) {
      draftBytes -= draft.bytes;
      drafts.delete(chatId);
    }
  }
  function owned(key: unknown, chatId: string) {
    const value = id(key);
    const record = store.listVisualizers().find(item => item.id === value && item.sessionId === chatId);
    if (!record) throw new Error("Visualizer not found in this chat");
    return record;
  }

  async function prepare(raw: string, packages: string[], signal: AbortSignal) {
    const { code: normalized } = await runtime.normalizeCode(raw, signal);
    signal.throwIfAborted();
    checkedCode(normalized);
    const code = /^\s*def lh_/m.test(raw) ? normalized : compactStoredHelpers(normalized);
    if (packages.length) {
      const status = await runtime.installPackages(allowedPackages(packages), signal);
      signal.throwIfAborted();
      const activePackages = new Set(status.installedPackages.map(pkgKey));
      if (packages.some(name => !activePackages.has(pkgKey(name)))) throw new Error("Package not active. Check staged packages, restart explicitly in settings, then retry.");
    }
    const validation = await runtime.validateCode(code, signal);
    signal.throwIfAborted();
    return { code, validation };
  }

  async function save(input: unknown, sessionId: string, update: boolean, signal: AbortSignal) {
    signal.throwIfAborted();
    let args = object(input);
    const failed = update && args.visualizerId === "draft" ? drafts.get(sessionId) : undefined;
    if (update && args.visualizerId === "draft") {
      if (!failed) throw new Error("There is no failed draft in this chat. Create or read a visualizer first.");
      // Map insertion order tracks least recently used chats, including failed edits.
      drafts.delete(sessionId);
      drafts.set(sessionId, failed);
      if (args.edit !== undefined && args.code !== undefined) throw new Error("Use either edit or code, not both");
      args = { title: args.title ?? failed.title, summary: args.summary ?? failed.summary, packages: args.packages ?? failed.packages,
        code: args.edit === undefined ? args.code : applyExactEdit(failed.code, args.edit), visualizerId: failed.base?.id, expectedRevision: failed.base?.revision };
    }
    const previous = update && (!failed || failed.base) ? owned(args.visualizerId, sessionId) : undefined;
    if (previous && previous.revision !== positive(args.expectedRevision, "expectedRevision")) throw new Error("Stale revision. Read the latest revision and retry.");
    const title = text(args.title === undefined ? previous?.title : args.title, "title", MAX_TITLE_LENGTH);
    const summary = text(args.summary === undefined ? previous?.summary : args.summary, "summary", MAX_SUMMARY_LENGTH);
    if (args.edit !== undefined && (!previous || args.code !== undefined)) throw new Error("Use either edit or code, not both");
    const { raw, bytes: rawBytes } = checkedCode(previous && args.edit !== undefined
      ? applyExactEdit(expandStoredHelpers(store.readRevisionSource(previous.id, previous.revision).code), args.edit) : args.code);
    const packages = allowedPackages(args.packages === undefined ? normalizePackageList(previous?.packages) : packageList(args.packages));
    signal = trustedSignal(signal);
    const { code, validation } = await prepare(raw, packages, signal);
    signal.throwIfAborted();
    forgetDraft(sessionId);
    if (!validation.ok) {
      const base = previous && { id: previous.id, revision: previous.revision };
      const bytes = rawBytes + Buffer.byteLength(sessionId) + Buffer.byteLength(title) + Buffer.byteLength(summary)
        + Buffer.byteLength(base?.id ?? "") + packages.reduce((sum, name) => sum + Buffer.byteLength(name), 0);
      drafts.set(sessionId, { title, summary, packages: args.packages === undefined ? undefined : packages, code: raw, base, bytes });
      draftBytes += bytes;
      while (drafts.size > MAX_DRAFTS || draftBytes > MAX_DRAFT_BYTES) {
        forgetDraft(drafts.keys().next().value!);
      }
      return { validation, hint: failureHelp(validation.error ?? "", raw) };
    }
    const draft = { title, summary, code, packages };
    const record = previous ? store.updateVisualizer(previous.id, draft, previous.revision) : store.createVisualizer({ ...draft, sessionId });
    ctx.events.emit(previous ? TOPICS.visualizerUpdated : TOPICS.visualizerCreated, record);
    return { record, validation };
  }

  unregister.push(ctx.registerTools({ agents, create({ chatId }) {
    const write = (update: boolean) => async (_callId: string, input: unknown, signal?: AbortSignal) => {
      const { record, validation, hint = "" } = await save(input, chatId, update, signal ? AbortSignal.any([active, signal]) : active);
      if (!record) {
        const { stage, error } = validation;
        return result(`Validation failed (${stage}): ${error}\nFix it with ${TOOL_NAMES.update}: visualizerId "draft" and one edit {before, after}. The draft is kept, so don't resend the lesson.${hint}`, { stage, error });
      }
      const details: MarimoToolDetails = { visualizerId: record.id, revision: record.revision, title: record.title,
        summary: record.summary, file: record.file, routeSlug: record.routeSlug, packages: record.packages,
        sessionId: chatId, validationMs: validation.durationMs, warnings: validation.warnings };
      const warnText = validation.warnings.length
        ? `\nQuality checks:\n- ${validation.warnings.join("\n- ")}`
        : "";
      const sweep = validation.sliders ? `, ${validation.sliders} slider${validation.sliders === 1 ? "" : "s"} swept end to end` : "";
      return result(`${update ? "Updated" : "Showing"} “${record.title}” (ID ${record.id}, revision ${record.revision}). Verified: run, layout${sweep}.${update ? "" : "\nName a control. Ask for a prediction, then let them try."}${warnText}`, details);
    };
    return [
      { name: TOOL_NAMES.visualize, label: "Marimo visualizer",
        description: "Create, validate, and show a live Python visualizer.",
        parameters: objSchema(lesson, ["title", "summary", "code"]), execute: write(false) },
      { name: TOOL_NAMES.update, label: "Update visualizer",
        description: "Patch with unique {before,after} edit or code; give expectedRevision unless \"draft\".",
        parameters: objSchema({ visualizerId: str, expectedRevision: int, edit, ...lesson }, ["visualizerId"]), execute: write(true) },
      { name: TOOL_NAMES.read, label: "Read visualizer",
        description: "Read saved visualizer source or line window.",
        parameters: objSchema({ visualizerId: str, revision: int, startLine: int, lineCount: int }, ["visualizerId"]), async execute(_callId, input, signal) {
          active.throwIfAborted(); signal?.throwIfAborted();
          const args = object(input);
          const current = owned(args.visualizerId, chatId);
          const { code, ...record } = args.revision === undefined ? store.getVisualizerWithSource(current.id)
            : store.readRevisionSource(current.id, positive(args.revision, "revision"));
          if (args.startLine === undefined && args.lineCount === undefined) return result(`${JSON.stringify(record)}\n${withoutHelpers(code)}`, record);
          const { code: selection, ...range } = lineWindow(code, args.startLine, args.lineCount);
          const details = { ...record, ...range };
          return result(`${JSON.stringify(details)}\n${selection}`, details);
        } },
      { name: TOOL_NAMES.widgetHelp, label: "Widget help",
        description: "Get widget/helper recipes; omit names for index.",
        parameters: objSchema({ widgets: strList }), async execute(_callId, input, signal) {
          active.throwIfAborted(); signal?.throwIfAborted();
          const { widgets } = object(input);
          if (widgets !== undefined && (!Array.isArray(widgets) || widgets.some(name => typeof name !== "string"))) {
            throw new Error("Expected a list of widget names");
          }
          return result(getWidgetHelp(widgets), {});
        } },
      { name: TOOL_NAMES.installPackage, label: "Install packages",
        description: "Stage approved Python packages.",
        parameters: objSchema({ packages: strList }, ["packages"]), async execute(_callId, input, signal) {
          active.throwIfAborted(); signal?.throwIfAborted();
          const names = allowedPackages(packageList(object(input).packages, 1));
          const runSignal = trustedSignal(signal ? AbortSignal.any([active, signal]) : active);
          const status = await runtime.installPackages(names, runSignal);
          runSignal.throwIfAborted();
          active.throwIfAborted(); signal?.throwIfAborted();
          return result(`Active packages: ${status.installedPackages.join(", ")}${status.pendingPackages?.length ? "; staged changes require a restart in settings" : ""}`,
            { installedPackages: status.installedPackages, pendingPackages: status.pendingPackages ?? [] });
        } },
    ];
  } }));

  const defaultPackageKeys = new Set(DEFAULT_PACKAGES.map(pkgKey));
  const restoring = new Map<string, Promise<RestoreVisualizerResult>>();

  function findTranscriptSteps(targetId: string, sessionHint?: string): TranscriptRevisionStep[] {
    const learning = ctx.learning;
    if (!learning) return [];
    const tried = new Set<string>();
    const inspect = (sessionId: string): TranscriptRevisionStep[] => {
      if (!sessionId || tried.has(sessionId)) return [];
      tried.add(sessionId);
      try {
        const chat = learning.getSession(sessionId);
        return extractVisualizerStepsFromChat(chat, targetId);
      } catch {
        return [];
      }
    };
    if (sessionHint) {
      const direct = inspect(sessionHint);
      if (direct.length) return direct;
    }
    try {
      for (const session of learning.listSessions()) {
        const found = inspect(session.id);
        if (found.length) return found;
      }
    } catch { /* ignore unavailable session list */ }
    return [];
  }

  async function restoreFromTranscript(key: string, requestedRevision: number, sessionHint: string | undefined, signal: AbortSignal): Promise<RestoreVisualizerResult> {
    if (store.isDeleted(key)) return { status: "deleted" };
    const existing = store.listVisualizers().find(item => item.id === key);
    if (existing && existing.revision >= requestedRevision) {
      try {
        store.readRevisionSource(key, requestedRevision);
        return { status: "restored", record: existing };
      } catch { /* historical revision file missing on disk; replay from transcript */ }
    }
    const steps = findTranscriptSteps(key, sessionHint);
    if (!steps.length) return { status: "not-found" };
    let head: VisualizerRecord | undefined = existing;
    let prevNormalized: string | undefined;
    let prevRaw: string | undefined;
    for (const step of steps) {
      signal.throwIfAborted();
      if (store.isDeleted(key)) return { status: "deleted" };
      const pkgs = allowedPackages(step.packages);
      let raw: string;
      if (step.rawCode !== undefined) {
        raw = step.rawCode;
      } else if (step.edits?.length) {
        let baseNormalized = prevNormalized;
        if (baseNormalized === undefined && step.revision > 1) {
          try {
            baseNormalized = expandStoredHelpers(store.readRevisionSource(key, step.revision - 1).code);
          } catch { /* no prior file on disk */ }
        }
        if (baseNormalized === undefined && prevRaw === undefined) {
          throw new Error(`Cannot reconstruct revision ${step.revision} without its base source.`);
        }
        const applyChain = (initial: string) => step.edits!.reduce<string>((src, edit) => applyExactEdit(src, edit), initial);
        try {
          raw = applyChain(baseNormalized ?? prevRaw!);
        } catch (firstError) {
          if (baseNormalized !== undefined && prevRaw !== undefined && prevRaw !== baseNormalized) {
            raw = applyChain(prevRaw);
          } else {
            throw firstError;
          }
        }
      } else {
        continue;
      }
      checkedCode(raw);
      const { code: normalized } = await runtime.normalizeCode(raw, signal);
      signal.throwIfAborted();
      checkedCode(normalized);
      const stored = /^\s*def lh_/m.test(raw) ? normalized : compactStoredHelpers(normalized);
      const extraPkgs = pkgs.filter(name => !defaultPackageKeys.has(pkgKey(name)));
      if (extraPkgs.length) {
        const status = await runtime.installPackages(extraPkgs, signal);
        signal.throwIfAborted();
        const activePackages = new Set(status.installedPackages.map(pkgKey));
        if (extraPkgs.some(name => !activePackages.has(pkgKey(name)))) {
          throw new Error("Package not active. Check staged packages, restart explicitly in settings, then retry.");
        }
      }
      if (store.isDeleted(key)) return { status: "deleted" };
      head = store.restoreVisualizer({
        id: step.id,
        revision: step.revision,
        slug: step.slug,
        title: step.title,
        summary: step.summary,
        packages: pkgs,
        sessionId: step.sessionId || sessionHint || null,
        routeSlug: step.routeSlug,
        file: step.file,
        code: stored,
      });
      prevNormalized = normalized;
      prevRaw = raw;
    }
    if (!head) return { status: "not-found" };
    if (!existing) {
      ctx.events.emit(TOPICS.visualizerCreated, head);
    } else if (head.revision > existing.revision) {
      ctx.events.emit(TOPICS.visualizerUpdated, head);
    }
    return { status: "restored", record: head };
  }

  const handlers: Record<typeof RPC_OPS[keyof typeof RPC_OPS], (input: unknown) => unknown> = {
    [RPC_OPS.getState]: (): PluginStateSnapshot => ({
      settings,
      runtime: runtime.status,
      visualizers: store.listVisualizers(),
      deletedIds: store.listDeletedIds(),
    }),
    // SDK v1 gives UI handlers no authenticated chat context. This local library
    // is for its owner; notebook frames do not receive the host bridge.
    [RPC_OPS.getSource]: input => {
      const args = object(input), key = id(args.id);
      return args.expectedRevision === undefined ? store.getVisualizerWithSource(key)
        : store.readRevisionSource(key, positive(args.expectedRevision, "expectedRevision"));
    },
    [RPC_OPS.restoreVisualizer]: async (input): Promise<RestoreVisualizerResult> => {
      const signal = trustedSignal(active);
      const args = object(input), key = id(args.id);
      const requestedRevision = args.revision === undefined ? 1 : positive(args.revision, "revision");
      const sessionHint = typeof args.sessionId === "string" && args.sessionId.trim() ? args.sessionId.trim() : undefined;
      if (store.isDeleted(key)) return { status: "deleted" };
      const pending = restoring.get(key);
      if (pending) return pending;
      const task = restoreFromTranscript(key, requestedRevision, sessionHint, signal).finally(() => {
        if (restoring.get(key) === task) restoring.delete(key);
      });
      restoring.set(key, task);
      return task;
    },
    [RPC_OPS.runLearnerFork]: async (input): Promise<LearnerForkResult> => {
      const signal = trustedSignal(active);
      const args = object(input), baseId = id(args.id);
      const revision = positive(args.expectedRevision, "expectedRevision");
      const { raw } = checkedCode(args.code);
      const items = store.listVisualizers(), base = store.getVisualizer(baseId, items);
      if (base.forkOf) throw new Error("Choose a tutor visualizer as the fork base");
      store.readRevisionSource(baseId, revision);
      const previous = args.forkId === undefined ? undefined : store.getVisualizer(id(args.forkId), items);
      if (previous) {
        if (previous.forkOf?.id !== baseId || previous.forkOf.revision !== revision) throw new Error("Fork does not belong to this lesson revision");
        if (previous.revision !== positive(args.expectedForkRevision, "expectedForkRevision")) throw new Error("Stale fork revision");
      } else if (args.expectedForkRevision !== undefined) throw new Error("Expected a fork ID");
      const { title, summary, packages } = base;
      allowedPackages(packages);
      let prepared;
      try { prepared = await prepare(raw, packages, signal); }
      catch (error) {
        signal.throwIfAborted();
        if (error instanceof SyntaxError) return { ok: false, stage: "syntax", error: error.message, warnings: [] };
        throw error;
      }
      signal.throwIfAborted();
      const { code, validation } = prepared;
      const { stage, error, warnings } = validation;
      if (!validation.ok) return { ok: false, stage, error, warnings };
      const draft = { title, summary, packages: allowedPackages(packages), code };
      const record = previous ? store.updateVisualizer(previous.id, draft, previous.revision)
        : store.createVisualizer({ ...draft, sessionId: null, forkOf: { id: baseId, revision } });
      ctx.events.emit(previous ? TOPICS.visualizerUpdated : TOPICS.visualizerCreated, record);
      return { ok: true, visualizerId: record.id, revision: record.revision, file: record.file, routeSlug: record.routeSlug, warnings };
    },
    [RPC_OPS.exportVisualizer]: async (input): Promise<ExportResult> => {
      const args = object(input), key = id(args.id), format = args.format;
      if (format !== "py" && format !== "ipynb" && format !== "html-static" && format !== "html-wasm") throw new Error("Invalid export format");
      const record = store.getVisualizer(key);
      const revision = args.expectedRevision === undefined ? record.revision : positive(args.expectedRevision, "expectedRevision");
      const { code: storedCode, file } = store.readRevisionSource(key, revision);
      const code = expandStoredHelpers(storedCode);
      const filename = exportFilename(file, format);
      if (format === "py") return { format, filename, mimeType: "text/x-python;charset=utf-8", content: code };
      if (format === "ipynb") return { format, filename, mimeType: "application/x-ipynb+json", content: marimoToIpynb(code, record.title) };
      const signal = trustedSignal(active);
      const content = await runtime.exportNotebook(code, format, signal);
      signal.throwIfAborted();
      return { format, filename, mimeType: "text/html;charset=utf-8", content };
    },
    [RPC_OPS.deleteVisualizer]: input => {
      requireStopped();
      const args = object(input), key = id(args.id);
      const outcome = store.deleteVisualizer(key, positive(args.expectedRevision, "expectedRevision"));
      ctx.events.emit(TOPICS.visualizerDeleted, { id: key });
      return { id: key, ...outcome };
    },
    [RPC_OPS.pruneRevisions]: () => { requireStopped(); return store.pruneRevisions({ keep: KEPT_REVISIONS, quiescent: true }); },
    [RPC_OPS.ensureReady]: () => { trusted(); return runtime.ensureStarted(settings); },
    [RPC_OPS.restart]: () => {
      trusted();
      return settingsQueue.then(() => {
        active.throwIfAborted(); trusted();
        allowedPackages(runtime.status.pendingPackages ?? []);
        return runtime.restart(settings);
      });
    },
    [RPC_OPS.updateSettings]: input => {
      const transition = settingsQueue.then(async () => {
        active.throwIfAborted();
        const before = settings;
        settings = store.saveSettings(object(input).patch);
        if (before.trustLocalPython && !settings.trustLocalPython) { trustScope.abort(); trustScope = new AbortController(); suspendVerified = false; }
        if (!before.trustLocalPython && settings.trustLocalPython) { suspendVerified = false; runtime.resume(); }
        // The store commit and trust change stand even if runtime maintenance fails.
        // Stop first on revocation, before notifying potentially fallible host listeners.
        try {
          if (!settings.trustLocalPython && !suspendVerified) { await runtime.suspend(); suspendVerified = true; }
          try { await runtime.updateSettings(settings); }
          catch (cause) {
            throw new Error("Preferences saved, but runtime maintenance failed. Check the pending batch in settings and retry Discard staged packages before restarting.", { cause });
          }
        } finally {
          if (!active.aborted) {
            try {
              if (before.preferOverDemo !== settings.preferOverDemo || before.trustLocalPython !== settings.trustLocalPython) {
                removeInstructions();
                if (!active.aborted) removeInstructions = ctx.registerInstructions({ agents, text: agentInstructions() });
              }
            } finally { if (!active.aborted) ctx.events.emit(TOPICS.settingsChanged, settings); }
          }
        }
        return settings;
      });
      settingsQueue = transition.then(() => {}, () => {});
      return transition;
    },
    [RPC_OPS.discardStagedPackages]: () => runtime.discardStagedPackages(),
    [RPC_OPS.installPackages]: input => runtime.installPackages(allowedPackages(normalizePackageList(object(input).packages)), trustedSignal(active)),
  };
  for (const [name, handler] of Object.entries(handlers)) {
    unregister.push(ctx.handle(name, input => { active.throwIfAborted(); return handler(input); }));
  }
  return dispose;
}
