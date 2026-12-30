import {
  TOOL_NAMES,
  isMarimoToolDetails,
  isValidRouteSlug,
  isValidVisualizerId,
  normalizePackageList,
  type MarimoToolDetails,
} from "../contract.ts";
import { applyExactEdit } from "../edits.ts";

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
  /** Full raw source reconstructed from args / failed drafts (if available without prior normalized revision). */
  rawCode?: string;
  /** Ordered literal edits to apply against the previous revision's normalized source. */
  edits?: unknown[];
}

interface ToolCallEntry {
  name: string;
  args: Record<string, unknown>;
}

type DraftState =
  | { kind: "raw"; code: string; baseId?: string; baseRevision?: number }
  | { kind: "edits"; baseId: string; baseRevision?: number; edits: unknown[] };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isFailedValidationDetails(details: unknown): boolean {
  const obj = asRecord(details);
  return !!obj && typeof obj.stage === "string" && obj.stage.length > 0 && typeof obj.error === "string" && obj.error.length > 0;
}

function extractSlug(details: MarimoToolDetails): string | null {
  const suffix = `-${details.visualizerId}-v${details.revision}`;
  if (!isValidRouteSlug(details.routeSlug) || !details.routeSlug.endsWith(suffix)) return null;
  const slug = details.routeSlug.slice(0, -suffix.length);
  if (!slug) return null;
  return slug;
}

function safePackages(value: unknown): string[] {
  try {
    return normalizePackageList(value);
  } catch {
    return [];
  }
}

/**
 * Replays `marimo_visualize` and `marimo_update_visualizer` tool calls in a saved LearnHarness
 * chat transcript to recover every committed revision of `targetId` (including visualizers
 * created by fixing a failed draft with `visualizerId: "draft"` and `{ before, after }` edits).
 * Pure, read-only, and safe against malformed or partial chat histories.
 */
export function extractVisualizerStepsFromChat(
  chat: { id?: string; messages?: unknown[] } | null | undefined,
  targetId: string,
): TranscriptRevisionStep[] {
  if (!chat || !Array.isArray(chat.messages) || !isValidVisualizerId(targetId)) return [];

  const callsById = new Map<string, ToolCallEntry>();
  const stepsById = new Map<string, TranscriptRevisionStep[]>();
  let lastDraft: DraftState | undefined;

  for (const rawMsg of chat.messages) {
    const msg = asRecord(rawMsg);
    if (!msg) continue;

    if (msg.role === "assistant" && Array.isArray(msg.content)) {
      for (const rawPart of msg.content) {
        const part = asRecord(rawPart);
        if (!part || part.type !== "toolCall") continue;
        const callId = typeof part.id === "string" ? part.id : "";
        const name = typeof part.name === "string" ? part.name : "";
        if (!callId || (name !== TOOL_NAMES.visualize && name !== TOOL_NAMES.update)) continue;
        const args = asRecord(part.arguments) ?? {};
        callsById.set(callId, { name, args });
      }
      continue;
    }

    if (msg.role !== "toolResult") continue;
    if (msg.isError === true) continue;
    const toolCallId = typeof msg.toolCallId === "string" ? msg.toolCallId : "";
    const call = toolCallId ? callsById.get(toolCallId) : undefined;
    if (!call) continue;

    const details = msg.details;
    const args = call.args;

    if (!isMarimoToolDetails(details)) {
      if (!isFailedValidationDetails(details)) continue;
      if (call.name === TOOL_NAMES.visualize) {
        if (typeof args.code === "string" && args.code.trim()) {
          lastDraft = { kind: "raw", code: args.code };
        }
      } else if (call.name === TOOL_NAMES.update) {
        if (args.visualizerId === "draft") {
          if (typeof args.code === "string" && args.code.trim()) {
            lastDraft = { kind: "raw", code: args.code, baseId: lastDraft?.baseId, baseRevision: lastDraft?.baseRevision };
          } else if (args.edit !== undefined && lastDraft) {
            if (lastDraft.kind === "raw") {
              try {
                lastDraft = { ...lastDraft, code: applyExactEdit(lastDraft.code, args.edit) };
              } catch {
                lastDraft = undefined;
              }
            } else {
              lastDraft = { ...lastDraft, edits: [...lastDraft.edits, args.edit] };
            }
          }
        } else if (isValidVisualizerId(args.visualizerId)) {
          const baseRevision = typeof args.expectedRevision === "number" ? args.expectedRevision : undefined;
          if (typeof args.code === "string" && args.code.trim()) {
            lastDraft = { kind: "raw", code: args.code, baseId: args.visualizerId, baseRevision };
          } else if (args.edit !== undefined) {
            lastDraft = { kind: "edits", baseId: args.visualizerId, baseRevision, edits: [args.edit] };
          }
        }
      }
      continue;
    }

    // Successful marimo_visualize or marimo_update_visualizer result.
    let rawCode: string | undefined;
    let edits: unknown[] | undefined;

    if (call.name === TOOL_NAMES.visualize) {
      if (typeof args.code === "string" && args.code.trim()) rawCode = args.code;
      lastDraft = undefined;
    } else if (call.name === TOOL_NAMES.update) {
      if (args.visualizerId === "draft") {
        if (typeof args.code === "string" && args.code.trim()) {
          rawCode = args.code;
        } else if (args.edit !== undefined && lastDraft) {
          if (lastDraft.kind === "raw") {
            try {
              rawCode = applyExactEdit(lastDraft.code, args.edit);
            } catch {
              rawCode = undefined;
            }
          } else {
            edits = [...lastDraft.edits, args.edit];
          }
        }
        lastDraft = undefined;
      } else {
        if (typeof args.code === "string" && args.code.trim()) {
          rawCode = args.code;
        } else if (args.edit !== undefined) {
          edits = [args.edit];
        }
        lastDraft = undefined;
      }
    }

    if (rawCode === undefined && (!edits || edits.length === 0)) continue;
    const slug = extractSlug(details);
    if (!slug) continue;
    const file = typeof details.file === "string" && details.file === `${details.routeSlug}.py`
      ? details.file
      : `${details.routeSlug}.py`;
    const sessionId = typeof details.sessionId === "string" && details.sessionId
      ? details.sessionId
      : (typeof chat.id === "string" ? chat.id : "");

    const step: TranscriptRevisionStep = {
      id: details.visualizerId,
      revision: details.revision,
      slug,
      title: details.title,
      summary: typeof details.summary === "string" && details.summary.trim() ? details.summary : details.title,
      routeSlug: details.routeSlug,
      file,
      packages: safePackages(details.packages),
      sessionId,
      ...(rawCode !== undefined ? { rawCode } : { edits }),
    };

    const list = stepsById.get(details.visualizerId) ?? [];
    list.push(step);
    stepsById.set(details.visualizerId, list);
  }

  const matched = stepsById.get(targetId);
  if (!matched || matched.length === 0) return [];
  // Deduplicate by revision (keep first committed entry per revision) and sort ascending.
  const byRev = new Map<number, TranscriptRevisionStep>();
  for (const step of matched) {
    if (!byRev.has(step.revision)) byRev.set(step.revision, step);
  }
  return [...byRev.values()].sort((a, b) => a.revision - b.revision);
}
