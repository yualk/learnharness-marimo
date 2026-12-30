/**
 * Shared types, constants, and pure validation guards for the Marimo Visualizer plugin.
 * Browser- and Node-safe (no node:* imports).
 */

export const PLUGIN_ID = "marimo-visualizer" as const;
export const SETTINGS_VERSION = 1 as const;
export const VISUALIZER_STORE_VERSION = 1 as const;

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

export type ThemeMode = "auto" | "light" | "dark";
export type RuntimePhase = "idle" | "bootstrapping" | "starting" | "ready" | "error";

interface Preferences {
  trustLocalPython: boolean;
  allowedExtraPackages: string[];
  preferOverDemo: boolean;
  includeCode: boolean;
  themeMode: ThemeMode;
  sessionTtlSeconds: number;
}

export interface PluginSettings extends Preferences {
  version: typeof SETTINGS_VERSION;
  revision: number;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  version: 1,
  revision: 0,
  trustLocalPython: false,
  allowedExtraPackages: [],
  preferOverDemo: true,
  includeCode: true,
  themeMode: "auto",
  sessionTtlSeconds: 300,
};

export interface RuntimeStatus {
  phase: RuntimePhase;
  port: number | null;
  baseUrl: string | null;
  venvReady: boolean;
  packageManager?: "uv" | "pip" | null;
  marimoVersion: string | null;
  installedPackages: string[];
  pendingPackages?: string[];
  /** Running server uses older session retention / source settings. */
  restartRequired?: boolean;
  progressMessage: string | null;
  error: string | null;
}

export interface VisualizerRecord {
  id: string;
  revision: number;
  slug: string;
  title: string;
  summary: string;
  sessionId: string | null;
  /** If set, this record is a learner-edited fork of a tutor visualizer (never mutated by tutor tools). */
  forkOf?: { id: string; revision: number };
  packages: string[];
  /** Relative filename under notebooks/, e.g. "gradient-descent-abc123-v1.py". */
  file: string;
  /** Route stem under /nb/, e.g. "gradient-descent-abc123-v1". */
  routeSlug: string;
  createdAt: string;
  updatedAt: string;
}

export type ExportFormat = "py" | "ipynb" | "html-static" | "html-wasm";

export interface ExportResult {
  format: ExportFormat;
  filename: string;
  mimeType: string;
  content: string;
}

export interface LearnerForkResult {
  ok: boolean;
  visualizerId?: string;
  revision?: number;
  routeSlug?: string;
  file?: string;
  stage?: ValidationResult["stage"];
  error?: string;
  warnings?: string[];
}

export interface VisualizerWithSource extends VisualizerRecord {
  code: string;
}

/** Pruning keeps this many of a lesson's newest revisions, so chat cards can rely on them. */
export const KEPT_REVISIONS = 5;

export type RevisionSource = Pick<VisualizerWithSource, "id" | "file" | "routeSlug" | "revision" | "code">;

export interface PluginStateSnapshot {
  settings: PluginSettings;
  runtime: RuntimeStatus;
  visualizers: VisualizerRecord[];
  /** Visualizer IDs explicitly deleted on this device (must never auto-restore from chat transcripts). */
  deletedIds?: string[];
}

export interface RestoreVisualizerResult {
  status: "restored" | "deleted" | "not-found";
  record?: VisualizerRecord;
}

export interface MarimoToolDetails {
  visualizerId: string;
  revision: number;
  title: string;
  summary: string;
  routeSlug: string;
  file: string;
  packages: string[];
  sessionId: string;
  validationMs: number;
  warnings: string[];
}

export interface ValidationResult {
  ok: boolean;
  stage?: "syntax" | "marimo" | "runtime" | "layout" | "server";
  error?: string;
  warnings: string[];
  /** Sliders moved through their range without an error. */
  sliders?: number;
  durationMs: number;
}

export const DEFAULT_ML_PACKAGES = [
  "marimo",
  "uvicorn",
  "starlette",
  "numpy",
  "altair",
  "plotly",
  "matplotlib",
  "scipy",
  "scikit-learn",
  "pandas",
  "networkx",
  "wigglystuff",
] as const;

export const DEFAULT_PACKAGES = DEFAULT_ML_PACKAGES;

export const MAX_CODE_BYTES = 200_000;
export const MAX_TITLE_LENGTH = 120;
export const MAX_SUMMARY_LENGTH = 400;
export const MAX_PACKAGES_PER_CALL = 8;

const VISUALIZER_ID_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
const PACKAGE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ROUTE_SLUG_RE = /^[a-z0-9][a-z0-9-]{2,80}$/;

export function stripBom(source: string): string {
  return source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
}

export function isValidVisualizerId(id: unknown): id is string {
  return typeof id === "string" && VISUALIZER_ID_RE.test(id);
}

