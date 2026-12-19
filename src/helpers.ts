import { stripBom } from "./contract.ts";

const header = `import marimo

__generated_with = "0.25.2"
app = marimo.App(width="full")`;

const helpers = {
  lh_dark: `    def lh_dark():
        import marimo as _mo
        return (_mo.query_params().get("theme") or _mo.app_meta().theme) == "dark"`,
  lh_palette: `    def lh_palette():
        if lh_dark():
            return dict(blue="#38bdf8", amber="#f59e0b", green="#34d399", coral="#fb7185",
                        purple="#a78bfa", fg="#e8eaed", grid="rgba(255,255,255,0.08)",
                        heatmap=[[0, "#1a1f28"], [0.35, "#0e4f6e"], [0.7, "#0284c7"], [1, "#38bdf8"]],
                        text_blue="#38bdf8", text_amber="#f59e0b", text_green="#34d399")
        return dict(blue="#0284c7", amber="#d97706", green="#059669", coral="#e11d48",
                    purple="#6d28d9", fg="#18181b", grid="rgba(15,23,42,0.08)", heatmap="Blues",
                    text_blue="#0369a1", text_amber="#92400e", text_green="#047857")`,
  lh_plotly: `    def lh_plotly(fig, height=360, selectable=False):
        import marimo as _mo_plot
        dark = lh_dark()
        fg = "#e8eaed" if dark else "#18181b"
        fig.update_layout(
            template="plotly_dark" if dark else "plotly_white",
            paper_bgcolor="rgba(0,0,0,0)", plot_bgcolor="rgba(0,0,0,0)",
            font=dict(family="PT Sans, Inter, system-ui, sans-serif", size=12, color=fg),
            margin=dict(l=10, r=10, t=38 if (fig.layout.title.text or fig.layout.annotations) else 12, b=10),
            hoverlabel=dict(bgcolor="#18181b" if dark else "#ffffff", font_color=fg),
            autosize=True, width=None, height=height,
            dragmode="select" if selectable else False,
        )
        axes = dict(automargin=True)
        config = {"displayModeBar": False, "responsive": True}
        if not selectable:
            axes["fixedrange"] = True
            config.update(scrollZoom=False, doubleClick=False)
        fig.update_xaxes(**axes)
        fig.update_yaxes(**axes)
        return _mo_plot.ui.plotly(fig, config=config)`,
  lh_mpl: `    def lh_mpl(figsize=(5.5, 3.6)):
        from matplotlib.figure import Figure
        from matplotlib.backends.backend_agg import FigureCanvasAgg
        fig = Figure(figsize=figsize, dpi=135, layout="constrained")
        FigureCanvasAgg(fig)
        ax = fig.subplots()
        fg = "#e8eaed" if lh_dark() else "#18181b"
        fig.patch.set_alpha(0)
        ax.patch.set_alpha(0)
        ax.tick_params(colors=fg)
        for label in (ax.xaxis.label, ax.yaxis.label, ax.title):
            label.set_color(fg)
        for side in ("top", "right"):
            ax.spines[side].set_visible(False)
        for side in ("bottom", "left"):
            ax.spines[side].set_color(fg)
        return fig, ax`,
  lh_scatter_xy: `    def lh_scatter_xy(w):
        import numpy as np
        if not w.data:
            return np.empty((0, 2), float)
        return np.asarray([[p["x"], p["y"]] for p in w.data], dtype=float)`,
  lh_graph_from: `    def lh_graph_from(w):
        import networkx as nx
        graph = nx.DiGraph() if getattr(w, "directed", True) else nx.Graph()
        graph.add_nodes_from(w.names)
        graph.add_edges_from((e["source"], e["target"]) for e in w.links)
        return graph`,
};

type Helper = keyof typeof helpers;
const names = Object.keys(helpers) as Helper[];

