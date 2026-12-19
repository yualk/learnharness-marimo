import type { PluginBackendContext, PluginTools } from "learnharness-plugin-api";
import type { TSchema } from "typebox";
import { MAX_CODE_BYTES, MAX_PACKAGES_PER_CALL, MAX_SUMMARY_LENGTH, MAX_TITLE_LENGTH,
  RPC_OPS, TOOL_NAMES, TOPICS, isValidVisualizerId, normalizePackageList,
  type MarimoToolDetails, type PluginStateSnapshot } from "./contract.ts";
import { normalizeNotebookSource } from "./helpers.ts";
import { buildTeacherInstructions, getWidgetHelp } from "./instructions.ts";
import { MarimoRuntime } from "./marimo-server.ts";
import { Store } from "./store.ts";

const objSchema = (properties: Record<string, unknown>, required: string[] = []): TSchema =>
  (required.length ? { type: "object", properties, required } : { type: "object", properties }) as unknown as TSchema;
const title = { type: "string", minLength: 1, maxLength: MAX_TITLE_LENGTH };
const summary = { type: "string", minLength: 1, maxLength: MAX_SUMMARY_LENGTH };
const code = { type: "string", description: "Marimo Python cells or complete notebook, without Markdown fences." };
const packages = { type: "array", items: { type: "string" }, maxItems: MAX_PACKAGES_PER_CALL, minItems: 1 };
const visualizerId = { type: "string" };

function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Expected an object");
  return input as Record<string, unknown>;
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

function result(message: string, details: unknown) {
  return { content: [{ type: "text" as const, text: message }], details };
}

