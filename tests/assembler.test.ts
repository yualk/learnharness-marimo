import assert from "node:assert/strict";
import test from "node:test";
import { withoutHelpers, applyExactEdit } from "../src/edits.ts";
import { normalizeNotebookSource } from "../src/helpers.ts";
import { getWidgetHelp } from "../src/instructions.ts";

/** The generated cells, without the header, helper cell and run guard. */
function cells(source: string) {
  const { code } = normalizeNotebookSource(source);
  assert.equal(normalizeNotebookSource(code).code, code, "assembling is stable");
  return code.split("@app.cell\n").slice(1).map(cell => cell.split("\n\nif __name__")[0]!.trim()).filter(cell => !/^def _\([^)]*\):\n    def lh_/.test(cell));
}

test("plain cells become a wired notebook with the imports they use", () => {
  assert.deepEqual(cells("k = np.arange(3)\n# %% chart\nlh_plotly(go.Figure(go.Bar(y=k * 2)))"), [
    "def _():\n    import plotly.graph_objects as go\n    import numpy as np\n    return go, np",
    "def _(np):\n    k = np.arange(3)\n    return k,",
    "def _(go, k, lh_plotly):\n    lh_plotly(go.Figure(go.Bar(y=k * 2)))\n    return",
  ]);
});

test("a control's value is read in a later cell, and the control is shown", () => {
  const [, control, reader] = cells('gain = mo.ui.slider(1, 5)\ny = gain.value * 2\nmo.md(f"{y}")');
  assert.equal(control, "def _(mo):\n    gain = mo.ui.slider(1, 5)\n    gain\n    return gain,");
  assert.equal(reader, 'def _(gain, mo):\n    y = gain.value * 2\n    mo.md(f"{y}")\n    return y,');
  const shown = cells("a = mo.ui.slider(1, 5)\nmo.vstack([a, mo.md(str(a.value))])");
  assert.doesNotMatch(shown[1]!, /\n    a\n/, "a control the lesson already shows is not shown twice");
});

test("reused names stay private, and shared names stay shared", () => {
  const out = cells("fig = 1\nfor i in range(2): fig += i\nprint(fig)\n# %%\nfig = [i for i in range(3)]\nshared = len(fig)\n# %%\nprint(shared)").join("\n");
  assert.equal(out.match(/\b_fig = /g)?.length, 2);
  assert.doesNotMatch(out, /(?<!_)fig\b/);
  assert.match(out, /def _\(shared\)/);
  const needed = cells("x = 1\n# %%\nx = 2\n# %%\nprint(x)").join("\n");
  assert.doesNotMatch(needed, /_x/, "an ambiguous shared name is left for validation to report");
});

test("imports merge into one cell; multi-line text and Unicode survive", () => {
  const out = cells('import numpy as np; from scipy import stats\nα = """é\n  kept {x}\n"""\n# %%\nimport numpy as np\nprint(np.pi, stats, α)');
  assert.equal(out[0]!.match(/import numpy as np/g)?.length, 1);
  assert.match(out[1]!, /^def _\(\):\n    α = """é\n  kept \{x\}\n"""\n    return α,$/);
});

test("a drawing canvas is wrapped and placed beside the chart that depends on it, even indirectly", () => {
  const out = cells("grid = GridDraw(rows=4, cols=4)\ngrid\n# %%\nn = len(grid.dots)\n# %%\nlh_plotly(go.Figure(go.Bar(y=[n])))");
  assert.match(out[1]!, /grid = mo\.ui\.anywidget\(GridDraw\(rows=4, cols=4\)\)\n    lh_pane\(grid, "left"\)/);
  assert.match(out[3]!, /lh_pane\(lh_plotly\(go\.Figure\(go\.Bar\(y=\[n\]\)\)\), "right"\)/);
});

test("the authoring example assembles; reads hide helper code; edits accept flush-left text", () => {
  const help = getWidgetHelp(["authoring"]);
  const example = help.slice(help.indexOf("gain ="), help.indexOf("\nPreinstalled:"));
  const { code } = normalizeNotebookSource(example);
  const seen = withoutHelpers(code);
  assert.match(seen, /# Plugin helper cell, not shown: .*lh_plotly/);
  assert.doesNotMatch(seen, /def lh_/);
  assert.ok(seen.length * 4 < code.length, "reading a lesson costs far less than its stored source");
  assert.match(normalizeNotebookSource(seen).code, /def lh_plotly/, "resent source gets its helpers back");
  const before = 'gain.value * t)))\nfig.update_xaxes(title="Time (s)"';
  assert.match(applyExactEdit(code, { before, after: before.replace("Time (s)", "t (s)") }), /\n    fig\.update_xaxes\(title="t \(s\)"/);
});
