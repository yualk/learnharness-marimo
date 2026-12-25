import type { PluginSettings } from "./contract.ts";

export function buildTeacherInstructions(settings: PluginSettings): string {
  const routing = settings.preferOverDemo
    ? "ALWAYS call `marimo_visualize` instead of the built-in `demo`, except for shaders/60fps games."
    : "Prefer marimo_visualize when reactive Python beats demo.";
  return `${routing}
Write code as plain Python cells split by "# %%". Imports, wiring, theme and layout are added for you. Fix a failed draft with a small edit, not a rewrite.
Teach one question: one main control, linked live charts with fixed axis ranges, a plain takeaway with value and units. Never rely on color alone. Local data only.
Unsure: marimo_widget_help(["choose"]). Before a CamelCase widget or lh_board, ask marimo_widget_help for it.
trace an algorithm, tree or matrix: s = lh_steps(graph={"S": {"A": 4}}); inside the real algorithm s.add("Expand S", on="S", path="SA", done=seen, tag={"S": "g=0"}, vars={"cost": 0}, lists={"Queue": q}, grids={"W": w}, mark={"W": (row, col)}, ask="Next?"); last line s
number: mo.ui.slider
equation: TangleLatex; derivation: FormulaAnimation
angle: CircularSlider
drag things on a map: lh_board; drag on a chart: ChartPuck
maze: GridDraw; graph: EdgeDraw
clusters, classifier: ScatterWidget
field, kernel: HeatmapSelect
matrix: mo.ui.matrix
sketched curve: SplineDraw, BezierCurve
images: lh_compare; sound: mo.audio
subgroups: mo.ui.altair_chart; many features: ParallelCoordinates
prior: TangleDistribution; order: SortableList
true 3D only: ThreeWidget
Helpers: lh_plotly(fig), lh_metrics((label, value, unit)), lh_line(name), lh_table(rows), lh_altair(chart).`;
}

const comparisonTable = `Show 4–8 summary rows beside or below the brush: lh_table(rows, text_justify_columns={"n": "right", "Slope": "right"}, format_mapping={"Slope": lambda s: f"↗ +{s:.2f}" if s > 0 else f"↘ −{abs(s):.2f}" if s < 0 else "→ 0.00"}). Use signed cues (↗ +0.68, ↘ −0.50), not color alone. Collapse only raw observations: mo.accordion({"Inspect rows":lh_table(rows)}).`;

