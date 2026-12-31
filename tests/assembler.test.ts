import assert from "node:assert/strict";
import test from "node:test";
import { withoutHelpers, applyExactEdit } from "../src/notebook-ops.ts";
import { normalizeNotebookSource } from "../src/notebook-ops.ts";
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

test("a title gets its own cell, and a draggable formula is a control with chart colors", () => {
  const out = cells('lh_title("Why?", r"\\blue{y}")\neq = lh_formula(r"y = \\tangle{a}x", a=(2, 0, 5, 0.1))\nz = eq.values["a"]');
  assert.match(out[0]!, /^def _\(lh_title\):\n    lh_title\("Why\?", r"\\blue\{y\}"\)\n    return$/);
  assert.match(out[1]!, /\n    eq\n    return eq,$/);
  assert.match(out[2]!, /^def _\(eq\)/);
  assert.match(normalizeNotebookSource('lh_title("Why?")').code, /def lh_tint/);
});

test("a formula number is colored only when a chart uses that color", () => {
  const formula = 'eq = lh_formula(r"\\tangle{m}\\tangle{c}\\tangle{k}", m=(1, 0, 5, 1, "gold"), c=(2, 0, 5, 1, "pink"), k=(3, 0, 5, 1, "blue"))\n# %%\n';
  const plain = (rest: string) => normalizeNotebookSource(formula + rest).code.match(/, _plain=(\[.*?\])\)/)?.[1];
  assert.equal(plain('fig = go.Figure(go.Scatter(line=dict(color=lh_palette()["pink"]), **lh_line("x")))'), "['m']");
  assert.equal(plain('fig = go.Figure(go.Scatter(y=[eq.values["m"]]))'), "['m', 'c', 'k']");
  assert.equal(plain('hues = lh_palette()["series"]'), undefined);
});

test("a _name another cell needs becomes public, and one it does not stays private", () => {
  const out = cells("_g = 9\n_k = _g / 3\ndef _roll(x):\n    return x * _g\n# %%\nmo.md(f\"{_roll(2)}\")").join("\n");
  assert.match(out, /def roll\(x\):\n +return x \* _g/);
  assert.match(out, /def _\(mo, roll\):\n    mo\.md\(f"\{roll\(2\)\}"\)/);
  assert.match(out, /_k = _g \/ 3/);
  const taken = cells("_roll = 1\n# %%\nroll = 2\nmo.md(str(_roll + roll))").join("\n");
  assert.match(taken, /shared_roll = 1[^]*str\(shared_roll \+ roll\)/);
});

test("charts side by side get the same top margin", () => {
  const make = (row: string) => cells(`a, b = go.Figure(), go.Figure()\na.update_layout(margin=dict(t=36, b=0))\nb.update_layout(margin=dict(t=55))\n${row}`).join("\n");
  assert.match(make("mo.hstack([lh_plotly(a), lh_plotly(b)])"), /dict\(t=55, b=0\)[^]*dict\(t=55\)/);
  assert.match(make("mo.vstack([lh_plotly(a), lh_plotly(b)])"), /dict\(t=36, b=0\)[^]*dict\(t=55\)/);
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
  const loops = cells("def f(q): return q + 1\nfor q in range(2): f(q)\n# %%\nfor q in range(3): print(q)").join("\n");
  assert.match(loops, /def f\(q\): return q \+ 1\n    for _q in range\(2\): f\(_q\)/);
  assert.match(loops, /for _q in range\(3\): print\(_q\)/);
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
  const wide = cells("m = mo.ui.matrix([[1, 2, 3, 4, 5, 6]])\nm\n# %%\nlh_plotly(go.Figure(go.Bar(y=m.value[0])))").join("\n");
  assert.doesNotMatch(wide, /lh_pane/, "a long row of numbers keeps the full width");
  assert.match(out[3]!, /lh_pane\(lh_plotly\(go\.Figure\(go\.Bar\(y=\[n\]\)\)\), "right"\)/);
});

