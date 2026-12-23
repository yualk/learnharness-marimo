import { MAX_CODE_BYTES } from "./contract.ts";

export function positive(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new Error(`${field} must be a positive integer`);
  return value;
}

export function applyExactEdit(source: string, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Expected an edit object");
  const { before, after } = input as Record<string, unknown>;
  if (typeof before !== "string" || !before || typeof after !== "string" ||
      Buffer.byteLength(before) > MAX_CODE_BYTES || Buffer.byteLength(after) > MAX_CODE_BYTES) throw new Error("Invalid edit strings");
  if (before === after) throw new Error("Edit makes no change");
  const at = source.indexOf(before);
  if (at < 0 || source.indexOf(before, at + 1) >= 0) throw new Error("Edit anchor must match exactly once; read the current source");
  return source.slice(0, at) + after + source.slice(at + before.length);
}

export function lineWindow(code: string, startValue: unknown, countValue: unknown) {
  const start = positive(startValue ?? 1, "startLine"), count = positive(countValue ?? 80, "lineCount");
  if (count > 200) throw new Error("lineCount cannot exceed 200");
  const lines = code.split("\n");
  if (start > lines.length) throw new Error(`startLine exceeds ${lines.length} lines`);
  return { startLine: start, endLine: Math.min(start + count - 1, lines.length), totalLines: lines.length,
    code: lines.slice(start - 1, start - 1 + count).join("\n") };
}
