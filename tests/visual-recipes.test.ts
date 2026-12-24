import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { DEFAULT_SETTINGS } from "../src/contract.ts";
import { normalizeNotebookSource } from "../src/helpers.ts";
import { buildTeacherInstructions, getWidgetHelp } from "../src/instructions.ts";

test("both standing prompts guide linked exploration without worked recipes", () => {
  for (const preferOverDemo of [true, false]) {
    const text = buildTeacherInstructions({ ...DEFAULT_SETTINGS, preferOverDemo });
    for (const instruction of [
      "one control", "linked live visuals", 'widths="equal"', "value and units", "not color alone",
      "320px", "marimo_widget_help", "lh_table", "lh_altair", "lh_line", "mo.stat/mo.callout sparingly",
      "2–4 live readings with units", "lh_metrics", "unboxed",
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
  const cells = recipe.slice(recipe.indexOf("@app.cell"));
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
    assert.match(prompt,/live visual.*plain takeaway/);
    assert.match(prompt,/Collapse secondary tables\/proofs in mo.accordion/);
  }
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