test("a tall studio keeps chart, readings and cue in one right pane without remounting its control", () => {
  for (const [control, value] of [
    ["w = lh_board()", "len(w.points)"],
    ["w = lh_compare(a, b)\nrank = mo.ui.slider(1, 5)", "rank.value"],
    ['w = lh_steps()\nhistory = [1, 2]\nw.add("Visit")', "history[-1]"],
  ]) {
    const display = control!.includes("rank") ? "mo.vstack([w, rank])" : "w";
    const out = cells(`${control}\n${display}\n# %%\nn = ${value}\nlh_plotly(go.Figure(go.Bar(y=[n])))\n# %%\nlh_metrics(("Count", n, ""))\n# %%\nmo.md(f"Now {n}")`);
    assert.ok(out.some(c => c.includes(`lh_pane(${display}, "left"`)));
    assert.ok(out.at(-1)!.includes('lh_pane(mo.vstack([lh_plotly(go.Figure(go.Bar(y=[n]))), lh_metrics(("Count", n, "")), mo.md(f"Now {n}")]), "right")'));
  }
});

test("explicit studio panes keep the author’s layout and widths", () => {
  const out = cells(`w = lh_board()
lh_pane(mo.vstack([lh_title("Where?"), w]), "left", width="42%")
# %%
n = len(w.points)
lh_pane(mo.vstack([lh_plotly(go.Figure()), lh_metrics(("Count", n, ""))]), "right")`).join("\n");
  assert.equal(out.match(/lh_pane\(/g)?.length, 2);
  assert.match(out, /"left", width="42%"/);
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

test("stars inside math are dropped, and a dial reads as a whole number", () => {
  const out = cells('dial = CircularSlider(start=0, stop=360, step=5, value=45)\ndial\n# %%\ndeg = dial.value["value"]\nd = deg**2\nmo.md(f"At **{deg}°**, $D = {deg**2} = **{d:+.2f}**$ and $x$ is **big**, not $y$ {deg:.1f}")').join("\n");
  assert.match(out, /At \*\*\{deg:g\}°\*\*, \$D = \{deg\*\*2\} = \{d:\+\.2f\}\$ and \$x\$ is \*\*big\*\*, not \$y\$ \{deg:\.1f\}/);
  assert.match(out, /d = deg\*\*2/);
});
test("controls stay above two charts that already sit side by side", () => {
  const make = (view: string) => cells(`m = mo.ui.matrix([[1, 0], [0, 1]])\nm\n# %%\na = go.Figure(go.Bar(y=m.value[0]))\n${view}`).join("\n");
  assert.doesNotMatch(make("mo.hstack([lh_plotly(a), lh_plotly(a)])"), /lh_pane/);
  assert.match(make("lh_plotly(a)"), /lh_pane\(m, "left"/);
  const paint = cells("w = ScatterWidget(width=420, height=320)\nw\n# %%\na = go.Figure(go.Scatter(x=lh_scatter_xy(w)[:, 0]))\nmo.hstack([lh_plotly(a), lh_plotly(a)])").join("\n");
  assert.doesNotMatch(paint, /lh_pane/);
});

test("a button that starts with a plus sign keeps it", () => {
  const out = cells('add = mo.ui.button(label="+ Positive test")\nadd\n# %%\nx = mo.ui.button(label="Undo")\nx').join("\n");
  assert.match(out, /label="\\\\\+ Positive test"/);
  assert.match(out, /label="Undo"/);
});

test("charts across lh_lenses and hstack share top margins and heights automatically", () => {
  const out = cells([
    "a = go.Figure(go.Scatter(y=[1, 2])); a.update_layout(margin=dict(t=45, b=40))",
    "b = go.Figure(go.Scatter(y=[2, 3])); b.update_layout(margin=dict(t=72, b=40))",
    'lenses = lh_lenses({"2D": lh_plotly(a, height=370), "3D": lh_plotly(a, height=370)})',
    "mo.hstack([lenses, lh_plotly(b, height=415)], widths='equal')",
  ].join("\n")).join("\n");
  assert.doesNotMatch(out, /t=45/);
  assert.match(out, /t=72/);
  assert.doesNotMatch(out, /height=370/);
  assert.match(out, /height=415/);
});