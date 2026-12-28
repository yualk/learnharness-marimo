import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { NORMALIZER_PY } from "../src/source/normalizer.ts";
import { normalizeNotebookSource } from "../src/helpers.ts";

function validAfterTwice(raw: string) {
  const { code } = normalizeNotebookSource(raw);
  assert.deepEqual(normalizeNotebookSource(code), { code, normalized: [] });
  const windows = process.platform === "win32";
  const args = [...(windows ? ["-3"] : []), "-I", "-S", "-c", 'import sys; compile(sys.stdin.buffer.read(), "<test>", "exec")'];
  let parse = spawnSync(windows ? "py" : "python3", args, { input: code, encoding: "utf8", windowsHide: true });
  if (windows && (parse.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT")
    parse = spawnSync("python", args.slice(1), { input: code, encoding: "utf8", windowsHide: true });
  assert.equal(parse.status, 0, parse.stderr);
  return code;
}
test("AST preserves unicode, literal defaults, comments, future imports and nested f-string expressions", () => {
  const raw = ['"""µ📚"""', "from __future__ import annotations", "@app.cell(hide_code=(not False))",
    'def _(a="lh_dark",  # café', '      *, z: str = "λ", **kw):',
    '    _label = f"{lh_dark():{2}}"', "    return"].join("\n");
  const code = validAfterTwice(raw);
  assert.ok(code.startsWith('"""µ📚"""\nfrom __future__ import annotations\nimport marimo'));
  assert.ok(code.includes('def _(a="lh_dark",  # café\n      *, z: str = "λ", lh_dark, **kw):'));
  assert.equal(code.match(/def lh_dark\(/g)?.length, 1);
});
test("binding analysis distinguishes references from nested and imported local helpers", () => {
  const raw = `@app.cell
def _():
    from local_module import palette as lh_palette
    _palette = lh_palette
    _local = [lh_plotly for lh_plotly in range(2)]
    def nested(lh_graph_from):
        return lh_graph_from()
    _alias = lh_dark
    return
`;
  const code = validAfterTwice(raw);
  assert.ok(code.includes("def _(lh_dark):\n    from local_module"));
  assert.doesNotMatch(code, /def lh_(palette|graph_from|plotly)\(/);
});
test("literal prose and reversed/parenthesized __main__ guard are not rewritten", () => {
  const raw = '"""example:\n@app.cell\ndef _():\n    lh_palette()\n"""\nimport marimo\napp = marimo.App()\n' +
    '@app.cell\ndef _():\n    obj.lh_dark()\n    return\nif ("__main__" == __name__):\n    app.run()\n';
  assert.deepEqual(normalizeNotebookSource(raw), { code: raw, normalized: [] });
});
test("positional-only, variadic and multiline signatures compile; imports stay singular", () => {
  for (const args of ['x=")", /', "*args", "**opts", 'x: str = "λ"', 'x=1, # café\n',
    'kw_val="λ", **kw: int ** kw', '**  # comment after marker\n kw',
    'x: tuple[str, ...] = ("a", "b"), **kw']) {
    const code = validAfterTwice('import marimo, math\n@app.cell\ndef _(' + args + '):\n    f = lambda: lh_dark()\n    return');
    assert.equal(code.match(/^import marimo/gm)?.length, 1);
    assert.equal(code.match(/def lh_dark\(/g)?.length, 1);
  }
});
test("syntax errors are not guessed and normalizer does not execute notebook statements", () => {
  const invalid = '@app.cell\ndef _(a="oops):\n    lh_dark()';
  assert.equal(normalizeNotebookSource(invalid).code, invalid);
  const raw = 'raise RuntimeError("never evaluated")\n@app.cell\ndef _():\n    return';
  assert.ok(validAfterTwice(raw).includes('raise RuntimeError("never evaluated")'));
});

test("existing alias/factory apps are never silently replaced", () => {
  for (const [imp,ctor] of [["import marimo as mo", "mo.App"], ["from marimo import App", "App"],
    ["from marimo import App as Notebook", "Notebook"]]) {
    const custom = `app = ${ctor}(width="medium", app_title="MY TITLE")`;
    const code = validAfterTwice(`${imp}\n${custom}\n@app.cell\ndef _():\n    _x = lh_dark\n    return\n`);
    assert.equal(code.match(/^app\s*=/gm)?.length, 1);
    assert.ok(code.startsWith(imp + "\n" + custom + "\n"));
    assert.ok(code.includes("def _(lh_dark):"));
  }
  for (const factory of ["app = make_app()", "from my_runtime import app",
    "if condition:\n    app = configured()\nelse:\n    app = other()",
    "app: object = existing"]) {
    const raw = factory + "\n@app.cell\ndef _():\n    return";
    assert.deepEqual(normalizeNotebookSource(raw), { code: raw, normalized: [] });
  }
});

test("runtime and normalizer use the same exact recognized app, before and after canonicalization", () => {
  const check = NORMALIZER_PY + String.raw`
for imp, ctor in [("import marimo", "marimo.App"), ("import marimo as m", "m.App"), ("from marimo import App as A", "A")]:
    raw = imp + '\napp = ' + ctor + '(width="medium")\n@app.cell\ndef _():\n    return'
    for text in [raw, normalize_source(raw)[0]]:
        matches = _lh_apps(_lh_ast.parse(text))
        assert len(matches) == 1
        assert _lh_ast.get_source_segment(text, matches[0]) == 'app = ' + ctor + '(width="medium")'
raw = "app = factory()\n@app.cell\ndef _():\n    return"
assert not _lh_apps(_lh_ast.parse(raw)) and normalize_source(raw)[0] == raw
`;
  const py = process.platform === "win32" ? "py" : "python3";
  const args = [...(py === "py" ? ["-3"] : []), "-I", "-S", "-"];
  let proc = spawnSync(py, args, { input: check, encoding: "utf8", windowsHide: true });
  if (py === "py" && (proc.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT")
    proc = spawnSync("python", args.slice(1), { input: check, encoding: "utf8", windowsHide: true });
  assert.equal(proc.status, 0, proc.stderr);
});

test("portable chart helpers keep author-defined helpers and add only the dependencies they need", () => {
  const custom = '@app.cell\ndef _():\n    def lh_palette():\n        return {"custom": True}\n    return (lh_palette,)';
  const code = validAfterTwice(custom+'\n\n@app.cell\ndef _():\n    _a = lh_line("baseline", True)\n    _b = lh_palette()\n    return');
  assert.equal(code.match(/def lh_palette\(/g)?.length,1);
  assert.equal(code.match(/def lh_chart_colors\(/g)?.length,1);
  assert.doesNotMatch(code,/def lh_(plotly|mpl|altair)\(/);
  const conflict = validAfterTwice(custom+'\n\n@app.cell\ndef _():\n    lh_chart_colors = 7\n    _v = lh_line("Trial")\n    return (lh_chart_colors,)');
  assert.equal(conflict.match(/def lh_chart_colors1\(/g)?.length,1);
  assert.ok(conflict.includes("return lh_dark, lh_line, lh_chart_colors1"));
  assert.ok(!conflict.includes("_lh_colors("));
  const equivalent = validAfterTwice('@app.cell\ndef _():\n    ｌｈ_chart_colors = 7\n    _v = lh_line("Trial")\n    return (ｌｈ_chart_colors,)');
  assert.equal(equivalent.match(/def lh_chart_colors1\(/g)?.length,1);
  assert.doesNotMatch(validAfterTwice('@app.cell\ndef _():\n    _f = lh_graph_from\n    return'),/def (?:lh_dark|lh_chart_colors)\(/);
});

test("all essential chart colors contrast against both actual surfaces in both themes", () => {
  // Exercise the generated Python rather than an independently duplicated palette table.
  const source = NORMALIZER_PY + '\n' + String.raw`
import textwrap
code = normalize_source('@app.cell\ndef _():\n    _x = lh_palette()\n    return')[0]
cell = next(n for n in _lh_ast.parse(code).body if _lh_cell(n) and any(getattr(c,'name',None)=='lh_palette' for c in n.body))
namespace = {}
for fn in cell.body:
    if getattr(fn, 'name', None) in ('lh_chart_colors','lh_palette'):
        exec(textwrap.dedent(_lh_ast.get_source_segment(code,fn)),namespace)
def luminance(rgb):
    c=[int(rgb[i:i+2],16)/255 for i in (1,3,5)]
    return sum((x/12.92 if x <= .04045 else ((x+.055)/1.055)**2.4)*w for x,w in zip(c,(.2126,.7152,.0722)))
for dark in (True,False):
    namespace['lh_dark']=lambda:dark
    p=namespace['lh_palette']()
    assert p['blue']==p['active']==p['text_blue'] and p['amber']==p['reference']==p['text_amber']
    for bg in ('stage','deck'):
        for key in ('fg','axis','outline','active','reference','green','purple','coral','orange','lime','math_blue','math_amber','math_green'):
            a,b=sorted((luminance(p[key]),luminance(p[bg])))
            assert (b+.05)/(a+.05) >= 4.5, (key,bg,p)
`;
  const py = process.platform === "win32" ? "py" : "python3";
  let proc = spawnSync(py, [...(py === "py"?["-3"]:[]),"-I","-S","-"], {input:source,encoding:"utf8"});
  if (py === "py" && (proc.error as NodeJS.ErrnoException)?.code === "ENOENT")
    proc=spawnSync("python",["-I","-S","-"],{input:source,encoding:"utf8"});
  assert.equal(proc.status,0,proc.stderr);
});

function runStandalone(code: string) {
  const dir = mkdtempSync(join(tmpdir(), "marimo-portable-"));
  try {
    const file = join(dir, "notebook.py");
    writeFileSync(file, code);
    const result = spawnSync(process.env.LH_CHART_PYTHON!, ["-I", file], {
      encoding: "utf8", timeout: 90_000, windowsHide: true, env: { ...process.env, MPLBACKEND: "Agg", MPLCONFIGDIR: dir },
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("standalone metrics escape every field and accept tuples or an iterable without chart helpers", {
  skip: process.env.LH_CHART_PYTHON ? false : "set LH_CHART_PYTHON to the plugin's Python interpreter",
}, () => {
  const code = validAfterTwice(`@app.cell
def _():
    _items = [("<script>", "A&B"), ("Rate", 3, "<unit>"), ("Total", 4, "kg", "<note>")]
    _html = lh_metrics(*_items).text
    assert _html == lh_metrics(_items).text == lh_metrics(iter(_items)).text
    assert _html.count("<dt") == _html.count("<dd") == 3
    assert "<script>" not in _html
    assert all(_s in _html for _s in ("&lt;script&gt;", "A&amp;B", "&lt;unit&gt;", "&lt;note&gt;", "kg"))
    assert "Rate" in lh_metrics(("Rate", 3)).text
    return`);
  assert.doesNotMatch(code, /lh_dark|lh_chart_colors/);
  runStandalone(code);
});

test("standalone Plotly respects authored height, auto-height opt-out and non-dict metadata", {
  skip: process.env.LH_CHART_PYTHON ? false : "set LH_CHART_PYTHON to the plugin's Python interpreter",
}, () => {
  runStandalone(validAfterTwice(`@app.cell
def _():
    import plotly.graph_objects as go
    _fig = go.Figure()
    _fig.update_layout(height=460)
    lh_plotly(_fig)
    assert _fig.layout.autosize and _fig.layout.height == 460
    assert _fig.layout.meta == dict(lhAutoHeight=True, lhBaseHeight=460)
    for _meta in (dict(lhAutoHeight=False, lhBaseHeight=420), "source", ["a", "b"]):
        _chart = go.Figure(layout=dict(meta=_meta))
        lh_plotly(_chart)
        assert _chart.layout.to_plotly_json()["meta"] == _meta
    return`));
});

test("exported charts execute in standalone marimo with real Plotly, Matplotlib and Altair", {
  skip: process.env.LH_CHART_PYTHON ? false : "set LH_CHART_PYTHON to the Python interpreter with the plugin's public packages",
}, () => {
  const fixture = readFileSync(new URL("./fixtures/visual-charts/semantics.py",import.meta.url),"utf8")
    .replace("    assert _fig.layout.legend.orientation == \"h\" and _fig.layout.legend.y < 0", `    _legend = _fig.layout.legend
    assert (_legend.orientation, _legend.x, _legend.xanchor, _legend.y, _legend.yanchor) == ("h", 0, "left", 1.02, "bottom")
    assert _fig.layout.transition.duration == 0
    assert _fig.layout.meta == {"lhAutoHeight": True, "lhBaseHeight": 233}
    assert _fig.layout.margin.to_plotly_json() == dict(l=41, r=18, t=38, b=48)
    _plain = go.Figure(layout=dict(showlegend=False, meta=dict(source="raw")))
    lh_plotly(_plain, height=395)
    assert _plain.layout.meta == dict(source="raw", lhAutoHeight=True, lhBaseHeight=395)
    assert _plain.layout.margin.to_plotly_json() == dict(l=56, r=18, t=12, b=48)
    assert _plain.layout.xaxis.automargin and _plain.layout.yaxis.automargin
    _fixed = go.Figure(layout=dict(title="Title", margin=dict(r=31, b=16), meta=dict(lhAutoHeight=False)))
    lh_plotly(_fixed)
    assert _fixed.layout.meta["lhAutoHeight"] is False
    assert _fixed.layout.margin.to_plotly_json() == dict(l=56, r=31, t=72, b=16)
    _hover = _fig.layout.hoverlabel
    assert (_hover.bgcolor, _hover.bordercolor, _hover.font.color) == (_p["deck"], _p["outline"], _p["fg"])
    for _axis in (_fig.layout.xaxis, _fig.layout.yaxis):
        assert _axis.gridcolor == _axis.zerolinecolor == _p["grid"]
    _styled = go.Figure(layout=dict(legend=dict(y=-.2), transition=dict(duration=175),
        hoverlabel=dict(bgcolor="navy", bordercolor="cyan", font=dict(color="white")),
        xaxis=dict(gridcolor="red", zerolinecolor="blue"), dragmode="pan"))
    lh_plotly(_styled)
    assert _styled.layout.legend.y == -.2 and _styled.layout.legend.orientation is None
    assert _styled.layout.transition.duration == 175 and _styled.layout.dragmode == "pan"
    _hover = _styled.layout.hoverlabel
    assert (_hover.bgcolor, _hover.bordercolor, _hover.font.color) == ("navy", "cyan", "white")
    assert (_styled.layout.xaxis.gridcolor, _styled.layout.xaxis.zerolinecolor) == ("red", "blue")`)
    .replace('    _parser.feed(_rows.text)', `    _twelve = pd.DataFrame({"x":range(12)})
    _parser.feed(lh_table(_twelve, page_size=5).text)
    assert _parser.table["data-pagination"] == "false"
    _parser.feed(lh_table(_twelve, pagination=True).text)
    assert _parser.table["data-pagination"] == "true"
    _parser.feed(lh_table(pd.DataFrame({"x":range(13)}), page_size=5).text)
    assert _parser.table["data-pagination"] == "true"
    _columns = {"x": list(range(25)), "y": list(range(25))}
    _parser.feed(lh_table(_columns, page_size=10).text)
    assert _parser.table["data-pagination"] == "true"
    _parser.feed(_rows.text)
    assert _parser.table["data-pagination"] == "false"`);
  runStandalone(validAfterTwice(fixture));
  runStandalone(validAfterTwice(fixture.replace("return True  # replaced", "return False  # replaced")));
});

test("standalone lh_compare builds a portable wipe widget and updates after image in place", {
  skip: process.env.LH_CHART_PYTHON ? false : "set LH_CHART_PYTHON to the plugin's Python interpreter",
}, () => {
  const code = validAfterTwice(`@app.cell
def _():
    import numpy as np
    _a = np.full((12, 18, 3), 40, dtype=np.uint8)
    _b = np.full((12, 18, 3), 200, dtype=np.uint8)
    _w = lh_compare(_a, _b, before_label="Source", after_label="Rank 2", value=45)
    assert _w.before_label == "Source" and _w.after_label == "Rank 2"
    assert _w.before_src.startswith("data:image/png;base64,")
    assert _w.after_src.startswith("data:image/png;base64,")
    assert _w.aspect == "18 / 12" and abs(_w.position - 45.0) < 1e-6
    _prev = _w.after_src
    _c = np.full((12, 18, 3), 120, dtype=np.uint8)
    _w.set_after(_c, label="Rank 8")
    assert _w.after_label == "Rank 8" and _w.after_src != _prev
    return`);
  assert.doesNotMatch(code, /def lh_dark|def lh_chart_colors/);
  runStandalone(code);
});

test("standalone lh_pane and lh_plotly self-healing enforce constrain=domain, margin floor, and side attributes", {
  skip: process.env.LH_CHART_PYTHON ? false : "set LH_CHART_PYTHON to the plugin's Python interpreter",
}, () => {
  const code = validAfterTwice(`@app.cell
def _():
    import marimo as mo
    import plotly.graph_objects as go
    _p = lh_pane(mo.md("Left"), "left", width="340px")
    assert 'data-lh-pane="left"' in _p.text and "width:340px" in _p.text
    _fig = go.Figure([go.Scatter(x=[0, 1], y=[0, 1], name="A"), go.Scatter(x=[0, 1], y=[1, 0], name="B")])
    _fig.update_layout(title="Tight", margin=dict(l=40, r=10, t=44, b=30))
    import numpy as np
    _fig.update_xaxes(range=[0, 1], tickvals=[0, 1], ticktext=np.array(["Start", "Finish<br>line"]))
    _fig.update_yaxes(range=[0, 1], scaleanchor="x", scaleratio=1)
    lh_plotly(_fig)
    assert _fig.layout.margin.b >= 82 and _fig.layout.xaxis.title.standoff >= 26
    assert _fig.layout.margin.t == 72 and _fig.layout.margin.autoexpand is False
    assert _fig.layout.xaxis.constrain == "domain" and _fig.layout.yaxis.constrain == "domain"
    assert _fig.layout.xaxis.constraintoward == "left" and _fig.layout.meta["lhSquare"] is True
    return`);
  runStandalone(code);
});

test("runtime helpers avoid viewport-height units that oscillate inside auto-height inline iframes", async () => {
  const { RUNTIME_HELPERS_PY } = await import("../src/source/normalizer.ts");
  assert.doesNotMatch(RUNTIME_HELPERS_PY, /\b\d+(?:\.\d+)?(?:d|s|l)?vh\b/i);
});
