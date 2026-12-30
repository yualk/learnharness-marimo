import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { DEFAULT_SETTINGS } from "../src/contract.ts";
import { normalizeNotebookSource } from "../src/helpers.ts";
import { buildTeacherInstructions, getWidgetHelp } from "../src/instructions.ts";
import { HOST_AUDIT_PY } from "../src/runtime/host-audit.ts";
import { compactStoredHelpers, expandStoredHelpers, RUNTIME_HELPERS_PY } from "../src/source/normalizer.ts";

function runPython(input: string, python = process.platform === "win32" ? "python" : "python3") {
  const result = spawnSync(python, ["-I", "-"], { input, encoding: "utf8", windowsHide: true, timeout: 30_000 });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
}

const chartHelpers = `
import ast
tree = ast.parse(${JSON.stringify(normalizeNotebookSource("p = lh_palette()\nlh_plotly(fig)").code)})
for node in ast.walk(tree):
    if isinstance(node, ast.FunctionDef) and node.name in ("lh_chart_colors", "lh_palette", "lh_plotly"):
        exec(compile(ast.Module(body=[node], type_ignores=[]), "<helpers>", "exec"))
`;

test("muted palette aliases follow the theme without accepting arbitrary keys", () => {
  runPython(`${chartHelpers}
for dark in (True, False):
    def lh_dark(): return dark
    p = lh_palette()
    assert p["muted"] == p["fg_muted"] == p["subtle"] == p["axis"]
    assert p["gray"] == p["grey"] == p["axis"]
    assert p["text"] == p["fg"] and p["bg"] == p["surface"]
    assert p["primary"] == p["blue"] and p["secondary"] == p["orange"] and p["accent"] == p["pink"]
    try:
        p["mutde"]
    except KeyError:
        pass
    else:
        raise AssertionError("misspelled color accepted")
`);
});

test("Plotly shorthand applies before title and fixed-axis formatting", {
  skip: process.env.LH_CHART_PYTHON ? false : "set LH_CHART_PYTHON to the plugin's Python interpreter",
}, () => {
  runPython(`${chartHelpers}
import plotly.graph_objects as go
def lh_dark(): return False
fig = go.Figure()
fig.update_xaxes(autorange=True)
lh_plotly(fig, xaxis=("t", 0, 10))
assert fig.layout.xaxis.autorange is False and tuple(fig.layout.xaxis.range) == (0, 10)
fig = go.Figure()
fig.update_yaxes(autorange=True)
lh_plotly(fig, title="Trace", xaxis=("t", 0, 10), yaxis=["y", 0, 1])
assert fig.layout.yaxis.autorange is False
layout = fig.layout
assert layout.title.text == "Trace" and layout.margin.t == 72 and layout.margin.b >= 52
assert layout.xaxis.title.text == "t" and layout.xaxis.range == (0, 10)
assert layout.yaxis.title.text == "y" and layout.yaxis.range == (0, 1)
assert layout.xaxis.automargin is False and layout.yaxis.automargin is False
lh_plotly(fig, xaxis="Time", yaxis="Height")
lh_plotly(fig, xaxis=(-1, 2), yaxis=[2, 4])
assert layout.xaxis.range == (-1, 2) and layout.yaxis.range == (2, 4)
lh_plotly(fig, xaxis=(None, 0, 1), yaxis=("", 1, 3))
assert layout.xaxis.title.text == "Time" and layout.yaxis.title.text == "Height"
assert layout.xaxis.range == (0, 1) and layout.yaxis.range == (1, 3)
`, process.env.LH_CHART_PYTHON);
});