// Keep offsets and line breaks intact: examples in markdown and comments are not cells or calls.
function pythonMask(code: string): string {
  return code.replace(/#[^\n]*|'''(?:\\[\s\S]|[^'\\]|'(?!''))*'''|"""(?:\\[\s\S]|[^"\\]|"(?!""))*"""|'(?:\\[\s\S]|[^'\\\n])*'|"(?:\\[\s\S]|[^"\\\n])*"/g,
    (token: string, offset: number) => {
      const blank = token.replace(/[^\n]/g, " ");
      if (token.startsWith("#") || !/f[rR]?$/i.test(code.slice(Math.max(0, offset - 2), offset))) return blank;
      // Interpolations are executable Python, unlike the surrounding markdown.
      let result = "", cursor = 0;
      for (const match of token.matchAll(/\{\{|\{([^{}]+)\}/g)) {
        if (!match[1]) continue;
        const start = match.index! + 1;
        result += blank.slice(cursor, start) + pythonMask(match[1]);
        cursor = start + match[1].length;
      }
      return result + blank.slice(cursor);
    });
}

function closingParen(mask: string, open: number): number {
  let depth = 1;
  for (let i = open + 1; i < mask.length; i++) {
    if (mask[i] === "(") depth++;
    if (mask[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

function injectHelpers(code: string, mask: string, appEnd: number): string {
  const defined = new Set<string>();
  const used = new Set<Helper>();
  const edits: { at: number; text: string }[] = [];
  const cells = [...mask.matchAll(/^@app\.cell\b/gm)];
  for (const [i, cell] of cells.entries()) {
    const start = cell.index!;
    const block = mask.slice(start, cells[i + 1]?.index);
    const signature = /^@app\.cell(?:\s*\([^)]*\))?\s+(?:async\s+)?def\s+\w+\s*\(/.exec(block);
    if (!signature) continue;
    const open = signature[0].length - 1;
    const close = closingParen(block, open);
    if (close < 0) continue;
    const body = block.slice(close + 1);
    const local = new Set<string>();
    for (const match of body.matchAll(/\bdef\s+(lh_\w+)\s*\(/g)) {
      defined.add(match[1]!);
      local.add(match[1]!);
    }
    const params = block.slice(open + 1, close);
    const missing: Helper[] = [];
    for (const name of names) {
      if (local.has(name) || !new RegExp(`(?<![.\\w])${name}\\s*\\(`).test(body)) continue;
      used.add(name);
      if (!new RegExp(`\\b${name}\\b`).test(params)) missing.push(name);
    }
    if (!missing.length) continue;
    const args = params.trimEnd();
    edits.push({ at: start + open + 1 + args.length,
      text: (args && !args.endsWith(",") ? ", " : args ? " " : "") + missing.join(", ") });
  }
  const needsDark = ["lh_palette", "lh_plotly", "lh_mpl"] as const;
  const themed = needsDark.some(name => used.has(name) && !defined.has(name));
  if (themed) used.add("lh_dark");
  const inject = names.filter(name => used.has(name) && !defined.has(name));
  if (inject.length) {
    const args = themed && defined.has("lh_dark") ? "lh_dark" : "";
    const functions = inject.map(name => helpers[name]).join("\n\n");
    const exports = inject.length === 1 ? `(${inject[0]},)` : inject.join(", ");
    edits.unshift({ at: appEnd, text: `\n\n\n@app.cell\ndef _(${args}):\n${functions}\n\n    return ${exports}\n` });
  }
  if (!edits.length) return code;
  let result = "", offset = 0;
  for (const { at, text } of edits) {
    result += code.slice(offset, at) + text;
    offset = at;
  }
  return result + code.slice(offset);
}

export function normalizeNotebookSource(rawCode: string): { code: string; normalized: string[] } {
  let code = stripBom(rawCode).replaceAll("\r\n", "\n");
  const normalized: string[] = [];
  const trimmed = code.trim();
  if (trimmed.startsWith("```")) {
    const lines = trimmed.split("\n");
    if (!/^```(?:python|py)?[ \t]*$/i.test(lines[0]!) || lines.at(-1) !== "```" || lines.length < 2 ||
        lines.slice(1, -1).some(line => /^\s*```/.test(line))) return { code, normalized };
    code = lines.slice(1, -1).join("\n");
    normalized.push("stripped_fence");
  }
  let mask = pythonMask(code);
  if (/^[ \t]*```/m.test(mask)) return { code, normalized };
  const appPattern = /^app[ \t]*=[ \t]*marimo\.App\s*\(/m;
  if (/^@app\.cell\b/m.test(mask)) {
    const hasImport = /^import[ \t]+marimo\b/m.test(mask);
    if (!appPattern.test(mask)) {
      code = `${header}\n\n\n${hasImport ? code.replace(/^import[ \t]+marimo[ \t]*\n/m, "") : code}`;
      normalized.push("added_header");
    } else if (!hasImport) {
      code = `import marimo\n\n${code}`;
      normalized.push("added_header");
    }
    if (normalized.includes("added_header")) mask = pythonMask(code);
  }
  const app = appPattern.exec(mask);
  if (app) {
    const guarded = [...mask.matchAll(/^if\s+__name__\s*==\s*:\s*app\.run\(\s*\)/gm)]
      .some(match => /^if\s+__name__\s*==\s*(["'])__main__\1/.test(code.slice(match.index)));
    if (mask.includes("lh_")) {
      const close = closingParen(mask, app.index + app[0].length - 1);
      const end = mask.indexOf("\n", close);
      if (close >= 0) code = injectHelpers(code, mask, end < 0 ? code.length : end);
    }
    if (!guarded) {
      code += '\n\nif __name__ == "__main__":\n    app.run()\n';
      normalized.push("added_run_guard");
    }
  }
  return { code, normalized };
}
