// Notebook text operations: exact edits, helper stripping, offline normalization, .ipynb export, transcript recovery.
import { spawnSync } from "node:child_process";
import { Type, type Static } from "typebox";
import { Check } from "typebox/value";
import {
  MAX_CODE_BYTES, TOOL_NAMES, errnoCode, isMarimoToolDetails, isNumber, isString,
  isValidRouteSlug, isValidVisualizerId, normalizePackageList, stripBom,
  type ExportFormat, type MarimoToolDetails,
} from "./contract.ts";
import { NORMALIZER_PY } from "./py-helpers.ts";

const EditSchema = Type.Object({ before: Type.String({ minLength: 1 }), after: Type.String() });
const NormalizedSchema = Type.Object({ code: Type.String(), normalized: Type.Array(Type.String()) });
const EXPORT_SUFFIX = { py: ".py", ipynb: ".ipynb", "html-static": ".html", "html-wasm": ".wasm.html" } as const satisfies Record<ExportFormat, string>;

export function positive<T>(value: T, field: string): number {
  if (!isNumber(value) || !Number.isSafeInteger(value) || value < 1) throw new Error(`${field} must be a positive integer`);
  return value;
}

export function applyExactEdit<T>(source: string, input: T): string {
  if (!Check(EditSchema, input)) throw new Error("Invalid edit strings");
  const { before, after } = input;
  if (Buffer.byteLength(before) > MAX_CODE_BYTES || Buffer.byteLength(after) > MAX_CODE_BYTES) throw new Error("Invalid edit strings");
  if (before === after) throw new Error("Edit makes no change");
  if (!source.includes(before) && before.includes("\n")) {
    const indent = (text: string) => text.replace(/\n(?=[^\n])/g, "\n    ");
    if (source.includes(indent(before))) return applyExactEdit(source, { before: indent(before), after: indent(after) });
  }
  const at = source.indexOf(before);
  if (at < 0 || source.indexOf(before, at + 1) >= 0) throw new Error("Edit anchor must match exactly once; read the current source");
  return source.slice(0, at) + after + source.slice(at + before.length);
}

export function lineWindow<S, C>(code: string, startValue?: S, countValue?: C) {
  const start = positive(startValue ?? 1, "startLine");
  const count = positive(countValue ?? 80, "lineCount");
  if (count > 200) throw new Error("lineCount cannot exceed 200");
  const lines = code.split("\n");
  if (start > lines.length) throw new Error(`startLine exceeds ${lines.length} lines`);
  return {
    startLine: start,
    endLine: Math.min(start + count - 1, lines.length),
    totalLines: lines.length,
    code: lines.slice(start - 1, start - 1 + count).join("\n"),
  };
}

/** Leave the plugin's own helper cell out of what the teacher reads. */
export function withoutHelpers(code: string) {
  return code.replace(
    /^@app\.cell\r?\ndef _\([^)]*\):\r?\n    (?:def lh_[\s\S]*?|from _lh_runtime_helpers import [^\r\n]+)\r?\n    return \(?((?:lh_\w+(?:, |,)?)+)\)?\r?\n/m,
    (_match, names: string) => `# Plugin helper cell, not shown: ${names}\n`,
  );
}

/** Offline/test compatibility only; plugin saves normalize inside the trusted runtime. */
export function normalizeNotebookSource(rawCode: string): { code: string; normalized: string[] } {
  const driver =
    "import json, sys\ndata = json.loads(sys.stdin.buffer.read())\nexec(compile(data['program'], '<normalizer>', 'exec'))\n" +
    'code, notices = normalize_source(data["code"])\n' +
    'sys.stdout.buffer.write(_lh_json.dumps({"code":code,"normalized":notices}).encode("ascii"))';
  const interpreters: [string, string[]][] = process.platform === "win32"
    ? [["py", ["-3"]], ["python", []], ["python3", []]]
    : [["python3", []], ["python", []]];
  for (const [cmd, args] of interpreters) {
    const proc = spawnSync(cmd, [...args, "-I", "-S", "-c", driver], {
      input: JSON.stringify({ program: NORMALIZER_PY, code: rawCode }),
      encoding: "utf8",
      maxBuffer: 3_000_000,
      timeout: 5000,
      windowsHide: true,
    });
    if (errnoCode(proc.error) === "ENOENT") continue;
    if (proc.error) throw proc.error;
    if (proc.status !== 0) throw new Error(proc.stderr.trim().split("\n").at(-1) ?? "Python AST normalization failed");
    const parsed: object = JSON.parse(proc.stdout);
    if (!Check(NormalizedSchema, parsed)) throw new Error("Invalid normalizer output");
    return parsed;
  }
  throw new Error("Python 3.10+ is required for offline notebook normalization");
}