export function isValidRouteSlug(slug: unknown): slug is string {
  return typeof slug === "string" && ROUTE_SLUG_RE.test(slug);
}

export function isValidPackageName(name: unknown): name is string {
  if (typeof name !== "string") return false;
  const trimmed = name.trim();
  if (!PACKAGE_NAME_RE.test(trimmed)) return false;
  if (trimmed.startsWith("-") || trimmed.includes("..")) return false;
  return true;
}

export function normalizePackageList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    if (!isValidPackageName(item)) {
      throw new Error(`Invalid Python package name: ${String(item)}`);
    }
    const clean = item.trim().toLowerCase();
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
    if (out.length > MAX_PACKAGES_PER_CALL) {
      throw new Error(`Too many packages requested at once (max ${MAX_PACKAGES_PER_CALL}).`);
    }
  }
  return out;
}

export function slugifyTitle(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return base || "visualizer";
}

export function buildNotebookUrl(
  baseUrl: string,
  routeSlug: string,
  embed = true,
  theme?: "light" | "dark",
  inline = false,
): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const params = new URLSearchParams();
  if (embed) {
    params.set("embed", "true");
    params.set("show-chrome", "false");
  }
  if (inline) {
    params.set("inline", "1");
  }
  if (theme === "light" || theme === "dark") {
    params.set("theme", theme);
  }
  const qs = params.toString();
  return `${cleanBase}/nb/${encodeURIComponent(routeSlug)}/${qs ? `?${qs}` : ""}`;
}

export function parseSettings(raw: unknown): PluginSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Settings must be a JSON object.");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== SETTINGS_VERSION) {
    throw new Error(`Unsupported settings version: ${String(obj.version)}`);
  }
  const revision =
    typeof obj.revision === "number" && Number.isSafeInteger(obj.revision) && obj.revision >= 0
      ? obj.revision
      : 0;
  return { version: SETTINGS_VERSION, revision, ...normalizeSettings(obj) };
}

export function normalizeSettings(raw: unknown): Preferences {
  const patch = parseSettingsPatch(raw);
  return {
    trustLocalPython: patch.trustLocalPython ?? false,
    allowedExtraPackages: patch.allowedExtraPackages ?? [],
    preferOverDemo: patch.preferOverDemo ?? DEFAULT_SETTINGS.preferOverDemo,
    includeCode: patch.includeCode ?? DEFAULT_SETTINGS.includeCode,
    themeMode: patch.themeMode ?? DEFAULT_SETTINGS.themeMode,
    sessionTtlSeconds: patch.sessionTtlSeconds ?? DEFAULT_SETTINGS.sessionTtlSeconds,
  };
}

export function parseSettingsPatch(raw: unknown): Partial<Preferences> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Settings patch must be an object.");
  }
  const obj = raw as Record<string, unknown>;
  const patch: Partial<Preferences> = {};
  if (obj.trustLocalPython !== undefined) {
    if (typeof obj.trustLocalPython !== "boolean") throw new Error("trustLocalPython must be boolean");
    patch.trustLocalPython = obj.trustLocalPython;
  }
  if (obj.allowedExtraPackages !== undefined) {
    if (!Array.isArray(obj.allowedExtraPackages)) throw new Error("Expected an extra package list");
    patch.allowedExtraPackages = normalizePackageList(obj.allowedExtraPackages);
  }
  if (obj.preferOverDemo !== undefined) {
    if (typeof obj.preferOverDemo !== "boolean") throw new Error("preferOverDemo must be boolean");
    patch.preferOverDemo = obj.preferOverDemo;
  }
  if (obj.includeCode !== undefined) {
    if (typeof obj.includeCode !== "boolean") throw new Error("includeCode must be boolean");
    patch.includeCode = obj.includeCode;
  }
  if (obj.themeMode !== undefined) {
    if (obj.themeMode !== "auto" && obj.themeMode !== "light" && obj.themeMode !== "dark") {
      throw new Error("themeMode must be auto, light, or dark");
    }
    patch.themeMode = obj.themeMode;
  }
  if (obj.sessionTtlSeconds !== undefined) {
    if (
      typeof obj.sessionTtlSeconds !== "number" ||
      !Number.isFinite(obj.sessionTtlSeconds) ||
      obj.sessionTtlSeconds < 30 ||
      obj.sessionTtlSeconds > 3600
    ) {
      throw new Error("sessionTtlSeconds must be between 30 and 3600");
    }
    patch.sessionTtlSeconds = Math.round(obj.sessionTtlSeconds);
  }
  return patch;
}

export function isMarimoToolDetails(value: unknown): value is MarimoToolDetails {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    isValidVisualizerId(v.visualizerId) &&
    typeof v.revision === "number" &&
    typeof v.title === "string" &&
    isValidRouteSlug(v.routeSlug)
  );
}