test("two linked views fit 650 estimated tokens and run standalone without layout warnings", {
  skip: process.env.LH_CHART_PYTHON ? false : "set LH_CHART_PYTHON to the plugin's Python interpreter",
}, t => {
  const lesson = `lh_title("Does a steeper launch always travel farther?")
angle = mo.ui.slider(10, 80, step=5, value=45, label="Launch angle (degrees)")
angle
# %%
a = np.radians(angle.value)
vx, vy = 20*np.cos(a), 20*np.sin(a)
flight = 2*vy/9.81
t = np.linspace(0, flight, 101)
distance = vx*flight
height = vy*t - 4.905*t**2
mo.hstack([
    lh_plotly([lh_line("Path", x=vx*t, y=height)], title="Trajectory", xaxis=("Distance (m)",0,42), yaxis=("Height (m)",0,21)),
    lh_plotly((lh_line("Vertical", x=t, y=vy-9.81*t), lh_line("Horizontal", True, x=t, y=vx+0*t)), title="Velocity", xaxis=("Time (s)",0,4.1), yaxis=("Speed component (m/s)",-20,20))
], widths="equal", wrap=True)
# %%
lh_metrics(("Range", distance, "m"), ("Peak", height.max(), "m"), ("Flight", flight, "s"))
# %%
mo.md(f"At {angle.value} degrees the ball lands {distance:.1f} m away. Try the complementary angle.")`;
  t.diagnostic(`${lesson.length} Python characters, ~${Math.ceil(lesson.length / 4)} tokens`);
  assert.ok(lesson.length <= 2600);
  const { code } = normalizeNotebookSource(lesson);
  const compact = compactStoredHelpers(code);
  assert.match(compact, /from _lh_runtime_helpers import/);
  assert.equal(expandStoredHelpers(compact), code);
  runPython(`import ast, re, pathlib, runpy, tempfile, sys
${HOST_AUDIT_PY}
source = ${JSON.stringify(code)}
assert audit_layout_quality(ast.parse(source)) == ([], []), audit_layout_quality(ast.parse(source))
with tempfile.TemporaryDirectory() as tmp:
    root = pathlib.Path(tmp)
    path = root / "lesson.py"
    path.write_text(source, encoding="utf8")
    _, d = runpy.run_path(str(path))["app"].run()
    assert abs(d["distance"] - 400 / 9.81) < 1e-8
    (root / "_lh_runtime_helpers.py").write_text(${JSON.stringify(RUNTIME_HELPERS_PY)}, encoding="utf8")
    path.write_text(${JSON.stringify(compact)}, encoding="utf8")
    sys.path.insert(0, tmp)
    _, stored = runpy.run_path(str(path))["app"].run()
    assert d["distance"] == stored["distance"]
`, process.env.LH_CHART_PYTHON);
});

test("mixed Plotly traces, legacy styling and numeric metrics work inside marimo", {
  skip: process.env.LH_CHART_PYTHON ? false : "set LH_CHART_PYTHON to the plugin's Python interpreter",
}, () => {
  const { code } = normalizeNotebookSource(`style = lh_line("Current")
assert isinstance(style, dict) and style["line"]["dash"] == "solid"
traces = [go.Scatter(x=[1], y=[1], **style), go.Bar(x=[1], y=[2])]
chart = lh_figure(*traces, title="Mixed")
assert chart.layout.title.text == "Mixed" and len(chart.data) == 2
text = lh_metrics(("Peak", 1.2345), ("Count", 3, "items"), ("Exact", "1.23450", "kg", "net")).text
assert ">1.23</dd>" in text and ">3 " in text and "1.23450" in text and "net" in text
lh_plotly(traces, xaxis=("x",0,2), yaxis=("y",0,3))`);
  assert.equal(expandStoredHelpers(compactStoredHelpers(code)), code);
  runPython(`import pathlib, runpy, tempfile
with tempfile.TemporaryDirectory() as tmp:
    path = pathlib.Path(tmp) / "mixed.py"
    path.write_text(${JSON.stringify(code)}, encoding="utf8")
    runpy.run_path(str(path))["app"].run()
`, process.env.LH_CHART_PYTHON);
});

test("audit accepts fixed Plotly shorthand ranges but catches dynamic bounds", () => {
  assert.ok(getWidgetHelp(["plotly"]).includes('lh_plotly(fig, height=360, title=..., xaxis=("x",0,10), yaxis=("y",0,1))'));
  runPython(`import ast, re
${HOST_AUDIT_PY}
def audit(fig, axes):
    return audit_layout_quality(ast.parse(f'@app.cell\\ndef _():\\n    s = mo.ui.slider(0, 1)\\n    lh_plotly({fig}, {axes})'))
for fig in ("fig", "[go.Bar(y=[s.value])]"):
    for axes in ('xaxis=("t", 0, 10), yaxis=("y", 0, 1)', 'xaxis=(0, 10), yaxis=[0, 1]'):
        errors, warnings = audit(fig, axes)
        assert not errors and not any('[unlocked-axes]' in w for w in warnings), (errors, warnings)
    for axes in ('xaxis=(0, max(xs))', 'yaxis=["y", min(ys), 1]'):
        errors, _ = audit(fig, axes)
        assert any('[locked-axes]' in e for e in errors), errors
`);
});