export function activate(ctx: PluginBackendContext): () => Promise<void> {
  const store = new Store(ctx.dataDirectory);
  let settings = store.loadSettings();
  const runtime = new MarimoRuntime(ctx.dataDirectory, status => ctx.events.emit(TOPICS.runtimeStatus, status), settings);
  const agents: PluginTools["agents"] = ["teacher", "practice"];
  const unregister: Array<() => void> = [];
  const lifetime = new AbortController();
  const active = AbortSignal.any([ctx.signal, lifetime.signal]);
  let disposal: Promise<void> | undefined;
  const dispose = () => {
    if (!disposal) {
      lifetime.abort();
      disposal = runtime.dispose();
      for (const off of unregister.reverse()) off();
    }
    return disposal;
  };
  ctx.cleanup(dispose);
  active.throwIfAborted();
  let removeInstructions = ctx.registerInstructions({ agents, text: buildTeacherInstructions(settings) });
  unregister.push(() => removeInstructions());
  // Quietly warm the local ASGI server if the venv is already prepared (zero network transfer).
  if (runtime.status.venvReady) void runtime.ensureStarted(settings).catch(() => {});

  async function save(input: unknown, sessionId: string | null, update: boolean, signal: AbortSignal) {
    signal.throwIfAborted();
    const args = object(input);
    const previous = update ? store.getVisualizer(id(args.visualizerId)) : undefined;
    const title = text(args.title === undefined ? previous?.title : args.title, "title", MAX_TITLE_LENGTH);
    const summary = text(args.summary === undefined ? previous?.summary : args.summary, "summary", MAX_SUMMARY_LENGTH);
    const sizeError = `Expected 1–${MAX_CODE_BYTES} bytes of Python code`;
    if (typeof args.code !== "string" || Buffer.byteLength(args.code) > MAX_CODE_BYTES) throw new Error(sizeError);
    const { code } = normalizeNotebookSource(args.code);
    if (!code.trim() || Buffer.byteLength(code) > MAX_CODE_BYTES) throw new Error(sizeError);
    if (args.packages !== undefined && !Array.isArray(args.packages)) throw new Error("Expected a package list");
    const packages = normalizePackageList(args.packages ?? previous?.packages);
    if (packages.length) {
      await runtime.installPackages(packages, signal);
      signal.throwIfAborted();
    }
    const validation = await runtime.validateCode(code, signal);
    signal.throwIfAborted();
    if (!validation.ok) return { validation };
    if (previous && store.getVisualizer(previous.id).revision !== previous.revision) {
      throw new Error("Visualizer changed during validation. Read the latest revision and retry.");
    }
    const draft = { title, summary, code, packages };
    const record = previous ? store.updateVisualizer(previous.id, draft) : store.createVisualizer({ ...draft, sessionId });
    ctx.events.emit(previous ? TOPICS.visualizerUpdated : TOPICS.visualizerCreated, record);
    return { record, validation };
  }

  unregister.push(ctx.registerTools({ agents, create({ chatId }) {
    const write = (update: boolean) => async (_callId: string, input: unknown, signal?: AbortSignal) => {
      const tool = update ? TOOL_NAMES.update : TOOL_NAMES.visualize;
      const { record, validation } = await save(input, chatId, update, signal ? AbortSignal.any([active, signal]) : active);
      if (!record) {
        const { stage, error } = validation;
        return result(`Validation failed (${stage}): ${error}\nFix the code and call ${tool} again.`, { stage, error });
      }
      const details: MarimoToolDetails = { visualizerId: record.id, revision: record.revision, title: record.title,
        summary: record.summary, file: record.file, routeSlug: record.routeSlug, packages: record.packages,
        sessionId: chatId, validationMs: validation.durationMs, warnings: validation.warnings };
      return result(`${update ? "Updated" : "Created"} “${record.title}” (ID ${record.id}, revision ${record.revision}).`, details);
    };
    return [
      { name: TOOL_NAMES.visualize, label: "Interactive marimo visualizer",
        description: "Create and display a verified interactive Python visualizer inline in the lesson (preferred replacement for demo: graphs/networks, clustering, plots, simulations, math, algorithms, physics, statistics, and ML).",
        parameters: objSchema({ title, summary, code, packages }, ["title", "summary", "code"]), execute: write(false) },
      { name: TOOL_NAMES.update, label: "Update marimo visualizer", description: "Validate a complete replacement notebook and update an existing visualizer in place.",
        parameters: objSchema({ visualizerId, code, title, summary, packages }, ["visualizerId", "code"]), execute: write(true) },
      { name: TOOL_NAMES.read, label: "Read marimo visualizer", description: "Read current notebook metadata and Python source.",
        parameters: objSchema({ visualizerId }, ["visualizerId"]), async execute(_callId, input, signal) {
          active.throwIfAborted(); signal?.throwIfAborted();
          const { code, ...record } = store.getVisualizerWithSource(id(object(input).visualizerId));
          return result(`${JSON.stringify(record)}\n${code}`, record);
        } },
      { name: TOOL_NAMES.widgetHelp, label: "Marimo widget help",
        description: "Look up verified widget constructors, traits and pitfalls for wigglystuff, marimo, plotting and layout. Omit names for an index.",
        parameters: objSchema({ widgets: { type: "array", items: { type: "string" } } }), async execute(_callId, input, signal) {
          active.throwIfAborted(); signal?.throwIfAborted();
          const { widgets } = object(input);
          if (widgets !== undefined && (!Array.isArray(widgets) || widgets.some(name => typeof name !== "string"))) {
            throw new Error("Expected a list of widget names");
          }
          return result(getWidgetHelp(widgets), {});
        } },
      { name: TOOL_NAMES.installPackage, label: "Install Python packages", description: "Install Python packages by plain distribution name into the plugin environment.",
        parameters: objSchema({ packages }, ["packages"]), async execute(_callId, input, signal) {
          active.throwIfAborted(); signal?.throwIfAborted();
          const { installedPackages } = await runtime.installPackages(normalizePackageList(object(input).packages),
            signal ? AbortSignal.any([active, signal]) : active);
          active.throwIfAborted(); signal?.throwIfAborted();
          return result(`Installed packages: ${installedPackages.join(", ")}`, { installedPackages });
        } },
    ];
  } }));

  const handlers: Record<typeof RPC_OPS[keyof typeof RPC_OPS], (input: unknown) => unknown> = {
    [RPC_OPS.getState]: (): PluginStateSnapshot => ({ settings, runtime: runtime.status, visualizers: store.listVisualizers() }),
    [RPC_OPS.getSource]: input => store.getVisualizerWithSource(id(object(input).id)),
    [RPC_OPS.ensureReady]: () => runtime.ensureStarted(settings),
    [RPC_OPS.restart]: () => runtime.restart(settings),
    [RPC_OPS.updateSettings]: async input => {
      const before = settings;
      settings = store.saveSettings(object(input).patch);
      if (before.preferOverDemo !== settings.preferOverDemo) {
        removeInstructions();
        removeInstructions = ctx.registerInstructions({ agents, text: buildTeacherInstructions(settings) });
      }
      ctx.events.emit(TOPICS.settingsChanged, settings);
      if (before.includeCode !== settings.includeCode || before.sessionTtlSeconds !== settings.sessionTtlSeconds) {
        await runtime.updateSettings(settings);
      }
      return settings;
    },
    [RPC_OPS.installPackages]: input => runtime.installPackages(normalizePackageList(object(input).packages), active),
  };
  for (const [name, handler] of Object.entries(handlers)) {
    unregister.push(ctx.handle(name, input => { active.throwIfAborted(); return handler(input); }));
  }
  return dispose;
}
