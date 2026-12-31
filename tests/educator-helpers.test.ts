import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { DEFAULT_SETTINGS } from "../src/contract.ts";
import { normalizeNotebookSource } from "../src/notebook-ops.ts";
import { buildTeacherInstructions, failureHelp, getWidgetHelp } from "../src/instructions.ts";
import { compactStoredHelpers, expandStoredHelpers, RUNTIME_HELPERS_PY } from "../src/py-helpers.ts";

test("educator helpers inject once without pulling chart theming", () => {
  const { code } = normalizeNotebookSource('lh_lenses({"A": lh_code_lab("pass")})');
  assert.equal(normalizeNotebookSource(code).code, code);
  for (const name of ["lh_lenses", "lh_code_lab"]) {
    assert.equal(code.split(`def ${name}(`).length, 2);
  }
  assert.doesNotMatch(code, /def lh_dark|def lh_chart_colors|mo\.ui\.anywidget\(lh_/);
});

test("each educator control displays once, before its first dependent expression", () => {
  for (const [make, read] of [
    ['lh_lenses({"A":"one"})', 'w.value'], ['lh_code_lab("pass")', 'w.code'],
    ['lh_code_lab("pass")', 'w.check_python("f", [])'], ['lh_code_lab("SELECT 1")', 'w.check_sql({}, "SELECT 1")'],
  ]) {
    const { code } = normalizeNotebookSource(`w = ${make}\nresult = ${read}`);
    assert.ok(code.includes(`w = ${make}\n    w\n    return w,`));
    assert.ok(code.includes(`def _(w):\n    result = ${read}\n    return result,`));
    assert.equal(code.match(/^    w$/gm)?.length, 1);
  }
});

test("lenses own the layout instead of pairing a matrix with its plot", () => {
  const { code } = normalizeNotebookSource('lh_lenses({"One":"model"})\n# %%\nm = mo.ui.matrix([[1]])\nm\n# %%\nlh_plotly(go.Figure(go.Heatmap(z=m.value)))');
  assert.doesNotMatch(code, /lh_pane\(/);
});

test("code lab pairs editor beside checks panel while keeping multi-chart rows full width", () => {
  const { code } = normalizeNotebookSource(
    'lab = lh_code_lab("def f(x):\\n    return x")\nlab\n# %%\nres = lab.check_python("f", [("a", (1,), 1)])\nres.panel\n# %%\nmo.hstack([lh_plotly(go.Figure()), lh_plotly(go.Figure())])',
  );
  assert.match(code, /lh_pane\(lab, "left", width="clamp\(/);
  assert.match(code, /lh_pane\(res\.panel, "right"\)/);
});

test("course recipes resolve from short names, constructor errors and the standing prompt", () => {
  for (const preferOverDemo of [true, false]) {
    const prompt = buildTeacherInstructions({ ...DEFAULT_SETTINGS, preferOverDemo });
    assert.ok(prompt.length <= 1200, `${prompt.length} chars`);
    assert.match(prompt, /code\/SQL: lh_code_lab; multi-angle views: lh_lenses/);
    assert.ok(prompt.length + getWidgetHelp().length <= 1900, `combined ${prompt.length + getWidgetHelp().length} chars`);
  }
  assert.ok(getWidgetHelp().length <= 1800, `${getWidgetHelp().length} chars`);
  assert.match(getWidgetHelp(["all"]), /Available widgets:.*lenses/);
  for (const [name, aliases] of Object.entries({
    codelab: ["lh_code_lab", "code", "sql"], lenses: ["lh_lenses", "lens", "views"],
    pairedsimulation: ["queue", "queueing"], sampling: ["clt"], frontier: ["portfolio", "optimization"], drilldown: ["drill"],
  })) {
    const recipe = getWidgetHelp([name]);
    assert.doesNotMatch(recipe, /Available widgets/);
    for (const alias of aliases) assert.equal(getWidgetHelp([alias]), recipe);
  }
  assert.match(getWidgetHelp(["predict"]), /counterexample/);
  const code = 'lh_lenses({})\nlh_code_lab("pass")';
  for (const name of ["lh_lenses", "lh_code_lab"]) {
    assert.equal(failureHelp(`TypeError: ${name}() got an unexpected keyword`, code), "\n" + getWidgetHelp([name]));
  }
});

const python = [process.env.LH_CHART_PYTHON ?? "", join(".venv", "Scripts", "python.exe"), join(".venv", "bin", "python"),
  join(process.env.APPDATA ?? "", "LearnHarness", "data", "plugins", "marimo-visualizer", "data", ".venv", "Scripts", "python.exe")].find(p => existsSync(p));

test("Chrome keeps flow titles visible, metrics close to arrows and the active lens centered", {
  skip: !python || (!process.env.LH_CHROME && !existsSync(join(process.env.LOCALAPPDATA ?? "", "Google", "Chrome", "Application", "chrome.exe")) && "Set LH_CHROME to run the real iframe layout checks"),
}, () => {
  const lesson = `lh_pane(mo.md("Phase controls").style(height="510px"), "left", width="390px")
# %%
phase = go.Figure(go.Scatter(x=[-2,0,2], y=[1,-1,1]))
phase.update_xaxes(range=[-2,2])
phase.update_yaxes(range=[-2,2], scaleanchor="x", scaleratio=1)
trend = go.Figure(go.Scatter(y=[1,2,1]))
lh_pane(lh_lenses({"Trend": lh_plotly(trend, height=420, title="Trend"), "Phase": lh_plotly(phase, height=420, title="Phase")}), "right")
# %%
policy = lh_plotly(go.Figure(go.Scatter(y=[1,2,1])), height=185, title="Policy sampling · π0 -> πθ").style(width="18rem")
acc = lh_metrics(("New-task accuracy", "74.4", "%", "minimum 74%", "teal")).style(width="11.5rem")
end = mo.md("Result")
WidgetFlow([policy, acc, end], edges=[(policy, acc), (acc, end)], direction="right")
# %%
readings = [("Potential drop", "1.73", "m"), ("Goal distance", "2.11", "m"), ("Velocity", "12.5", "m/s"), ("Elapsed", "2.5", "s")]
mo.vstack([lh_metrics(*readings[:n]) for n in range(1,5)])`;
  const inspect = `
    const rect = el => el.getBoundingClientRect(), issues = [];
    const flow = document.querySelector("[data-wf-root]");
    const title = deep(".gtitle", flow)[0], node = flow.querySelector("dl").closest(".wf-node");
    if (getComputedStyle(flow).overflowY !== "hidden" || flow.scrollHeight > flow.clientHeight) issues.push("vertical scroll");
    if (rect(title).top < rect(title.ownerSVGElement).top) issues.push("title clipped");
    const label = new Range();
    label.selectNodeContents(node.querySelector("dt"));
    const [incoming, outgoing] = [...flow.querySelectorAll(".wf-edge")].map(rect).sort((a,b) => a.left - b.left);
    if (Math.abs(rect(label).left - incoming.right) > 24 || Math.abs(outgoing.left - rect(label).right) > 24) issues.push("metric overhang");
    const lists = [...document.querySelectorAll("dl[data-lh-metrics]")].filter(el => !flow.contains(el));
    for (const list of lists) if (list.scrollWidth > list.clientWidth) issues.push("metric overflow");
    if (rect(lists[0].firstElementChild).width > 200) issues.push("stretched single");
    const [a,b] = [...lists[1].children].map(rect);
    if (innerWidth > 780 ? b.left - a.left > 260 || b.top !== a.top : b.top < a.bottom) issues.push("pair spacing");
    for (const list of lists.slice(2)) {
      const rows = new Set([...list.children].map(el => rect(el).top));
      if (list.childElementCount % rows.size) issues.push("orphan reading");
    }
    return issues;`;
  const tabCenter = `
    const tab = [...document.querySelector("marimo-tabs").shadowRoot.querySelectorAll("[role=tab]")].find(el => el.textContent.trim() === name);
    const r = tab.getBoundingClientRect();
    return {x:r.left+r.width/2, y:r.top+r.height/2};`;
  const center = `
    const rail = document.querySelector("[data-lh-pane=left]").offsetHeight;
    return waitFor(() => {
      const pane = document.querySelector("[data-lh-pane=right]").getBoundingClientRect();
      const plot = deep(".js-plotly-plot").find(el => visible(el) && el.querySelector(".gtitle")?.textContent === name);
      const svg = plot?.querySelector(".main-svg")?.getBoundingClientRect();
      const expected = name === "Phase" ? Math.min(pane.width, Math.max(420, rail)) : pane.width;
      return svg && pane.top >= 0 && Math.abs(svg.width - expected) < 2 && Math.abs(svg.left + svg.right - pane.left - pane.right) < 3;
    });`;
  const driver = `
import assert from "node:assert/strict";
import { withIframe, probe, press } from "./scripts/verify-iframe-invariants.mjs";
await withIframe({lesson:${JSON.stringify(lesson)}}, async (cdp, open) => {
  for (const width of [1440, 360]) {
    const ctx = await open("lesson", width, "dark");
    const issues = await cdp.eval("(() => {" + probe + ${JSON.stringify(inspect)} + "})()", ctx);
    assert.deepEqual(issues, [], "layout at " + width + "px");
    if (width === 360) continue;
    for (const name of ["Phase", "Trend"]) {
      const button = await press(cdp, ctx, "((name) => {" + ${JSON.stringify(tabCenter)} + "})(" + JSON.stringify(name) + ")");
      await button.release(0);
      assert.ok(await cdp.eval("((name) => {" + probe + ${JSON.stringify(center)} + "})(" + JSON.stringify(name) + ")", ctx), "size after switching to " + name);
    }
  }
});`;
  const run = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module"], {
    input: driver, encoding: "utf8", windowsHide: true, timeout: 60000,
  });
  assert.equal(run.status, 0, run.error?.message ?? run.stderr);
});

test("stored helper compaction shrinks notebooks >5x, runs via shared module, and expands standalone", { skip: !python }, () => {
  const { code } = normalizeNotebookSource(String.raw`lh_title("Wave?", r"\blue{y} = \sin(x)")
# %%
fig = go.Figure(go.Scatter(x=[0, 1, 2], y=[0, 1, 0], **lh_line("Signal")))
mo.vstack([lh_plotly(fig), lh_metrics(("Peak", "1.0", "m"))])`);
  const compact = compactStoredHelpers(code);
  assert.ok(compact.length * 5 < code.length, `expected >5x compaction: ${code.length} -> ${compact.length}`);
  assert.match(compact, /from _lh_runtime_helpers import /);
  const expanded = expandStoredHelpers(compact);
  assert.equal(expanded, code, "export-time expansion must round-trip exact standalone source");
  assert.doesNotMatch(expanded, /_lh_runtime_helpers/);
  const driver = String.raw`import sys, tempfile, pathlib, runpy
data = sys.stdin.buffer.read().split(b'\x00')
with tempfile.TemporaryDirectory() as tmp:
    root = pathlib.Path(tmp)
    (root / '_lh_runtime_helpers.py').write_bytes(data[0])
    (root / 'lesson.py').write_bytes(data[1])
    sys.path.insert(0, str(root))
    _, d = runpy.run_path(str(root / 'lesson.py'))['app'].run()
assert 'lh_plotly' in d and 'lh_metrics' in d and 'lh_title' in d
`;
  const run = spawnSync(python!, ["-I", "-X", "utf8", "-c", driver], {
    input: Buffer.concat([Buffer.from(RUNTIME_HELPERS_PY, "utf8"), Buffer.from([0]), Buffer.from(compact, "utf8")]),
    encoding: "utf8", windowsHide: true, timeout: 20000,
  });
  assert.equal(run.status, 0, run.error?.message ?? run.stderr);
});

test("installed marimo runs the generated lesson, retains controls and checks submissions", { skip: !python }, () => {
  const { code } = normalizeNotebookSource(String.raw`lenses = lh_lenses([("One", "a"), ("Two", "b")], value="Two")
lenses
# %%
p3d = lh_plotly(go.Figure(go.Surface(z=[[0, 1], [1, 2]])))
# %%
lab = lh_code_lab("def f(x):\n    return 0")
lab
# %%
initial = lab.check_python("f", [("double", (2,), 4, "Multiply by two")])
initial.panel
# %%
sql = lh_code_lab("SELECT x FROM t", language="sql")
sql
# %%
query = sql.check_sql({"t":[{"x":1}]}, "SELECT x FROM t")
query.panel`);
  const driver = String.raw`import sys, tempfile, pathlib, runpy, marimo as mo, numpy as np, pandas as pd
with tempfile.TemporaryDirectory() as tmp:
    path = pathlib.Path(tmp) / 'lesson.py'
    path.write_bytes(sys.stdin.buffer.read())
    _, d = runpy.run_path(str(path))['app'].run()
assert isinstance(d['lenses'], mo.ui.tabs) and d['lenses'].value == 'Two'
# Switching a lens and rebuilding lh_lenses with a default value keeps the learner's chosen lens.
d['lenses']._update('0')
rebuilt = d['lh_lenses']([('One', 'a2'), ('Two', 'b2')], value='Two')
assert rebuilt.value == 'One'
# 3D Plotly figures keep turntable drag and gl3d scrollZoom enabled instead of dragmode=False.
import html, json, re
_txt = d['p3d'].text
_cfg = json.loads(html.unescape(re.search(r"data-config='([^']+)'", _txt).group(1)))
_fig = json.loads(html.unescape(re.search(r"data-figure='([^']+)'", _txt).group(1)))
assert _cfg['scrollZoom'] == 'gl3d'
assert _fig['layout'].get('dragmode') is not False
assert _fig['layout']['scene']['dragmode'] == 'turntable'
lab, res = d['lab'], d['initial']
assert not res.submitted and not res.ok and res.fn(1) == 0 and res.first_failure['actual'] == 0
assert 'Multiply by two' in res.panel.text and 'Starter code' in res.panel.text
lab._update('def f(x): return np.asarray(x)*scale + math.sin(0)')
r = lab.check_python('f', [('scalar', {'x':2}, 4.00001), ('array', ([1,2],), np.array([2,4]))], globals_env={'scale':2})
assert r.submitted and r.passed == r.total == 2 and r.ok and r.fn(3) == 6 and '2 / 2' in r.panel.text
lab._update('def f(x): return 1/x')
r = lab.check_python('f', [('ok', 1, 1), ('zero', 0, 0)], hints={'zero':'Handle <0>'})
assert r.passed == 1 and 'ZeroDivisionError' in r.first_failure['actual'] and 'Handle &lt;0&gt;' in r.panel.text
limit = sys.getrecursionlimit()
lab._update('def f(x): return f(x)')
assert 'RecursionError' in lab.check_python('f', [('loop', (2,), 4)]).first_failure['actual']
for source, error in [('def f(', 'SyntaxError'), ('pass','TypeError'), ('1/0','ZeroDivisionError')]:
    lab._update(source)
    r = lab.check_python('f', [('case', (), 1)])
    assert error in r.error and not r.ok and r.fn is None and sys.getrecursionlimit() == limit
sql = d['sql']
assert d['query'].ok and not sql.submitted
tables = {'t':pd.DataFrame({'x':[2,1,1]})}
sql._update('SELECT x FROM t ORDER BY x')
r = sql.check_sql(tables, [{'x':2},{'x':1},{'x':1}])
assert r.ok and r.submitted and r.df.x.tolist() == [1,1,2] and r.expected_df.x.tolist() == [2,1,1]
assert not sql.check_sql(tables, 'SELECT x FROM t', order_sensitive=True).ok
sql._update('SELECT DISTINCT x FROM t')
r = sql.check_sql(tables, 'SELECT x FROM t', hints={'rows':'Keep duplicates'})
assert not r.ok and 'Missing rows: 1' in r.panel.text and 'Keep duplicates' in r.panel.text
assert 'Column names' in sql.check_sql(tables, 'SELECT x AS y FROM t').panel.text
for stmt in ['DROP TABLE t', 'PRAGMA table_info(t)', 'ATTACH DATABASE ":memory:" AS other', 'DELETE FROM t', 'INSERT INTO t VALUES (3)', 'UPDATE t SET x=0', 'ALTER TABLE t ADD y INT']:
    sql._update(stmt)
    r = sql.check_sql(tables, 'SELECT x FROM t')
    assert not r.ok and r.df.empty and 'not authorized' in r.error, (stmt, r.error)
`;
  const run = spawnSync(python!, ["-I", "-X", "utf8", "-c", driver], { input: code, encoding: "utf8", windowsHide: true, timeout: 30000 });
  assert.equal(run.status, 0, run.error?.message ?? run.stderr);
});

test("lh_table highlights finite extrema before formatting and composes with per-cell styles", { skip: !python }, () => {
  const { code } = normalizeNotebookSource(`tbl = lh_table([{"Score": 1}], highlight={"Score": "max"})`);
  const driver = String.raw`import html, json, re, runpy, sys, tempfile, pathlib, pandas as pd
with tempfile.TemporaryDirectory() as tmp:
    path = pathlib.Path(tmp) / 'lesson.py'
    path.write_bytes(sys.stdin.buffer.read())
    _, d = runpy.run_path(str(path))['app'].run()
table = d['lh_table']
def styles(tbl):
    return json.loads(html.unescape(re.search(r"data-cell-styles='([^']+)'", tbl.text).group(1)))
def winners(cells, col):
    return [int(row) for row, fields in cells.items() if fields[col].get("fontWeight") == "600"]
values = dict(Error=[None, float("nan"), False, 1.2341, 1.2344, 1.2341, float("-inf"), True],
              Score=[0, None, True, 0.7, 0.9, 0.9, float("inf"), False],
              Missing=[None, float("nan"), True, False, None, None, None, None])
rows = [dict(zip(values, row)) for row in zip(*values.values())]
highlight = {"Error":"min", "Score":("max", "gold"), "Missing":"max"}
base = {"fontStyle":"italic"}
for data in (rows, values, pd.DataFrame(values, index=list("abcdefgh"))):
    calls = []
    def custom(row, col, val):
        calls.append((row, col, val))
        return base if col == "Error" else {}
    t = table(data, highlight=highlight, style_cell=custom, digits={"Error":2}, selection="single")
    cells = styles(t)
    assert winners(cells, "Error") == [3, 5] and winners(cells, "Score") == [4, 5], cells
    assert winners(cells, "Missing") == []
    assert cells["3"]["Error"]["fontStyle"] == "italic" and cells["4"]["Error"] == base
    assert ("3","Error",1.2341) in calls and base == {"fontStyle":"italic"}
    assert "1.23" in t.text and "light-dark(" in cells["3"]["Error"]["backgroundColor"]
    assert cells["3"]["Error"]["backgroundColor"] != cells["5"]["Score"]["backgroundColor"]
for scores, expected in [([True, 1, 0], [1]), ([False, 0, -1], [1]), ([3, 1, 2], [0]), ([2, 1, 3], [2])]:
    t = table({"Score":scores}, digits=2, highlight={"Score":("max","pink")})
    assert winners(styles(t), "Score") == expected
assert winners(styles(table(pd.DataFrame({"Score":pd.Series([pd.NA, 0, 2], dtype="Int64")}),
                            highlight={"Score":"min"})), "Score") == [1]
`;
  const run = spawnSync(python!, ["-I", "-X", "utf8", "-c", driver], { input: code, encoding: "utf8", windowsHide: true, timeout: 20000 });
  assert.equal(run.status, 0, run.error?.message ?? run.stderr);
});

test("WidgetFlow, FormulaDAG, HoverZoom, NestedTable, lh_sparkline and presentation lh_table wire cleanly and run in marimo", { skip: !python }, () => {
  for (const alias of ["WidgetFlow", "flow", "summary", "pipeline", "snapping", "sparkline"]) {
    assert.equal(getWidgetHelp([alias]), getWidgetHelp(["widgetflow"]));
  }
  assert.equal(getWidgetHelp(["FormulaDAG"]), getWidgetHelp(["formuladag"]));
  assert.equal(getWidgetHelp(["HoverZoom"]), getWidgetHelp(["hoverzoom"]));
  assert.equal(getWidgetHelp(["NestedTable"]), getWidgetHelp(["nestedtable"]));
  assert.equal(failureHelp("TypeError: WidgetFlow() got an unexpected keyword", "WidgetFlow()"), "\n" + getWidgetHelp(["widgetflow"]));
  assert.equal(failureHelp("TypeError: FormulaDAG() got an unexpected keyword", "FormulaDAG()"), "\n" + getWidgetHelp(["formuladag"]));

  const raw = String.raw`# anywidget comment must not disable automatic wrapping
s = mo.ui.slider(0, 10, value=3, label="x", show_value=True)
fd = FormulaDAG({"mu": r"\mu = \frac{1}{n}\sum_i x_i", "z": r"z_i = \frac{x_i - \note{mu}{\use{mu}}}{\tangle{s}}"}, parameters={"s": {"value": 1.0, "min_value": 0.2, "max_value": 3.0, "step": 0.1}}, notes={"mu": "sample mean"})
nt = NestedTable.from_paths({"model/enc": {"ms": 12.5}, "model/head": {"ms": 2.5}}, show_percent=["ms"])
ntr = NestedTable.from_records([{"group": "a", "item": "b", "ms": 4.0}], path_cols=["group", "item"], value_cols=["ms"])
# %%
spark = lh_sparkline([1.0, float("inf"), None, 0.7, 0.3], color="teal", label="Loss")
out = mo.md(f"y = {s.value ** 2} {spark}")
wf = WidgetFlow([s, out], edges=[(s, out, "square")], direction="right")
tbl = lh_table([{"Method": "Base", "Error": None, "Change": 0.0}, {"Method": "Opt", "Error": 0.2804, "Change": -0.332}],
               title="Comparison", caption="Window: 1-10", digits=2)
sel_tbl = lh_table([{"k": "a", "v": 1.2345}], digits=2, selection="single")
selected_val = sel_tbl.value
wf`;
  const { code } = normalizeNotebookSource(raw);
  assert.match(code, /from wigglystuff import WidgetFlow/);
  assert.match(code, /from wigglystuff import FormulaDAG/);
  assert.match(code, /from wigglystuff import NestedTable/);
  assert.match(code, /mo\.ui\.anywidget\(FormulaDAG\(/);
  assert.match(code, /mo\.ui\.anywidget\(NestedTable\.from_paths\(/);
  assert.match(code, /mo\.ui\.anywidget\(NestedTable\.from_records\(/);
  assert.doesNotMatch(code, /mo\.ui\.anywidget\(WidgetFlow\(/);
  assert.match(code, /def _\([^)]*\bsel_tbl\b[^)]*\):\n    selected_val = sel_tbl\.value/);
  assert.equal(code.split("def lh_sparkline(").length, 2);
  assert.equal(code.split("def lh_table(").length, 2);
  const compact = compactStoredHelpers(code);
  assert.match(compact, /from _lh_runtime_helpers import /);
  assert.equal(expandStoredHelpers(compact), code);

  const driver = String.raw`import sys, tempfile, pathlib, runpy, marimo as mo
with tempfile.TemporaryDirectory() as tmp:
    path = pathlib.Path(tmp) / 'lesson.py'
    path.write_bytes(sys.stdin.buffer.read())
    _, d = runpy.run_path(str(path))['app'].run()
assert type(d['wf']).__name__ == 'WidgetFlow'
assert isinstance(d['sel_tbl'], mo.ui.table)
spark_html = mo.as_html(d['spark']).text
assert '<svg' in spark_html and 'nan' not in spark_html.lower()
from xml.etree.ElementTree import fromstring
def trend(values, **options):
    return fromstring(d['lh_sparkline'](values, width=95, height=45, **options).text)
axes = dict(ylim=(48, 88), total_points=10)
rl = trend([86, 83], **axes)
ga = trend([86, 58], **axes)
assert rl.find("polyline").get("points") == "2.5,4.5 12.5,7.5"
assert ga.find("polyline").get("points") == "2.5,4.5 12.5,32.5"
assert trend([90, 40], **axes).find("polyline").get("points") == "2.5,2.5 12.5,42.5"
assert trend([86]*10, **axes).find("circle").get("cx") == "92.5"
assert trend([86], total_points=1).find("circle").get("cx") == "2.5"
assert trend([86]).find("circle").get("cx") == "47.5"
for bad in [dict(ylim=(1,1)), dict(ylim=(0,float('inf'))), dict(total_points=1), dict(total_points=3.5)]:
    try:
        trend([1,2], **bad)
    except ValueError:
        continue
    raise AssertionError(bad)
tbl_html = mo.as_html(d['tbl']).text
assert 'Comparison' in tbl_html and 'Window: 1-10' in tbl_html
assert '0.28' in tbl_html
assert len(mo.as_html(d['fd']).text) > 0 and len(mo.as_html(d['nt']).text) > 0 and len(mo.as_html(d['ntr']).text) > 0
`;
  const run = spawnSync(python!, ["-I", "-X", "utf8", "-c", driver], { input: code, encoding: "utf8", windowsHide: true, timeout: 30000 });
  assert.equal(run.status, 0, run.error?.message ?? run.stderr);
});
