/**
 * Shared schemas, closed discriminated unions, and boundary decoders.
 * Browser- and Node-safe (no node:* imports).
 */
import { Type, type Static } from "typebox";
import { Check } from "typebox/value";

export const PLUGIN_ID = "marimo-visualizer" as const;
export const SETTINGS_VERSION = 1 as const;
export const VISUALIZER_STORE_VERSION = 1 as const;
export const KEPT_REVISIONS = 5;
export const MAX_CODE_BYTES = 200_000;
export const MAX_TITLE_LENGTH = 120;
export const MAX_SUMMARY_LENGTH = 400;
export const MAX_PACKAGES_PER_CALL = 8;

export const TOOL_NAMES = {
  visualize: "marimo_visualize",
  update: "marimo_update_visualizer",
  read: "marimo_read_visualizer",
  widgetHelp: "marimo_widget_help",
  installPackage: "marimo_install_package",
} as const;

export const RPC_OPS = {
  getState: "get-state",
  getSource: "get-source",
  runLearnerFork: "run-learner-fork",
  exportVisualizer: "export-visualizer",
  restoreVisualizer: "restore-visualizer",
  deleteVisualizer: "delete-visualizer",
  pruneRevisions: "prune-revisions",
  ensureReady: "ensure-ready",
  restart: "restart",
  updateSettings: "update-settings",
  installPackages: "install-packages",
  discardStagedPackages: "discard-staged-packages",
} as const;

export const TOPICS = {
  runtimeStatus: "runtime-status",
  settingsChanged: "settings-changed",
  visualizerCreated: "visualizer-created",
  visualizerUpdated: "visualizer-updated",
  visualizerDeleted: "visualizer-deleted",
} as const;

export const DEFAULT_ML_PACKAGES = [
  "marimo", "uvicorn", "starlette", "numpy", "altair", "plotly",
  "matplotlib", "scipy", "scikit-learn", "pandas", "networkx", "wigglystuff",
] as const;
export const DEFAULT_PACKAGES = DEFAULT_ML_PACKAGES;

const VISUALIZER_ID_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
const PACKAGE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ROUTE_SLUG_RE = /^[a-z0-9][a-z0-9-]{2,80}$/;

export const StringSchema = Type.String();
export const NumberSchema = Type.Number();
export const BooleanSchema = Type.Boolean();
const PlainObjectSchema = Type.Record(Type.String(), Type.Any());
const ThemeModeSchema = Type.Union([Type.Literal("auto"), Type.Literal("light"), Type.Literal("dark")]);
const ExportFormatSchema = Type.Union([Type.Literal("py"), Type.Literal("ipynb"), Type.Literal("html-static"), Type.Literal("html-wasm")]);
const ValidationStageSchema = Type.Union([Type.Literal("syntax"), Type.Literal("marimo"), Type.Literal("runtime"), Type.Literal("layout"), Type.Literal("server")]);
const ForkOfSchema = Type.Object({ id: Type.String(), revision: Type.Integer({ minimum: 1 }) });

export const VisualizerRecordSchema = Type.Object({
  id: Type.String(),
  revision: Type.Integer({ minimum: 1 }),
  slug: Type.String(),
  title: Type.String(),
  summary: Type.String(),
  sessionId: Type.Union([Type.String(), Type.Null()]),
  forkOf: Type.Optional(ForkOfSchema),
  packages: Type.Array(Type.String()),
  file: Type.String(),
  routeSlug: Type.String(),
  createdAt: Type.String(),
  updatedAt: Type.String(),
});

const RuntimeBase = {
  venvReady: Type.Boolean(),
  packageManager: Type.Optional(Type.Union([Type.Literal("uv"), Type.Literal("pip"), Type.Null()])),
  marimoVersion: Type.Union([Type.String(), Type.Null()]),
  installedPackages: Type.Array(Type.String()),
  pendingPackages: Type.Optional(Type.Array(Type.String())),
  restartRequired: Type.Optional(Type.Boolean()),
  offlinePatchWarnings: Type.Optional(Type.Array(Type.String())),
  progressMessage: Type.Union([Type.String(), Type.Null()]),
  error: Type.Union([Type.String(), Type.Null()]),
};
export const RuntimeStatusSchema = Type.Union([
  Type.Object({ ...RuntimeBase, phase: Type.Union([Type.Literal("idle"), Type.Literal("bootstrapping"), Type.Literal("error")]), port: Type.Null(), baseUrl: Type.Null() }),
  Type.Object({ ...RuntimeBase, phase: Type.Literal("starting"), port: Type.Union([Type.Number(), Type.Null()]), baseUrl: Type.Null() }),
  Type.Object({ ...RuntimeBase, phase: Type.Literal("ready"), port: Type.Union([Type.Number(), Type.Null()]), baseUrl: Type.Union([Type.String(), Type.Null()]) }),
]);

export const ValidationResultSchema = Type.Union([
  Type.Object({ ok: Type.Literal(true), warnings: Type.Array(Type.String()), sliders: Type.Optional(Type.Number()), durationMs: Type.Number() }),
  Type.Object({ ok: Type.Literal(false), stage: ValidationStageSchema, error: Type.String(), warnings: Type.Array(Type.String()), durationMs: Type.Number() }),
]);

