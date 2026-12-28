import { isValidRouteSlug, stripBom, type ExportFormat } from "./contract.ts";

const suffix: Record<ExportFormat, string> = { py: ".py", ipynb: ".ipynb", "html-static": ".html", "html-wasm": ".wasm.html" };

export function exportFilename(file: string, format: ExportFormat): string {
  const stem = file.slice(0, -3);
  if (!file.endsWith(".py") || !isValidRouteSlug(stem)) throw new Error("Invalid notebook filename");
  return stem + suffix[format];
}

// Group continuations before looking for notebook boundaries. A triple-quoted
// Markdown or JavaScript literal may itself contain # %%, @app.cell or return.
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
    if (!quote && !depth && !continued) {
      yield lines;
      lines = [];
    }
  }
  if (lines.length) yield lines;
}

/** Convert saved Python without importing, executing or installing anything. */
export function marimoToIpynb(source: string, title?: string): string {
  const cells: object[] = [];
  let body: string[] = [], indent = "", inCell = false, signature = false, main = false;
  function flush() {
    while (body.length && !body.at(-1)!.trim()) body.pop();
    if (body.length) {
      cells.push({ cell_type: "code", id: `cell-${cells.length + 1}`, metadata: {}, execution_count: null, outputs: [],
        source: body.map((line, i) => i === body.length - 1 ? line : line + "\n") });
    }
    body = [];
    indent = "";
    inCell = false;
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
        signature = false;
        inCell = true;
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
      // Only strip structural indentation, never rewrite multiline string contents.
      lines[0] = first.slice(indent.length);
    }
    for (const line of lines) body.push(line);
  }
  flush();
  return JSON.stringify({ cells, metadata: { title, kernelspec: { display_name: "Python 3", language: "python", name: "python3" } },
    nbformat: 4, nbformat_minor: 5 }, null, 2);
}