export function exportFilename(file: string, format: ExportFormat): string {
  const stem = file.slice(0, -3);
  if (!file.endsWith(".py") || !isValidRouteSlug(stem)) throw new Error("Invalid notebook filename");
  return stem + EXPORT_SUFFIX[format];
}

function* statements(source: string) {
  let quote = "", depth = 0;
  let lines: string[] = [];
  for (const line of stripBom(source).split(/\r\n?|\n/)) {
    lines.push(line);
    let continued = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (ch === "\\") { continued = ++i === line.length; continue; }
      if (quote) {
        if (line.startsWith(quote, i)) { i += quote.length - 1; quote = ""; }
      } else if (ch === "#") break;
      else if (ch === "'" || ch === '"') {
        quote = line.startsWith(ch.repeat(3), i) ? ch.repeat(3) : ch;
        i += quote.length - 1;
      } else if ("([{".includes(ch)) depth++;
      else if (")]}".includes(ch)) depth--;
    }
    if (!quote && !depth && !continued) { yield lines; lines = []; }
  }
  if (lines.length) yield lines;
}

interface NotebookCell {
  cell_type: "code";
  id: string;
  metadata: Record<string, never>;
  execution_count: null;
  outputs: never[];
  source: string[];
}

/** Convert saved Python without importing, executing or installing anything. */
export function marimoToIpynb(source: string, title?: string): string {
  const cells: NotebookCell[] = [];
  let body: string[] = [], indent = "", inCell = false, signature = false, main = false;
  function flush() {
    while (body.length && !body.at(-1)!.trim()) body.pop();
    if (body.length) {
      cells.push({
        cell_type: "code", id: `cell-${cells.length + 1}`, metadata: {}, execution_count: null, outputs: [],
        source: body.map((line, i) => (i === body.length - 1 ? line : line + "\n")),
      });
    }
    body = []; indent = ""; inCell = false;
  }
  for (const lines of statements(source)) {
    const first = lines[0]!;
    if (!first.trim()) { if (body.length) body.push(""); continue; }
    if (/^\S/.test(first)) {
      if (inCell || /^#\s*%%/.test(first)) flush();
      main = false;
      if (/^#\s*%%/.test(first)) continue;
      if (/^@app\.cell\b/.test(first)) { flush(); signature = true; continue; }
      if (signature && /^(?:async\s+)?def\s/.test(first)) {
        signature = false; inCell = true;
        const inline = lines.at(-1)!.match(/\)\s*(?:->[^:]*)?:\s*([^#\s].*)$/)?.[1];
        if (inline && !/^return\b/.test(inline)) body.push(inline);
        continue;
      }
      if (/^if\s+__name__\s*==\s*['"]__main__['"]\s*:/.test(first)) { main = true; continue; }
      if (/^(?:import\s+marimo\s*(?:#.*)?$|__generated_with\s*=|app\s*=\s*marimo\.App\s*\()/.test(first)) continue;
    }
    if (main) continue;
    if (inCell) {
      indent ||= first.match(/^[ \t]+/)?.[0] ?? "";
      if (first.startsWith(indent) && /^return\b/.test(first.slice(indent.length))) continue;
      lines[0] = first.slice(indent.length);
    }
    body.push(...lines);
  }
  flush();
  return JSON.stringify({
    cells,
    metadata: { title, kernelspec: { display_name: "Python 3", language: "python", name: "python3" } },
    nbformat: 4, nbformat_minor: 5,
  }, null, 2);
}

/* Transcript recovery: reconstruct missing notebook revisions from chat tool calls. */
export interface TranscriptEdit { before: string; after: string }
export interface TranscriptRevisionStep {
  id: string;
  revision: number;
  slug: string;
  title: string;
  summary: string;
  routeSlug: string;
  file: string;
  packages: string[];
  sessionId: string;
  rawCode?: string | undefined;
  edits?: TranscriptEdit[] | undefined;
}

const CallArgsSchema = Type.Object({
  visualizerId: Type.Optional(Type.String()),
  expectedRevision: Type.Optional(Type.Number()),
  code: Type.Optional(Type.String()),
  edit: Type.Optional(EditSchema),
});
type CallArgs = Static<typeof CallArgsSchema>;
const ToolCallPartSchema = Type.Object({
  type: Type.Literal("toolCall"),
  id: Type.String({ minLength: 1 }),
  name: Type.Union([Type.Literal(TOOL_NAMES.visualize), Type.Literal(TOOL_NAMES.update)]),
  arguments: Type.Optional(CallArgsSchema),
});
const AssistantMsgSchema = Type.Object({ role: Type.Literal("assistant"), content: Type.Array(Type.Any()) });
const ToolResultMsgSchema = Type.Object({
  role: Type.Literal("toolResult"),
  isError: Type.Optional(Type.Boolean()),
  toolCallId: Type.String({ minLength: 1 }),
  details: Type.Optional(Type.Any()),
});
const FailedDetailsSchema = Type.Object({ stage: Type.String({ minLength: 1 }), error: Type.String({ minLength: 1 }) });

type DraftState =
  | { kind: "raw"; code: string; baseId?: string | undefined; baseRevision?: number | undefined }
  | { kind: "edits"; baseId: string; baseRevision?: number | undefined; edits: TranscriptEdit[] };
type ToolCallEntry = { name: typeof TOOL_NAMES.visualize | typeof TOOL_NAMES.update; args: CallArgs };

function extractSlug(details: MarimoToolDetails): string | null {
  const suffix = `-${details.visualizerId}-v${details.revision}`;
  return isValidRouteSlug(details.routeSlug) && details.routeSlug.endsWith(suffix)
    ? details.routeSlug.slice(0, -suffix.length) || null
    : null;
}

function applyCallToDraft(call: ToolCallEntry, prior: DraftState | undefined): DraftState | undefined {
  const { args } = call;
  const code = args.code?.trim() ? args.code : undefined;
  if (call.name === TOOL_NAMES.visualize) return code ? { kind: "raw", code } : undefined;
  if (args.visualizerId === "draft") {
    if (code) return { kind: "raw", code, baseId: prior?.baseId, baseRevision: prior?.baseRevision };
    if (!args.edit || !prior) return undefined;
    if (prior.kind === "raw") {
      try { return { ...prior, code: applyExactEdit(prior.code, args.edit) }; }
      catch { return undefined; }
    }
    return { ...prior, edits: [...prior.edits, args.edit] };
  }
  if (isValidVisualizerId(args.visualizerId)) {
    if (code) return { kind: "raw", code, baseId: args.visualizerId, baseRevision: args.expectedRevision };
    if (args.edit) return { kind: "edits", baseId: args.visualizerId, baseRevision: args.expectedRevision, edits: [args.edit] };
  }
  return undefined;
}

export function extractVisualizerStepsFromChat(
  chat: { id?: string; messages?: readonly object[] } | null | undefined,
  targetId: string,
): TranscriptRevisionStep[] {
  if (!chat || !Array.isArray(chat.messages) || !isValidVisualizerId(targetId)) return [];
  const callsById = new Map<string, ToolCallEntry>();
  const byRev = new Map<number, TranscriptRevisionStep>();
  let lastDraft: DraftState | undefined;

  for (const rawMsg of chat.messages) {
    if (Check(AssistantMsgSchema, rawMsg)) {
      for (const part of rawMsg.content) {
        if (Check(ToolCallPartSchema, part)) callsById.set(part.id, { name: part.name, args: part.arguments ?? {} });
      }
      continue;
    }
    if (!Check(ToolResultMsgSchema, rawMsg) || rawMsg.isError === true) continue;
    const call = callsById.get(rawMsg.toolCallId);
    if (!call) continue;
    if (!isMarimoToolDetails(rawMsg.details)) {
      if (Check(FailedDetailsSchema, rawMsg.details)) lastDraft = applyCallToDraft(call, lastDraft);
      continue;
    }
    const resolved = applyCallToDraft(call, lastDraft);
    lastDraft = undefined;
    const details = rawMsg.details;
    if (!resolved || details.visualizerId !== targetId || byRev.has(details.revision)) continue;
    const slug = extractSlug(details);
    if (!slug) continue;
    let packages: string[] = [];
    try { packages = normalizePackageList(details.packages); } catch { /* ignore invalid */ }
    byRev.set(details.revision, {
      id: details.visualizerId,
      revision: details.revision,
      slug,
      title: details.title,
      summary: isString(details.summary) && details.summary.trim() ? details.summary : details.title,
      routeSlug: details.routeSlug,
      file: isString(details.file) && details.file === `${details.routeSlug}.py` ? details.file : `${details.routeSlug}.py`,
      packages,
      sessionId: isString(details.sessionId) && details.sessionId ? details.sessionId : (chat.id ?? ""),
      rawCode: resolved.kind === "raw" ? resolved.code : undefined,
      edits: resolved.kind === "edits" ? resolved.edits : undefined,
    });
  }
  return [...byRev.values()].sort((a, b) => a.revision - b.revision);
}