const MarimoToolDetailsSchema = Type.Object({
  visualizerId: Type.String(),
  revision: Type.Number(),
  title: Type.String(),
  routeSlug: Type.String(),
});
const DeletedPayloadSchema = Type.Object({ id: Type.String() });
const ErrnoSchema = Type.Object({ code: Type.String() });
const BridgeMsgSchema = Type.Union([
  Type.Object({ type: Type.Union([Type.Literal("lh-marimo-ready"), Type.Literal("lh-marimo-escape"), Type.Literal("lh-marimo-rendered"), Type.Literal("lh-marimo-settled")]) }),
  Type.Object({ type: Type.Literal("lh-marimo-step"), step: Type.Union([Type.Literal(1), Type.Literal(-1)]) }),
  Type.Object({ type: Type.Union([Type.Literal("lh-marimo-paint"), Type.Literal("lh-marimo-painted")]), height: Type.Optional(Type.Number()) }),
  Type.Object({ type: Type.Literal("lh-marimo-disconnected"), reason: Type.Optional(Type.String()) }),
  Type.Object({ type: Type.Union([Type.Literal("lh-marimo-height"), Type.Literal("lh-marimo-resize")]), height: Type.Number({ exclusiveMinimum: 0 }) }),
  Type.Object({ type: Type.Literal("lh-marimo-error"), message: Type.Optional(Type.String()) }),
]);

export type ThemeMode = Static<typeof ThemeModeSchema>;
export type ExportFormat = Static<typeof ExportFormatSchema>;
export type ValidationStage = Static<typeof ValidationStageSchema>;
export type VisualizerRecord = Static<typeof VisualizerRecordSchema>;
export type RuntimeStatus = Static<typeof RuntimeStatusSchema>;
export type RuntimePhase = RuntimeStatus["phase"];
export type ValidationResult = Static<typeof ValidationResultSchema>;
export type BridgeMessage = Static<typeof BridgeMsgSchema>;

export interface Preferences {
  trustLocalPython: boolean;
  allowedExtraPackages: string[];
  preferOverDemo: boolean;
  includeCode: boolean;
  themeMode: ThemeMode;
  sessionTtlSeconds: number;
}
export type SettingsPatch = Partial<Preferences>;
export interface PluginSettings extends Preferences { version: typeof SETTINGS_VERSION; revision: number }
export interface VisualizerWithSource extends VisualizerRecord { code: string }
export type RevisionSource = Pick<VisualizerWithSource, "id" | "file" | "routeSlug" | "revision" | "code">;
export interface ExportResult { format: ExportFormat; filename: string; mimeType: string; content: string }
export type LearnerForkResult =
  | { ok: true; visualizerId: string; revision: number; routeSlug: string; file: string; warnings: string[] }
  | { ok: false; stage: ValidationStage; error: string; warnings: string[] };
export type RestoreVisualizerResult =
  | { status: "restored"; record: VisualizerRecord }
  | { status: "deleted" }
  | { status: "not-found" };
export interface PluginStateSnapshot {
  settings: PluginSettings;
  runtime: RuntimeStatus;
  visualizers: VisualizerRecord[];
  deletedIds?: string[] | undefined;
}
export type MarimoToolDetails = {
  visualizerId: string; revision: number; title: string; summary: string; routeSlug: string;
  file: string; packages: string[]; sessionId: string; validationMs: number; warnings: string[];
};
export type PluginEvent =
  | { topic: typeof TOPICS.runtimeStatus; data: RuntimeStatus }
  | { topic: typeof TOPICS.settingsChanged; data: PluginSettings }
  | { topic: typeof TOPICS.visualizerCreated | typeof TOPICS.visualizerUpdated; data: VisualizerRecord }
  | { topic: typeof TOPICS.visualizerDeleted; data: { id: string } };

export const DEFAULT_SETTINGS: PluginSettings = {
  version: 1, revision: 0, trustLocalPython: false, allowedExtraPackages: [],
  preferOverDemo: true, includeCode: true, themeMode: "auto", sessionTtlSeconds: 300,
};

export const stripBom = (source: string) => (source.charCodeAt(0) === 0xfeff ? source.slice(1) : source);
export const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
export const errnoCode = (cause: unknown) => (Check(ErrnoSchema, cause) ? cause.code : undefined);
export const isString = <T>(v: T): v is Extract<T, string> => Check(StringSchema, v);
export const isNumber = <T>(v: T): v is Extract<T, number> => Check(NumberSchema, v);
export const isBoolean = <T>(v: T): v is Extract<T, boolean> => Check(BooleanSchema, v);
export const isThemeMode = <T>(v: T): v is Extract<T, ThemeMode> => Check(ThemeModeSchema, v);
export const isExportFormat = <T>(v: T): v is Extract<T, ExportFormat> => Check(ExportFormatSchema, v);
export const isValidVisualizerId = <T>(id: T): id is Extract<T, string> => isString(id) && VISUALIZER_ID_RE.test(id);
export const isValidRouteSlug = <T>(slug: T): slug is Extract<T, string> => isString(slug) && ROUTE_SLUG_RE.test(slug);
export const isValidPackageName = <T>(name: T): name is Extract<T, string> =>
  isString(name) && PACKAGE_NAME_RE.test(name.trim()) && !name.trim().startsWith("-") && !name.includes("..");