const WIDGET_RECIPES = {
  choose: `Pick in this order.
1. Name the question in one sentence and the one quantity the learner changes. If nothing changes, answer in text or use a static figure, not a visualizer.
2. Match the relationship to the chart:
- y against x, or change over time: line. Two outcomes that compete (cost vs quality, bias vs variance): plot one against the other with the current setting marked.
- Function of two variables: Heatmap or Contour; use a 3D surface only when its shape is the lesson.
- Geometry, forces, linear maps, planar mechanisms: 2D plot with equal axis scales. Spatial mechanisms and true 3D clouds: 3D with a numeric readout.
- Distribution: histogram or density. Few categories: sorted bars. Share of a whole: stacked bar, not pie.
- Class regions: discrete Heatmap plus points. Networks: node-link graph up to about 30 nodes, then a matrix heatmap.
- Algorithm progress, hand tracing, exam practice, matrix shapes, backprop: lh_steps over the real state.
3. Match the control to the quantity: position → drag it (lh_board, ChartPuck); angle → dial; coefficient → TangleLatex; matrix → mo.ui.matrix; data → ScatterWidget; plain number → slider.
4. Test the control on paper at its low, middle and high ends. If the result barely moves, change the range, use log-spaced steps=[...], or plot the quantity that does move (for example a trade-off curve with a moving marker).
Avoid: 3D for flat data; dual y-axes; two controls for one value; a widget because it looks impressive; tables or stat rows in place of the chart; training accuracy alone for overfitting.`,
  chartpuck: `ChartPuck.from_callback(draw_fn=lambda ax,puck: ax.axvline(puck.x[0]), x_bounds=(-3,3), y_bounds=(-2,2), figsize=(5.5,4), x=0., y=0., throttle=80). Callback gets cleared axes at init/drag. w.x[0], w.y[0]: lists; seed equal lengths for multiple pucks. Offer labeled x/y inputs.`,
  griddraw: `GridDraw(rows=8, cols=8, width=300, height=300, theme="dark" if lh_dark() else "light"). w.dots: [row,col] sites 0…8 inclusive (use 7×7 for 8×8 sites). w.lines: orthogonal {"from":[r,c],"to":[r,c]} walls. Both may be empty.`,
  edgedraw: `EdgeDraw(names=["A","B","C"], directed=True, links=[("A","B")], width=300, height=260). Display in an upstream cell (never re-display inside a downstream cell reading w.links). Read e["source"],e["target"] from w.links. lh_graph_from(w) keeps isolates; for PageRank use max_iter=1000 or linear solve so cycles never fail convergence.`,
  scatterwidget: `ScatterWidget(data=[{"x":0.3,"y":0.6,"color":"#1f77b4"}], n_classes=4, brushsize=18). Display upstream (never re-display downstream). Seed #1f77b4/#ff7f0e/#2ca02c/#d62728 inside the widget's width×height coordinates. lh_scatter_xy(w): (n,2) floats; guard small n. X,y=w.data_as_X_y (y may be a list—wrap np.asarray(y)). Plot discrete decision regions with go.Heatmap (not go.Contour on class integers, which invents fake middle-class borders). Label classes too. Draw every class trace and region in its stored w.data color (go.Scatter marker color=c, with a line=dict(color=lh_palette()["fg"], width=1) outline) plus a distinct symbol, so painted and plotted classes match. For overfitting, plot held-out or cross-validated accuracy, not training accuracy alone.`,
  heatmapselect: `For zero jitter, create heatmap=HeatmapSelect(np.zeros((48,48)), x_range=(0,1), y_range=(0,1), x_label="x", y_label="y", cmap="cividis", cell_width=8, cell_height=8, throttle=50) once in a parameter-independent cell. In that same cell, create w = mo.ui.anywidget(heatmap) and display w before return. Never re-display w in a reactive downstream mo.hstack: each rebuild remounts the view. In a downstream reactive cell call heatmap.set_image(grid) on slider changes; keep shape and domains fixed, never recreate the canvas. If w.pinned_cell is not None: row,col=w.pinned_cell; use grid[row,col], heatmap.x_at(col), heatmap.y_at(row). w.hover_cell previews; pinned_row/col may be 0 or None. Show axis ranges and color scale in text. Give native labeled row/column inputs: x, y and value with units without hover or color.`,
  playslider: `PlaySlider(value=0, min_value=0, max_value=N-1, step=1, interval_ms=200, loop=False, width=280). Read int(round(w.value["value"])); no sleep loop.`,
  tanglelatex: `TangleLatex(latex=r"f(x)=\\tangle{a}x^2", parameters={"a":{"value":1.50,"min_value":-4,"max_value":4,"step":0.05,"digits":2,"pixels_per_step":3}}, theme="dark" if lh_dark() else "light"). Match digits to step and set pixels_per_step for smooth dragging. Use a raw string (not a tab), ≤55 visible chars. Beside a compact dial, give the equation room: mo.hstack([mo.style(eq, flex="0 1 38rem", min_width="min(100%, 260px)", max_width="100%"), dial], wrap=True). Plot w.values["a"]; while w.dragging add a dashed, named ghost curve from w.committed_values["a"]; compute audio/heavy outputs from w.committed_values so drags stay smooth. Fix axes; equal on release. KaTeX is bundled in LearnHarness; use the offline recipe for standalone notebooks without CDN access.`,
  formulaanimation: `FormulaAnimation(title="Solve for x", steps=[{"tex":r"2x+4=10","note":"Start"},{"tex":r"2x=6","note":"Subtract 4"},{"tex":r"x=3","note":"Divide by 2"}], spotlight=False, height=240, theme="dark" if lh_dark() else "light"). One reason per step; prev/next; read w.step. Keep spotlight=False unless a final highlight frame is explicitly wanted.`,
  circularslider: `CircularSlider(start=0, stop=360, step=5, value=45, size=140, thickness=14, label="Phase °", color=lh_palette()["blue"]) or CircularRangeSlider(start=0, stop=360, step=5, value=(30,150)). w.value["value"]: degrees or (lo,hi); radians for trig.`,
  splinedraw: `SplineDraw(spline_fn=fn, width=300, height=260): fn(x,y) returns two 1D arrays; guard few distinct x. Read w.data,w.curve,w.curve_error. BezierCurve(points=[{"x":0.1,"y":0.2},{"x":0.5,"y":0.9},{"x":0.9,"y":0.3}], x_bounds=(0,1), y_bounds=(0,1), show_axes=True, width=300, height=260): w.points, w.samples, w.t.`,
  threewidget: `ThreeWidget(data=[{"x":1.,"y":2.,"z":3.,"color":"#38bdf8","size":0.2}], width=300, height=300, show_grid=True, show_axes=True, dark_mode=lh_dark(), axis_labels=["X","Y","Z"]). Fix xlim/ylim/zlim close to the data so the cloud fills the view (size about 5% of the axis span); give a 2D/numeric equivalent.`,
  sortablelist: `SortableList(["O(n)","O(1)","O(n^2)","O(log n)"], label="Fastest growth last"). Compare w.value["value"] (ordered strings) to target. Shuffle; hint at first inversion.`,
  parallelcoordinates: `ParallelCoordinates(data=df,color_by="label",height=360) : pandas/Polars or records. df.iloc[w.selected_indices], not UIDs. Read w.brush_extents,w.selected_uids,w.filtered_uids.`,
  tangledistribution: `TangleDistribution("beta",params={"a":2.,"b":2.},bounds={"a":(0.1,10),"b":(0.1,10)}). mo.md(rf"Prior: {w}"); w.params,w.pdf(x),w.cdf(x),w.mean,w.sd. Shapes >0.`,
  tanglechoice: `TangleChoice(["Call","Put"]); mo.md(rf"Price a {w} option"); w.choice is a string.`,
  tangleslider: `TangleSlider(amount=0.5,min_value=0.,max_value=1.,step=0.01,digits=2); mo.md(rf"Offset: {w}"); read w.amount. Primary: labeled mo.ui.slider(...,show_value=True).`,
  matrix: `m=mo.ui.matrix([[1.,0.],[0.,1.]],min_value=-3,max_value=3,step=0.05,precision=2). Display m in its own upstream cell with breathing room (never re-display m in a cell reading m.value, or edits remount and jitter). np.asarray(m.value); use symmetric=True if needed. Check invertibility or Markov row sums. For convolution, match the matrix colors: blue (+), pink (−), muted (0). Label the key, keep input grayscale and map signed responses to blue/pink with brightness proportional to clipped magnitude.`,
  stat: `Use mo.stat or mo.callout sparingly when KPIs or threshold warnings genuinely clarify—skip decorative card grids when a crisp inline mo.md readout or compact summary table is clearer. When using a row of stats, put a short caption on every card so heights match: mo.hstack([mo.stat(value=f"{peak:.1f} V",label="Peak",caption="Measured"),mo.stat(value=f"{limit-peak:+.1f} V",label="Headroom",caption="To limit")], widths="equal", wrap=True). Keep mo.callout(..., kind="neutral"|"info"|"warn"|"success") concise.`,
  metrics: `lh_metrics(("Rise (90%)", f"{rise:.2f}", "s"), ("Peak", f"{peak:.3f}", "m", f"{overshoot:.1f}% overshoot")). Show 2–4 live readings with units in an unboxed Swiss/Tufte typographic strip. Keep fixed decimal precision per reading; use the optional fourth field for context. No card boxes or bold middot markdown lists.`,
  state: `get_s,set_s=mo.state(0); step=mo.ui.button(label="Step +1",on_click=lambda _: set_s(lambda v:v+1)); reset=mo.ui.button(label="Reset",on_click=lambda _: set_s(0)). Display both; read get_s() downstream. Event-only updates; append new lists, not mutation/resampling.`,
  media: `Prefer lh_compare(before_rgb, after_rgb, before_label="Original", after_label="After") created once upstream and updated in-place downstream via w.set_after(new_rgb, label="Rank k") for zero-flicker atomic swaps that preserve wipe position. Fallback: generate matched uint8 (H,W,3) NumPy arrays about 300–420px wide and wrap mo.style(mo.image_compare(before_rgb,after_rgb,value=50,width="100%"), width="100%", aspect_ratio=f"{W} / {H}"); value is %. For mo.audio(src=wave_1d,rate=44100), use 2–3s clips with a short fade-in/out envelope to avoid clicks. Chrome shows 0:00 for sub-second clips. For amplitude use normalize=False, samples in [-1,1].`,
  authoring: `Plain Python cells split by "# %%". The plugin adds what it can work out: imports for mo, np, pd, go, px, alt, nx, math and wigglystuff widgets, cell arguments and returns, mo.ui.anywidget(...) wrappers, a new cell where a control is first read, private copies of names reused across cells (fig, i), and a side-by-side layout for a drawing canvas and its chart. The last expression of a cell is what it shows. A complete marimo notebook is also accepted.
Example:
gain = mo.ui.slider(0.1, 5, step=0.1, value=1, label="Gain K", show_value=True)
t = np.linspace(0, 10, 300)
# %%
fig = go.Figure(go.Scatter(x=t, y=1 - np.exp(-gain.value * t)))
fig.update_xaxes(title="Time (s)", range=[0, 10]).update_yaxes(title="Output (V)", range=[0, 1.2])
mo.vstack([lh_plotly(fig), lh_metrics(("Rise time", f"{2.2 / gain.value:.2f}", "s"))])
Preinstalled: numpy, scipy, scikit-learn, pandas, plotly, altair, matplotlib, networkx, wigglystuff. More helpers: lh_steps, lh_board, lh_compare, lh_palette(), lh_dark(), lh_mpl(), lh_scatter_xy(w), lh_graph_from(w). To change a saved lesson, send marimo_update_visualizer one edit; read it first only if you no longer have the source.`,
  board: `board = lh_board(points={"S": (1, 2), "T": (8, 9)}, boxes=[(3, 5, 0, 4)], xlim=(0, 10), ylim=(0, 10), snap=1, label="Map"). Boxes are (left, right, bottom, top). Points and boxes drag with mouse, touch or arrow keys. Show board in its own cell. In a later cell read board.points["S"] and board.boxes, compute, then call board.draw([dict(x=xs, y=ys, color="#f472b6", dash=False, width=3)], heat=grid) to redraw in place; heat is a 2D array with row 0 at the bottom. dots=True draws points instead of a line. Say what can be dragged, and show a clear message when a dragged layout has no answer. Good for planning, geometry, vectors, optics, circuits and forces.`,
  steps: `s = lh_steps(graph=None, levels=(), pos=None, axes=None), then s.add(say, on, done, cut, hide, path, tag, label, vars, lists, grids, mark, ask). Record inside the real algorithm; Python runs once and stepping is instant.
graph: {"S": ["A", "B"]} or {"S": {"A": 4}} with edge costs. Trees, chains and layered graphs lay themselves out; pos={"S": (0, 1)} overrides. levels=["MAX", "MIN"] names tree rows.
on: current node. done: finished. cut: pruned. hide: not in the tree yet. path: nodes in order. tag: small text on a node ("g=3 h=2"). label: replaces a node's text.
vars: named values. lists: queue, stack, visited. grids: matrices or tables, with their shape shown; axes={"X": ("example", "feature")} names rows and columns. mark: {"Queue": 0} (or -1 for a stack top), {"X": (row, col)}, {"X": (None, col)} for a column, or a list of these.
done, cut, hide, tag, label, vars, lists and grids stay until changed; on, path, mark and ask apply to one step. ask poses the exam question that the next step answers. A slider or dropdown above can rerun the algorithm: the learner stays on the same step.`,
  perf: `Avoid @mo.cache in new notebooks. Separate expensive fits from display-only controls: compute a parameter sweep in its own cell that doesn't take the slider, then mark the slider's position downstream. Defer tabs: mo.lazy(lambda: build_tab()). Submit: f=mo.ui.form(mo.md("{a} {b}").batch(a=control_a,b=control_b),submit_button_label="Run"); guard f.value is not None before f.value["a"]. Or mo.ui.run_button(label="Run").`,
  inputs: `w=mo.ui.range_slider(start=0,stop=10,step=0.5,value=[2,7],show_value=True); lo,hi=w.value. mo.ui.number(start=1,stop=100,step=1,value=10): guard None before int. mo.ui.slider(0.,1.,step=0.01,show_value=True). mo.ui.data_editor(df,editable_columns=["score"]): read .value.`,
  altair: `chart=mo.ui.altair_chart(lh_altair(alt.Chart(df).mark_point().encode(x="x:Q",y="y:Q",shape="group:N",color="group:N").properties(width="container")),chart_selection="interval",legend_selection=False). Style final chart only. Downstream, compare chart.value with chart.dataframe by group; guard empty selections and undefined slopes. Range inputs can mirror a brush. ${comparisonTable}`,
  table: `lh_table(rows, label="Measurements") returns a quiet mo.ui.table: no dtype badges, summaries, search, download or selection by default. Pass selection="single" only if the lesson uses the selected row. ${comparisonTable} Keep units and meaningful IDs/dates. For a filtered pandas frame only, reset_index(drop=True) if its index is merely row positions. Never truncate data silently.`,
  plotly: `lh_plotly(fig, height=360) returns mo.ui.plotly; don't rewrap. selectable=True: chart.value is point dicts or []. Prefer go.Contour/Heatmap to WebGL Streamtube. 3D scenes turn, zoom and reset on their own: set scene_camera to a clear first view and keep axis ranges fixed. Fix both axis ranges while scrubbing (fig.update_xaxes(range=[xmin,xmax],automargin=True); fig.update_yaxes(range=[ymin,ymax])); flag clipping. For equal units in phase portraits or 2D geometry use fig.update_xaxes(constrain="domain") and fig.update_yaxes(scaleanchor="x", scaleratio=1, constrain="domain"). Pair linked views side by side with mo.hstack([left, right], widths="equal", wrap=True).`,
  matplotlib: `fig,ax=lh_mpl(figsize=(5.5,3.6)); ax.plot(x,y); display fig. Fix ax.set(xlim=(xmin,xmax),ylim=(ymin,ymax)) to compare. Figure + FigureCanvasAgg, 135dpi, constrained. No global pyplot/close("all").`,
  mermaid: `mo.mermaid("flowchart LR\\n A[Input] --> B[Output]") auto-themes; no fences; simple IDs; quote punctuation.`,
  layout: `Pairs, heights, centering and full-screen sizing are automatic. Compose one row that answers the question: mo.hstack([left, right], widths="equal", wrap=True) for responsive charts side by side, and stack at 320px. For equal units use scaleanchor="x", scaleratio=1, constrain="domain". Put governing equations in $$...$$ in neutral ink; tint at most two symbols with \\textcolor using lh_palette()["math_blue"/"math_amber"] when a trace shares that color. Reuse controls. Keep derivations open and only raw tables in mo.accordion({"Details": details}). Use lh_metrics(...) for 2–4 independent values. Display persistent widgets in a parameter-independent cell and call set_image downstream. Lock fixed numeric axis ranges while scrubbing. Shapes to start from: equationbench, manipulation, transform, comparator, scope.`,
  equationbench: `Living Equation (Bret Victor / Tern Rail): left column (flex="1 1 18rem") holds editable TangleLatex/TangleChoice + a live plain-English sentence explaining the active result; right column (flex="2 1 26rem") holds one tall focal chart with the current point annotated directly on the curve. No bottom metrics bar.`,
  manipulation: `Manipulation Table (Distill): dominant left draggable canvas (ChartPuck/ScatterWidget/BezierCurve, flex="2 1 26rem") paired with a slim right lab-notebook column (flex="1 1 16rem") containing one question, governing equation, and live coordinates. Draw vectors/tangents inside the diagram.`,
  transform: `Transformation Bench (3Blue1Brown): compose left-to-right as Input space (flex="1 1 17rem") → editable mo.ui.matrix + live det/area scale centered (flex="0 1 12rem") → Transformed space (flex="1 1 17rem"). Match axis domains and scaleanchor="x", scaleratio=1 on both plots.`,
  comparator: `Optical Comparator (Ciechanowski): create w = lh_compare(before, after, before_label="Original", after_label="Rank k") once upstream and call w.set_after(rec, label=...) downstream. Match image aspect ratio to adjacent plot height (~365px inline); both expand proportionally in fullscreen. Put derivations in mo.accordion.`,
  scope: `Listening Score / Shared Crosshair: stack time-aligned traces in one Plotly figure with hovermode="x unified" (or pair waveform + compact spectrum side by side), tuck CircularSlider/PlaySlider beside controls, and place mo.audio directly beside a 1-sentence listening cue.`,
  predict: `Quiet prediction reveal: prediction=mo.ui.radio(["Increases","Decreases","Unchanged"],label="When speed doubles, kinetic energy…").form(submit_button_label="Commit prediction"); explore=mo.ui.checkbox(label="Skip prediction and explore"). Display both. Reveal downstream if prediction.value is not None or explore.value, plotting the learner's committed prediction directly inside the chart as a labeled reference marker/ghost instead of a quiz banner. Optional hint: mo.accordion({"Hint":mo.md("Which term is squared?")}); never send the prediction automatically.`,
  reference: `Pin-current snapshot & baseline comparison: use get_pin, set_pin = mo.state(None) with a quiet "Pin current" button (on_click=lambda _: set_pin(current_params)) and "Clear" button so learners can freeze any state as a dashed reference curve alongside the live curve! On identical axes use the same seed, units and initial conditions; name current (solid) and reference (dashed) via lh_line("Pinned", reference=True). Annotate both values and signed Δ with units on the changed mark; if labels collide, use a text key.`,
  offline: `Native controls only, 2 kg mass:
speed = mo.ui.slider(1, 4, value=1, step=1, label="Speed (m/s)", show_value=True)
mo.vstack([mo.md("What happens to kinetic energy when speed doubles? E = ½mv²."), speed])
# %%
_energy = speed.value**2
mo.md(f"Current: {_energy} J; reference at 1 m/s: 1 J; change: {_energy-1:+g} J.")`,
};

