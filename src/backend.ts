import type { PluginBackendContext, PluginTools } from "learnharness-plugin-api";
import { Type } from "typebox";
import { Check } from "typebox/value";
import {
  DEFAULT_PACKAGES, KEPT_REVISIONS, MAX_CODE_BYTES, MAX_PACKAGES_PER_CALL, MAX_SUMMARY_LENGTH, MAX_TITLE_LENGTH,
  RPC_OPS, TOOL_NAMES, TOPICS, isExportFormat, isString, isValidVisualizerId, normalizePackageList,
  type ExportResult, type LearnerForkResult, type MarimoToolDetails, type PluginSettings, type PluginStateSnapshot,
  type RestoreVisualizerResult, type VisualizerRecord,
} from "./contract.ts";
import {
  applyExactEdit, exportFilename, extractVisualizerStepsFromChat, lineWindow, marimoToIpynb, positive, withoutHelpers,
  type TranscriptRevisionStep,
} from "./notebook-ops.ts";
import { buildTeacherInstructions, failureHelp, getWidgetHelp } from "./instructions.ts";
import { MarimoRuntime } from "./marimo-server.ts";
import { compactStoredHelpers, expandStoredHelpers } from "./py-helpers.ts";
import { Store } from "./store.ts";

const EditSchema = Type.Object({ before: Type.String(), after: Type.String() });
const VisualizeParams = Type.Object({ title: Type.String(), summary: Type.String(), code: Type.String(), packages: Type.Optional(Type.Array(Type.String())) });
const UpdateParams = Type.Object({
  visualizerId: Type.String(), expectedRevision: Type.Optional(Type.Integer()), edit: Type.Optional(EditSchema),
  title: Type.Optional(Type.String()), summary: Type.Optional(Type.String()), code: Type.Optional(Type.String()), packages: Type.Optional(Type.Array(Type.String())),
});
const ReadParams = Type.Object({
  visualizerId: Type.String(), revision: Type.Optional(Type.Integer()), startLine: Type.Optional(Type.Integer()), lineCount: Type.Optional(Type.Integer()),
});
const WidgetHelpParams = Type.Object({ widgets: Type.Optional(Type.Array(Type.String())) });
const InstallParams = Type.Object({ packages: Type.Array(Type.String()) });
const PlainRecordSchema = Type.Record(Type.String(), Type.Any());

const MAX_DRAFTS = 16;
const MAX_DRAFT_BYTES = 512 * 1024;
const pkgKey = (name: string) => name.toLowerCase().replace(/[-_.]+/g, "-");
const DEFAULT_PKG_KEYS = new Set(DEFAULT_PACKAGES.map(pkgKey));
const AGENTS: PluginTools["agents"] = ["teacher", "practice"];

function requireRecord<T>(input: T): Record<string, ReturnType<typeof Object.values>[number]> {
  if (!Check(PlainRecordSchema, input)) throw new Error("Expected an object");
  return input;
}
function packageList<T>(value: T, minimum = 0) {
  if (!Array.isArray(value) || value.length < minimum || value.length > MAX_PACKAGES_PER_CALL) {
    throw new Error(`Expected ${minimum}–${MAX_PACKAGES_PER_CALL} package names`);
  }
  return normalizePackageList(value);
}
function requireId<T>(value: T) {
  if (!isValidVisualizerId(value)) throw new Error("Invalid visualizer ID");
  return value;
}
function requireText<T>(value: T, field: string, limit: number) {
  if (!isString(value) || !value.trim() || value.length > limit) throw new Error(`${field} must contain 1–${limit} characters`);
  return value.trim();
}
function checkedCode<T>(raw: T) {
  if (isString(raw) && raw.trim()) {
    const bytes = Buffer.byteLength(raw);
    if (bytes <= MAX_CODE_BYTES) return { raw, bytes };
  }
  throw new Error(`Expected 1–${MAX_CODE_BYTES} bytes of Python code`);
}
function toolResult<D>(message: string, details: D) {
  return { content: [{ type: "text" as const, text: message }], details };
}

interface FailedDraft {
  title: string; summary: string; packages?: string[] | undefined; code: string;
  base?: { id: string; revision: number } | undefined; bytes: number;
}