export const slugifyTitle = (title: string) =>
  title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36) || "visualizer";

export function normalizePackageList<T>(input: T): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  for (const item of input) {
    if (!isValidPackageName(item)) throw new Error(`Invalid Python package name: ${String(item)}`);
    seen.add(item.trim().toLowerCase());
    if (seen.size > MAX_PACKAGES_PER_CALL) throw new Error(`Too many packages requested at once (max ${MAX_PACKAGES_PER_CALL}).`);
  }
  return [...seen];
}

export function buildNotebookUrl(baseUrl: string, routeSlug: string, embed = true, theme?: "light" | "dark", inline = false): string {
  const params = new URLSearchParams();
  if (embed) { params.set("embed", "true"); params.set("show-chrome", "false"); }
  if (inline) params.set("inline", "1");
  if (theme) params.set("theme", theme);
  const qs = params.toString();
  return `${baseUrl.replace(/\/+$/, "")}/nb/${encodeURIComponent(routeSlug)}/${qs ? `?${qs}` : ""}`;
}

export function parseSettings<T>(raw: T): PluginSettings {
  if (!Check(PlainObjectSchema, raw)) throw new Error("Settings must be a JSON object.");
  if (raw.version !== SETTINGS_VERSION) throw new Error(`Unsupported settings version: ${String(raw.version)}`);
  const revision = isNumber(raw.revision) && Number.isSafeInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0;
  return { version: SETTINGS_VERSION, revision, ...normalizeSettings(raw) };
}

export function normalizeSettings<T>(raw: T): Preferences {
  const patch = parseSettingsPatch(raw);
  return {
    trustLocalPython: patch.trustLocalPython ?? DEFAULT_SETTINGS.trustLocalPython,
    allowedExtraPackages: patch.allowedExtraPackages ?? [...DEFAULT_SETTINGS.allowedExtraPackages],
    preferOverDemo: patch.preferOverDemo ?? DEFAULT_SETTINGS.preferOverDemo,
    includeCode: patch.includeCode ?? DEFAULT_SETTINGS.includeCode,
    themeMode: patch.themeMode ?? DEFAULT_SETTINGS.themeMode,
    sessionTtlSeconds: patch.sessionTtlSeconds ?? DEFAULT_SETTINGS.sessionTtlSeconds,
  };
}

export function parseSettingsPatch<T>(raw: T): SettingsPatch {
  if (!Check(PlainObjectSchema, raw)) throw new Error("Settings patch must be an object.");
  const patch: SettingsPatch = {};
  for (const key of ["trustLocalPython", "preferOverDemo", "includeCode"] as const) {
    if (raw[key] === undefined) continue;
    if (!isBoolean(raw[key])) throw new Error(`${key} must be boolean`);
    patch[key] = raw[key];
  }
  if (raw.allowedExtraPackages !== undefined) {
    if (!Array.isArray(raw.allowedExtraPackages)) throw new Error("Expected an extra package list");
    patch.allowedExtraPackages = normalizePackageList(raw.allowedExtraPackages);
  }
  if (raw.themeMode !== undefined) {
    if (!isThemeMode(raw.themeMode)) throw new Error("themeMode must be auto, light, or dark");
    patch.themeMode = raw.themeMode;
  }
  if (raw.sessionTtlSeconds !== undefined) {
    if (!isNumber(raw.sessionTtlSeconds) || !Number.isFinite(raw.sessionTtlSeconds) || raw.sessionTtlSeconds < 30 || raw.sessionTtlSeconds > 3600) {
      throw new Error("sessionTtlSeconds must be between 30 and 3600");
    }
    patch.sessionTtlSeconds = Math.round(raw.sessionTtlSeconds);
  }
  return patch;
}

export function isMarimoToolDetails<T>(value: T): value is T & MarimoToolDetails {
  return Check(MarimoToolDetailsSchema, value) && isValidVisualizerId(value.visualizerId) && isValidRouteSlug(value.routeSlug);
}

export function parseBridgeMessage<T>(value: T): BridgeMessage | null {
  return Check(BridgeMsgSchema, value) ? value : null;
}

export function parsePluginEvent<T>(topic: string, data: T): PluginEvent | null {
  switch (topic) {
    case TOPICS.runtimeStatus:
      return Check(RuntimeStatusSchema, data) ? { topic, data } : null;
    case TOPICS.settingsChanged:
      try { return { topic, data: parseSettings(data) }; }
      catch { return null; }
    case TOPICS.visualizerCreated:
    case TOPICS.visualizerUpdated:
      return Check(VisualizerRecordSchema, data) ? { topic, data } : null;
    case TOPICS.visualizerDeleted:
      return Check(DeletedPayloadSchema, data) ? { topic, data } : null;
    default:
      return null;
  }
}