test("both standing prompts guide linked exploration without worked recipes", () => {
  for (const preferOverDemo of [true, false]) {
    const text = buildTeacherInstructions({ ...DEFAULT_SETTINGS, preferOverDemo });
    for (const instruction of [
      "One hands-on control", "Two linked views", "live readings", "Never rely on color alone",
      "marimo_widget_help", "lh_table", "lh_altair", "lh_line", "lh_metrics",
    ]) {
      assert.ok(text.includes(instruction), instruction);
    }
    assert.doesNotMatch(text, /What happens to kinetic energy|TangleFunction|ui\.openSurface/);
  }
});

test("on-demand visual recipes stay distinct, retrievable by aliases, and color independent", () => {
  const ref = getWidgetHelp(["reference"]);
  assert.equal(getWidgetHelp(["ghost","causal","reference"]), ref);
  for (const cue of ["same seed", "initial conditions", "signed Δ", "solid", "dashed", "collide"]) assert.ok(ref.includes(cue), cue);
  const layout = getWidgetHelp(["control-deck"]);
  for (const cue of ["320px", "wrap=True", "mo.accordion", "Reuse controls"]) assert.ok(layout.includes(cue), cue);
  assert.match(layout, /mo\.hstack\(\[left, right\], widths="equal", wrap=True\)/);
  assert.match(layout, /scaleanchor="x", scaleratio=1/);
  assert.match(getWidgetHelp(["hint"]), /Skip prediction and explore.*Hint.*never send the prediction automatically/);
  const alt = getWidgetHelp(["mo.ui.altair_chart"]);
  assert.match(alt,/mo\.ui\.altair_chart\(lh_altair\(alt\.Chart\(/);
  assert.match(alt,/shape="group:N",color="group:N"/);
  for (const h of [ref, layout, alt]) assert.doesNotMatch(h,/Import the class from wigglystuff|Available widgets:/);
});

test("metrics aliases teach an unboxed strip with units and consistent precision", () => {
  const metrics = getWidgetHelp(["metrics"]);
  for (const alias of ["readout", "readouts", "lhmetrics", "lh_metrics"]) {
    assert.equal(getWidgetHelp([alias]), metrics);
  }
  assert.ok(metrics.includes('lh_metrics(("Rise (90%)", f"{rise:.2f}", "s"), ("Peak", f"{peak:.3f}", "m", f"{overshoot:.1f}% overshoot"))'));
  assert.match(metrics, /2–4.*unboxed.*fixed decimal precision/);
  assert.match(getWidgetHelp(["layout"]), /lh_metrics\(\.\.\.\)/);
});

test("table and Altair recipes keep aligned, signed comparisons visible by the brush", () => {
  for (const name of ["table", "altair"]) {
    const help = getWidgetHelp([name]);
    assert.match(help, /4–8 summary rows beside or below the brush/);
    assert.ok(help.includes('text_justify_columns={"n": "right", "Slope": "right"}'));
    assert.match(help, /format_mapping=.*↗ \+0\.68.*↘ −0\.50/);
    assert.match(help, /only raw observations.*mo\.accordion/);
  }
});

test("heatmap recipe updates one persistent canvas while scrubbing", () => {
  const heatmap = getWidgetHelp(["heatmapselect"]);
  assert.match(heatmap, /HeatmapSelect\(.*cell_width=8, cell_height=8.*parameter-independent cell/);
  assert.match(heatmap, /same cell.*w = mo\.ui\.anywidget\(heatmap\).*display w/);
  assert.match(heatmap, /Never re-display w.*downstream mo\.hstack.*remounts/);
  assert.match(heatmap, /downstream reactive cell.*heatmap\.set_image\(grid\).*never recreate the canvas/);
  assert.match(getWidgetHelp(["layout"]), /responsive charts side by side.*parameter-independent cell.*set_image downstream/);
});

test("media and equation recipes reserve space during updates", () => {
  const media = getWidgetHelp(["media"]);
  assert.match(media, /matched uint8.*300–420px.*mo\.style\(mo\.image_compare\(.*\), width="100%", aspect_ratio=/);
  assert.match(media, /mo\.audio.*2–3s.*fade-in\/out.*Chrome.*0:00.*sub-second/);
  const tangle = getWidgetHelp(["TangleLatex"]);
  assert.match(tangle, /mo\.hstack\(\[mo\.style\(eq, flex="0 1 38rem".*\), dial\].*wrap=True/);
  assert.match(tangle, /"digits":2.*"pixels_per_step":3.*Match digits to step/);
  assert.match(getWidgetHelp(["FormulaAnimation"]), /spotlight=False/);
});

test("heatmap lookup offers a native equivalent independent of canvas tick contrast", () => {
  const h = getWidgetHelp(["HeatmapSelect"]);
  for (const cue of ["axis ranges", "color scale", "native labeled row/column", "x, y and value with units", "without hover or color"]) assert.ok(h.includes(cue), cue);
});

test("offline fallback is a standalone notebook, not a CDN recovery instruction", () => {
  const recipe = getWidgetHelp(["native-equation"]);
  assert.equal(recipe, getWidgetHelp(["offline"]));
  const cells = recipe.slice(recipe.indexOf("speed ="));
  const { code } = normalizeNotebookSource(cells);
  assert.equal(normalizeNotebookSource(code).code, code);
  assert.doesNotMatch(code, /https?:|wigglystuff|lh_|TangleLatex/);
  assert.match(code, /mo\.ui\.slider\(1, 4.*label="Speed \(m\/s\)".*show_value=True/);
  assert.match(getWidgetHelp(["TangleLatex"]), /KaTeX is bundled.*offline recipe/);
  // Execute the exact authored cell bodies with a local readout recorder, not copied math.
  // This checks both visible values, units and signed delta, not notebook frontend behavior.
  const harness = `import ast,sys
import types
src=sys.stdin.buffer.read()
tree=ast.parse(src)
cells=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=="_"]
assert len(cells)==3
out=[]
mo=types.SimpleNamespace(md=lambda s:out.append(s),vstack=lambda _:None,ui=types.SimpleNamespace(slider=lambda start,stop,**k:types.SimpleNamespace(value=k["value"])))
env={"mo":mo}
for name,node in zip(["control","respond"],cells[1:]):
    node.name=name; node.decorator_list=[]
    exec(compile(ast.Module(body=[node],type_ignores=[]),"<recipe>","exec"),env)
speed,=env["control"](mo)
for v,expected in [(speed.value,"Current: 1 J; reference at 1 m/s: 1 J; change: +0 J."),(2,"Current: 4 J; reference at 1 m/s: 1 J; change: +3 J.")]:
    speed.value=v; env["respond"](mo,speed); assert out[-1]==expected,out[-1]
`;
  const args = ["-I", "-S", "-c", harness];
  const opts = { input: code, encoding: "utf8" as const, windowsHide: true, timeout: 5000 };
  let res = process.platform === "win32" ? spawnSync("py", ["-3",...args], opts) : spawnSync("python3", args, opts);
  if ((res.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") res = spawnSync("python", args, opts);
  assert.equal(res.status, 0, res.error?.message ?? res.stderr);
});

test("learner table is on demand, opt-in and compact by default", () => {
  for (const preferOverDemo of [true,false]) {
    const prompt=buildTeacherInstructions({...DEFAULT_SETTINGS,preferOverDemo});
    assert.match(prompt,/One sentence with live numbers/);
  }
  assert.match(getWidgetHelp(["layout"]),/only raw tables in mo\.accordion/);
  const help=getWidgetHelp(["lh_table"]);
  assert.equal(getWidgetHelp(["mo.ui.table"]),help);
  assert.match(help,/Inspect rows.*lh_table\(rows\)/);
  assert.match(help,/meaningful IDs\/dates/);
  const explicit='@app.cell\ndef _(mo):\n    t=mo.ui.table([1],show_data_types=True)\n    return (t,)';
  assert.doesNotMatch(normalizeNotebookSource(explicit).code,/def lh_table/);
  const value=normalizeNotebookSource('@app.cell\ndef _():\n    t=lh_table([1])\n    return (t,)').code;
  assert.equal(normalizeNotebookSource(value).code,value);
  assert.doesNotMatch(value,/def lh_dark|def lh_chart_colors/);
});

test("layout archetypes, lh_compare, pin-current and scope recipes resolve via aliases", () => {
  for (const [alias, target, needle] of [
    ["rail", "equationbench", /Living Equation/],
    ["manipulation-table", "manipulation", /Manipulation Table/],
    ["transform-bench", "transform", /Transformation Bench.*scaleanchor="x", scaleratio=1/],
    ["lh_compare", "comparator", /lh_compare\(.*set_after/],
    ["crosshair", "scope", /hovermode="x unified"/],
    ["pin-current", "reference", /mo\.state\(None\).*Pin current/],
  ] as const) {
    const help = getWidgetHelp([alias]);
    assert.equal(help, getWidgetHelp([target]), alias);
    assert.match(help, needle);
  }
  assert.match(getWidgetHelp(["media"]), /lh_compare\(.*set_after/);
});