export function activate(ctx: PluginBackendContext): () => Promise<void> {
  const store = new Store(ctx.dataDirectory);
  ctx.signal.throwIfAborted();
  const releaseActivation = store.acquireActivationLease();
  let settings: PluginSettings;
  let runtime: MarimoRuntime;
  try {
    settings = store.loadSettings();
    runtime = new MarimoRuntime(ctx.dataDirectory, status => ctx.events.emit(TOPICS.runtimeStatus, status), settings, {}, releaseActivation, ctx.directory);
  } catch (cause) { releaseActivation(); throw cause; }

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

  const agentInstructions = () => settings.trustLocalPython
    ? buildTeacherInstructions(settings)
    : "Local Python execution is off. Use built-in demos or discuss stored source. Never enable execution or install packages on the learner’s behalf.";
  let removeInstructions = ctx.registerInstructions({ agents: AGENTS, text: agentInstructions() });
  unregister.push(() => removeInstructions());

  let trustScope = new AbortController();
  let settingsQueue: Promise<void> = Promise.resolve();
  let suspendVerified = !settings.trustLocalPython;

  const trusted = () => { if (!settings.trustLocalPython) throw new Error("Local Python is off. Enable trusted local execution in Marimo Visualizer settings."); };
  const trustedSignal = (signal: AbortSignal) => { trusted(); return AbortSignal.any([signal, trustScope.signal]); };
  const allowedPackages = (names: string[]) => {
    const allowed = new Set([...DEFAULT_PACKAGES, ...settings.allowedExtraPackages].map(pkgKey));
    if (names.some(name => !allowed.has(pkgKey(name)))) throw new Error("Package not approved. Review it and add its name in settings first.");
    return names;
  };
  const requireStopped = () => {
    if (settings.trustLocalPython || !suspendVerified || !runtime.safeToRelease) {
      throw new Error("Turn off local Python and wait for shutdown before notebook maintenance. After an unclean stop, restart the computer.");
    }
  };
  async function ensureActivePackages(names: string[], signal: AbortSignal) {
    if (!names.length) return;
    const status = await runtime.installPackages(allowedPackages(names), signal);
    signal.throwIfAborted();
    const installed = new Set(status.installedPackages.map(pkgKey));
    if (names.some(name => !installed.has(pkgKey(name)))) {
      throw new Error("Package not active. Check staged packages, restart explicitly in settings, then retry.");
    }
  }
  async function normalizeStored(raw: string, signal: AbortSignal) {
    const { code: normalized } = await runtime.normalizeCode(raw, signal);
    signal.throwIfAborted();
    checkedCode(normalized);
    return { normalized, stored: /^\s*def lh_/m.test(raw) ? normalized : compactStoredHelpers(normalized) };
  }

  const drafts = new Map<string, FailedDraft>();
  let draftBytes = 0;
  const forgetDraft = (chatId: string) => {
    const draft = drafts.get(chatId);
    if (!draft) return;
    draftBytes -= draft.bytes;
    drafts.delete(chatId);
  };
  const owned = <T>(key: T, chatId: string) => {
    const value = requireId(key);
    const record = store.listVisualizers().find(item => item.id === value && item.sessionId === chatId);
    if (!record) throw new Error("Visualizer not found in this chat");
    return record;
  };

  async function prepare(raw: string, packages: string[], signal: AbortSignal) {
    const { stored: code } = await normalizeStored(raw, signal);
    await ensureActivePackages(packages, signal);
    const validation = await runtime.validateCode(code, signal);
    signal.throwIfAborted();
    return { code, validation };
  }

  async function save<T>(input: T, sessionId: string, update: boolean, signal: AbortSignal) {
    signal.throwIfAborted();
    let args = { ...requireRecord(input) };
    const isDraft = update && args.visualizerId === "draft";
    const failed = isDraft ? drafts.get(sessionId) : undefined;
    if (isDraft) {
      if (!failed) throw new Error("There is no failed draft in this chat. Create or read a visualizer first.");
      drafts.delete(sessionId); drafts.set(sessionId, failed);
      if (args.edit !== undefined && args.code !== undefined) throw new Error("Use either edit or code, not both");
      args = {
        title: args.title ?? failed.title, summary: args.summary ?? failed.summary, packages: args.packages ?? failed.packages,
        code: args.edit === undefined ? args.code : applyExactEdit(failed.code, args.edit),
        visualizerId: failed.base?.id, expectedRevision: failed.base?.revision,
      };
    }
    const previous = update && (!failed || failed.base) ? owned(args.visualizerId, sessionId) : undefined;
    if (previous && previous.revision !== positive(args.expectedRevision, "expectedRevision")) {
      throw new Error("Stale revision. Read the latest revision and retry.");
    }
    const title = requireText(args.title ?? previous?.title, "title", MAX_TITLE_LENGTH);
    const summary = requireText(args.summary ?? previous?.summary, "summary", MAX_SUMMARY_LENGTH);
    if (args.edit !== undefined && (!previous || args.code !== undefined)) throw new Error("Use either edit or code, not both");
    const { raw, bytes: rawBytes } = checkedCode(previous && args.edit !== undefined
      ? applyExactEdit(expandStoredHelpers(store.readRevisionSource(previous.id, previous.revision).code), args.edit)
      : args.code);
    const packages = allowedPackages(args.packages === undefined ? normalizePackageList(previous?.packages) : packageList(args.packages));
    const runSignal = trustedSignal(signal);
    const { code, validation } = await prepare(raw, packages, runSignal);
    runSignal.throwIfAborted();
    forgetDraft(sessionId);
    if (!validation.ok) {
      const base = previous && { id: previous.id, revision: previous.revision };
      const bytes = rawBytes + Buffer.byteLength(sessionId + title + summary + (base?.id ?? "") + packages.join(""));
      drafts.set(sessionId, { title, summary, packages: args.packages === undefined ? undefined : packages, code: raw, base, bytes });
      draftBytes += bytes;
      while (drafts.size > MAX_DRAFTS || draftBytes > MAX_DRAFT_BYTES) forgetDraft(drafts.keys().next().value!);
      return { ok: false as const, validation, hint: failureHelp(validation.error, raw) };
    }
    const draft = { title, summary, code, packages };
    const record = previous ? store.updateVisualizer(previous.id, draft, previous.revision) : store.createVisualizer({ ...draft, sessionId });
    ctx.events.emit(previous ? TOPICS.visualizerUpdated : TOPICS.visualizerCreated, record);
    return { ok: true as const, record, validation };
  }

  unregister.push(ctx.registerTools({ agents: AGENTS, create({ chatId }) {
    const write = (update: boolean) => async (_callId: string, input: Parameters<typeof requireRecord>[0], signal?: AbortSignal) => {
      const outcome = await save(input, chatId, update, signal ? AbortSignal.any([active, signal]) : active);
      if (!outcome.ok) {
        const { stage, error } = outcome.validation;
        return toolResult(
          `Validation failed (${stage}): ${error}\nFix it with ${TOOL_NAMES.update}: visualizerId "draft" and one edit {before, after}. The draft is kept, so don't resend the lesson.${outcome.hint}`,
          { stage, error },
        );
      }
      const { record, validation } = outcome;
      const details: MarimoToolDetails = {
        visualizerId: record.id, revision: record.revision, title: record.title, summary: record.summary,
        file: record.file, routeSlug: record.routeSlug, packages: record.packages,
        sessionId: chatId, validationMs: validation.durationMs, warnings: validation.warnings,
      };
      const warnText = validation.warnings.length ? `\nQuality checks:\n- ${validation.warnings.join("\n- ")}` : "";
      const sweep = validation.sliders ? `, ${validation.sliders} slider${validation.sliders === 1 ? "" : "s"} swept end to end` : "";
      return toolResult(
        `${update ? "Updated" : "Showing"} “${record.title}” (ID ${record.id}, revision ${record.revision}). Verified: run, layout${sweep}.${update ? "" : "\nName a control. Ask for a prediction, then let them try."}${warnText}`,
        details,
      );
    };
    return [
      { name: TOOL_NAMES.visualize, label: "Marimo visualizer", description: "Create, validate, and show a live Python visualizer.", parameters: VisualizeParams, execute: write(false) },
      { name: TOOL_NAMES.update, label: "Update visualizer", description: "Patch with unique {before,after} edit or code; give expectedRevision unless \"draft\".", parameters: UpdateParams, execute: write(true) },
      { name: TOOL_NAMES.read, label: "Read visualizer", description: "Read saved visualizer source or line window.", parameters: ReadParams, async execute(_callId, input, signal) {
        active.throwIfAborted(); signal?.throwIfAborted();
        const args = requireRecord(input), current = owned(args.visualizerId, chatId);
        const { code, ...record } = args.revision === undefined ? store.getVisualizerWithSource(current.id)
          : store.readRevisionSource(current.id, positive(args.revision, "revision"));
        if (args.startLine === undefined && args.lineCount === undefined) return toolResult(`${JSON.stringify(record)}\n${withoutHelpers(code)}`, record);
        const { code: selection, ...range } = lineWindow(code, args.startLine, args.lineCount);
        const details = { ...record, ...range };
        return toolResult(`${JSON.stringify(details)}\n${selection}`, details);
      } },
      { name: TOOL_NAMES.widgetHelp, label: "Widget help", description: "Get widget/helper recipes; omit names for index.", parameters: WidgetHelpParams, async execute(_callId, input, signal) {
        active.throwIfAborted(); signal?.throwIfAborted();
        const { widgets } = requireRecord(input);
        if (widgets !== undefined && (!Array.isArray(widgets) || widgets.some(name => !isString(name)))) throw new Error("Expected a list of widget names");
        return toolResult(getWidgetHelp(widgets), {});
      } },
      { name: TOOL_NAMES.installPackage, label: "Install packages", description: "Stage approved Python packages.", parameters: InstallParams, async execute(_callId, input, signal) {
        active.throwIfAborted(); signal?.throwIfAborted();
        const names = allowedPackages(packageList(requireRecord(input).packages, 1));
        const runSignal = trustedSignal(signal ? AbortSignal.any([active, signal]) : active);
        const status = await runtime.installPackages(names, runSignal);
        runSignal.throwIfAborted(); active.throwIfAborted(); signal?.throwIfAborted();
        const suffix = status.pendingPackages?.length ? "; staged changes require a restart in settings" : "";
        return toolResult(`Active packages: ${status.installedPackages.join(", ")}${suffix}`,
          { installedPackages: status.installedPackages, pendingPackages: status.pendingPackages ?? [] });
      } },
    ];
  } }));

  const restoring = new Map<string, Promise<RestoreVisualizerResult>>();

  function findTranscriptSteps(targetId: string, sessionHint?: string): TranscriptRevisionStep[] {
    const learning = ctx.learning;
    if (!learning) return [];
    const tried = new Set<string>();
    const inspect = (sessionId: string): TranscriptRevisionStep[] => {
      if (!sessionId || tried.has(sessionId)) return [];
      tried.add(sessionId);
      try { return extractVisualizerStepsFromChat(learning.getSession(sessionId), targetId); }
      catch { return []; }
    };
    const ids = sessionHint ? [sessionHint] : [];
    try { ids.push(...learning.listSessions().map(s => s.id)); } catch { /* unavailable */ }
    for (const id of ids) {
      const found = inspect(id);
      if (found.length) return found;
    }
    return [];
  }

  function reconstructStepSource(step: TranscriptRevisionStep, key: string, prevNormalized?: string, prevRaw?: string): string | undefined {
    if (step.rawCode !== undefined) return step.rawCode;
    if (!step.edits?.length) return undefined;
    let base = prevNormalized;
    if (base === undefined && step.revision > 1) {
      try { base = expandStoredHelpers(store.readRevisionSource(key, step.revision - 1).code); } catch { /* missing */ }
    }
    if (base === undefined && prevRaw === undefined) throw new Error(`Cannot reconstruct revision ${step.revision} without its base source.`);
    const applyChain = (src: string) => step.edits!.reduce<string>((acc, item) => applyExactEdit(acc, item), src);
    try { return applyChain(base ?? prevRaw!); }
    catch (firstError) {
      if (base !== undefined && prevRaw !== undefined && prevRaw !== base) return applyChain(prevRaw);
      throw firstError;
    }
  }

  async function restoreFromTranscript(key: string, requestedRevision: number, sessionHint: string | undefined, signal: AbortSignal): Promise<RestoreVisualizerResult> {
    if (store.isDeleted(key)) return { status: "deleted" };
    const existing = store.listVisualizers().find(item => item.id === key);
    if (existing && existing.revision >= requestedRevision) {
      try { store.readRevisionSource(key, requestedRevision); return { status: "restored", record: existing }; }
      catch { /* replay missing revision from transcript */ }
    }
    const steps = findTranscriptSteps(key, sessionHint);
    if (!steps.length) return { status: "not-found" };
    let head: VisualizerRecord | undefined = existing, prevNormalized: string | undefined, prevRaw: string | undefined;
    for (const step of steps) {
      signal.throwIfAborted();
      if (store.isDeleted(key)) return { status: "deleted" };
      const pkgs = allowedPackages(step.packages);
      const raw = reconstructStepSource(step, key, prevNormalized, prevRaw);
      if (raw === undefined) continue;
      checkedCode(raw);
      const { normalized, stored } = await normalizeStored(raw, signal);
      await ensureActivePackages(pkgs.filter(name => !DEFAULT_PKG_KEYS.has(pkgKey(name))), signal);
      if (store.isDeleted(key)) return { status: "deleted" };
      head = store.restoreVisualizer({
        id: step.id, revision: step.revision, slug: step.slug, title: step.title, summary: step.summary,
        packages: pkgs, sessionId: step.sessionId || sessionHint || null, routeSlug: step.routeSlug, file: step.file, code: stored,
      });
      prevNormalized = normalized; prevRaw = raw;
    }
    if (!head) return { status: "not-found" };
    if (!existing) ctx.events.emit(TOPICS.visualizerCreated, head);
    else if (head.revision > existing.revision) ctx.events.emit(TOPICS.visualizerUpdated, head);
    return { status: "restored", record: head };
  }

  const syncInstructions = (before: PluginSettings) => {
    if (active.aborted) return;
    try {
      if (before.preferOverDemo !== settings.preferOverDemo || before.trustLocalPython !== settings.trustLocalPython) {
        removeInstructions();
        if (!active.aborted) removeInstructions = ctx.registerInstructions({ agents: AGENTS, text: agentInstructions() });
      }
    } finally { if (!active.aborted) ctx.events.emit(TOPICS.settingsChanged, settings); }
  };

  function handle<R>(op: string, fn: (input: Parameters<typeof requireRecord>[0]) => R) {
    unregister.push(ctx.handle(op, input => { active.throwIfAborted(); return fn(input); }));
  }

  handle(RPC_OPS.getState, (): PluginStateSnapshot => ({
    settings, runtime: runtime.status, visualizers: store.listVisualizers(), deletedIds: store.listDeletedIds(),
  }));
  handle(RPC_OPS.getSource, input => {
    const args = requireRecord(input), key = requireId(args.id);
    return args.expectedRevision === undefined ? store.getVisualizerWithSource(key)
      : store.readRevisionSource(key, positive(args.expectedRevision, "expectedRevision"));
  });
  handle(RPC_OPS.restoreVisualizer, async (input): Promise<RestoreVisualizerResult> => {
    const signal = trustedSignal(active), args = requireRecord(input), key = requireId(args.id);
    const rev = args.revision === undefined ? 1 : positive(args.revision, "revision");
    const sessionHint = isString(args.sessionId) && args.sessionId.trim() ? args.sessionId.trim() : undefined;
    if (store.isDeleted(key)) return { status: "deleted" };
    const existingTask = restoring.get(key);
    if (existingTask) return existingTask;
    const task = restoreFromTranscript(key, rev, sessionHint, signal).finally(() => { if (restoring.get(key) === task) restoring.delete(key); });
    restoring.set(key, task);
    return task;
  });
  handle(RPC_OPS.runLearnerFork, async (input): Promise<LearnerForkResult> => {
    const signal = trustedSignal(active), args = requireRecord(input), baseId = requireId(args.id);
    const revision = positive(args.expectedRevision, "expectedRevision"), { raw } = checkedCode(args.code);
    const items = store.listVisualizers(), base = store.getVisualizer(baseId, items);
    if (base.forkOf) throw new Error("Choose a tutor visualizer as the fork base");
    store.readRevisionSource(baseId, revision);
    const previous = args.forkId === undefined ? undefined : store.getVisualizer(requireId(args.forkId), items);
    if (previous) {
      if (!previous.forkOf || previous.forkOf.id !== baseId || previous.forkOf.revision !== revision) throw new Error("Fork does not belong to this lesson revision");
      if (previous.revision !== positive(args.expectedForkRevision, "expectedForkRevision")) throw new Error("Stale fork revision");
    } else if (args.expectedForkRevision !== undefined) throw new Error("Expected a fork ID");
    const { title, summary, packages } = base;
    allowedPackages(packages);
    let prepared: Awaited<ReturnType<typeof prepare>>;
    try { prepared = await prepare(raw, packages, signal); }
    catch (cause) {
      signal.throwIfAborted();
      if (cause instanceof SyntaxError) return { ok: false, stage: "syntax", error: cause.message, warnings: [] };
      throw cause;
    }
    signal.throwIfAborted();
    const { code, validation } = prepared;
    if (!validation.ok) return { ok: false, stage: validation.stage, error: validation.error, warnings: validation.warnings };
    const draft = { title, summary, packages: allowedPackages(packages), code };
    const record = previous ? store.updateVisualizer(previous.id, draft, previous.revision)
      : store.createVisualizer({ ...draft, sessionId: null, forkOf: { id: baseId, revision } });
    ctx.events.emit(previous ? TOPICS.visualizerUpdated : TOPICS.visualizerCreated, record);
    return { ok: true, visualizerId: record.id, revision: record.revision, file: record.file, routeSlug: record.routeSlug, warnings: validation.warnings };
  });
  handle(RPC_OPS.exportVisualizer, async (input): Promise<ExportResult> => {
    const args = requireRecord(input), key = requireId(args.id), format = args.format;
    if (!isExportFormat(format)) throw new Error("Invalid export format");
    const record = store.getVisualizer(key);
    const revision = args.expectedRevision === undefined ? record.revision : positive(args.expectedRevision, "expectedRevision");
    const { code: storedCode, file } = store.readRevisionSource(key, revision);
    const code = expandStoredHelpers(storedCode), filename = exportFilename(file, format);
    if (format === "py") return { format, filename, mimeType: "text/x-python;charset=utf-8", content: code };
    if (format === "ipynb") return { format, filename, mimeType: "application/x-ipynb+json", content: marimoToIpynb(code, record.title) };
    const signal = trustedSignal(active);
    const content = await runtime.exportNotebook(code, format, signal);
    signal.throwIfAborted();
    return { format, filename, mimeType: "text/html;charset=utf-8", content };
  });
  handle(RPC_OPS.deleteVisualizer, input => {
    requireStopped();
    const args = requireRecord(input), key = requireId(args.id);
    const outcome = store.deleteVisualizer(key, positive(args.expectedRevision, "expectedRevision"));
    ctx.events.emit(TOPICS.visualizerDeleted, { id: key });
    return { id: key, ...outcome };
  });
  handle(RPC_OPS.pruneRevisions, () => { requireStopped(); return store.pruneRevisions({ keep: KEPT_REVISIONS, quiescent: true }); });
  handle(RPC_OPS.ensureReady, () => { trusted(); return runtime.ensureStarted(settings); });
  handle(RPC_OPS.restart, () => {
    trusted();
    return settingsQueue.then(() => { active.throwIfAborted(); trusted(); allowedPackages(runtime.status.pendingPackages ?? []); return runtime.restart(settings); });
  });
  handle(RPC_OPS.updateSettings, input => {
    const transition = settingsQueue.then(async () => {
      active.throwIfAborted();
      const before = settings;
      settings = store.saveSettings(requireRecord(input).patch);
      if (before.trustLocalPython && !settings.trustLocalPython) { trustScope.abort(); trustScope = new AbortController(); suspendVerified = false; }
      if (!before.trustLocalPython && settings.trustLocalPython) { suspendVerified = false; runtime.resume(); }
      try {
        if (!settings.trustLocalPython && !suspendVerified) { await runtime.suspend(); suspendVerified = true; }
        try { await runtime.updateSettings(settings); }
        catch (cause) { throw new Error("Preferences saved, but runtime maintenance failed. Check the pending batch in settings and retry Discard staged packages before restarting.", { cause }); }
      } finally { syncInstructions(before); }
      return settings;
    });
    settingsQueue = transition.then(() => {}, () => {});
    return transition;
  });
  handle(RPC_OPS.discardStagedPackages, () => runtime.discardStagedPackages());
  handle(RPC_OPS.installPackages, input => runtime.installPackages(allowedPackages(normalizePackageList(requireRecord(input).packages)), trustedSignal(active)));

  return dispose;
}