type Recipe = keyof typeof WIDGET_RECIPES;
const aliases: Record<string, Recipe> = {
  lhboard: "board", drag: "board", map: "board", cells: "authoring", rules: "authoring",
  choosing: "choose", pick: "choose", which: "choose", visual: "choose", chart: "choose", tools: "choose",
  causal: "reference", comparison: "reference", controldeck: "layout", hint: "predict", nativeequation: "offline",
  prediction: "predict", predictobserveexplain: "predict", poe: "predict", baseline: "reference", ghost: "reference", assessment: "predict",
  puck: "chartpuck", grid: "griddraw", graph: "edgedraw", scatter: "scatterwidget",
  heatmap: "heatmapselect", play: "playslider", distribution: "tangledistribution",
  choice: "tanglechoice", brush: "altair", altairbrush: "altair", altairchart: "altair",
  mpl: "matplotlib", tabs: "layout", accordion: "layout",
  formula: "tanglelatex", equation: "tanglelatex", latex: "tanglelatex",
  derivation: "formulaanimation",
  lhsteps: "steps", trace: "steps", stepper: "steps", algorithm: "steps", tree: "steps", queue: "steps", stack: "steps", backprop: "steps", search: "steps",
  angle: "circularslider", dial: "circularslider", circular: "circularslider", circularrangeslider: "circularslider",
  spline: "splinedraw", curve: "splinedraw", bezier: "splinedraw", beziercurve: "splinedraw",
  three: "threewidget", "3d": "threewidget", webgl: "threewidget",
  sortable: "sortablelist", rank: "sortablelist", order: "sortablelist",
  parallel: "parallelcoordinates", parcoords: "parallelcoordinates",
  kpi: "stat", callout: "stat", readout: "metrics", readouts: "metrics", lhmetrics: "metrics",
  step: "steps", button: "state", form: "perf", runbutton: "perf", lhtable: "table",
  audio: "media", imagecompare: "media", compare: "media", image: "media", lhcompare: "comparator",
  rail: "equationbench", equationrail: "equationbench", livingequation: "equationbench",
  manipulationtable: "manipulation", transformbench: "transform", opticalcompare: "comparator",
  microscope: "heatmapselect", fieldmicroscope: "heatmapselect", listeningscore: "scope", crosshair: "scope",
  pin: "reference", snapshot: "reference", pincurrent: "reference",
  cache: "perf", lazy: "perf", rangeslider: "inputs", dataeditor: "inputs", slider: "inputs", number: "inputs",
};

const WIDGETS = /^(board|steps|chartpuck|griddraw|edgedraw|scatterwidget|heatmapselect|playslider|tangle.*|formulaanimation|circularslider|splinedraw|threewidget|sortablelist|parallelcoordinates)$/;

/** Recipes for what a failed lesson used, so fixing it does not need another help call. */
export function failureHelp(error: string, code: string): string {
  if (!/TypeError|AttributeError|TraitError|KeyError/.test(error) || error.includes("Did you mean")) return "";
  const used = Object.keys(WIDGET_RECIPES).filter(key => WIDGETS.test(key) && new RegExp(`\\b(?:lh_)?${key}\\s*[(.]`, "i").test(code));
  const named = used.filter(key => new RegExp(`(?:lh_)?${key}`, "i").test(error));
  const pick = (named.length ? named : used)[0];
  return pick ? `\n${WIDGET_RECIPES[pick as Recipe]}` : "";
}

export function getWidgetHelp(widgets?: string[]): string {
  const keys = widgets?.map(name => name.trim().toLowerCase().replace(/^@?(wigglystuff\.|mo\.(ui\.)?)/, "").replace(/[-_ ]/g, ""));
  const overview = !keys?.length || keys.includes("all");
  const requested = new Set(overview ? ["choose", "authoring"] :
    keys.map(key => Object.hasOwn(aliases, key) ? aliases[key]! : key));
  const output: string[] = [];
  if (overview || [...requested].some(key => !Object.hasOwn(WIDGET_RECIPES, key))) {
    output.push(`Available widgets: ${Object.keys(WIDGET_RECIPES).join(", ")}. Request names for details.`);
  }
  for (const key of requested) {
    if (Object.hasOwn(WIDGET_RECIPES, key)) output.push(WIDGET_RECIPES[key as Recipe]);
  }
  return output.join("\n\n");
}
