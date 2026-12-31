import type { PluginSettings } from "./contract.ts";

export function buildTeacherInstructions(settings: PluginSettings): string {
  const routing = settings.preferOverDemo
    ? "ALWAYS call `marimo_visualize` instead of the built-in `demo`"
    : "Prefer marimo_visualize when reactive Python beats demo";
  return `${routing} (plain Python cells split by "# %%"): an instrument to play with, not a page to read.
One hands-on control, Two linked views of a real model, live readings lh_metrics((k,v)), One sentence with live numbers.
Never rely on color alone; color only terms with a matching trace.
Fixed axis ranges: lh_plotly([lh_line(k,x=x,y=y)],xaxis=(l,h),yaxis=(l,h)); lh_table; lh_altair; WidgetFlow.
If new, ask for each CamelCase widget or lh_board you use once; marimo_widget_help(["example"]).
Controls: coefficient: lh_formula; angle: CircularSlider; matrix: mo.ui.matrix; else mo.ui.slider.
Visuals: map, geometry: lh_board; point on a chart: ChartPuck; maze: GridDraw; graph: EdgeDraw; clusters, classifier: ScatterWidget; field, kernel: HeatmapSelect; curve: SplineDraw, BezierCurve; spatial motion: Plotly 3D or ThreeWidget; one step slider drives both views or lh_steps beside a chart; images: lh_compare; sound: mo.audio; derivation: FormulaAnimation; prior: TangleDistribution; code/SQL: lh_code_lab; multi-angle views: lh_lenses; subgroups: mo.ui.altair_chart; many features: ParallelCoordinates; order: SortableList.`;
}

const comparisonTable = `Show 4–8 summary rows beside or below the brush: lh_table(rows, text_justify_columns={"n": "right", "Slope": "right"}, format_mapping={"Slope": lambda s: f"↗ +{s:.2f}" if s > 0 else f"↘ −{abs(s):.2f}" if s < 0 else "→ 0.00"}). Use signed cues (↗ +0.68, ↘ −0.50), not color alone. Collapse only raw observations: mo.accordion({"Inspect rows":lh_table(rows)}).`;

const WIDGET_RECIPES = {
  formula: `lh_title("Question?", r"\\blue{y} = \\pink{a}x") shows the question and a formula tinted \\blue, \\pink, \\teal, \\gold, \\purple, \\orange or \\lime, the same colors as lh_palette() and lh_line. eq = lh_formula(r"\\blue{y} = \\tangle{a}x", a=(2, 0, 5, 0.1, "pink")): each name=(value, low, high, step, color); give a color only when a mark with that color shows what the number does, and leave it out otherwise. Numbers drag, or click to type. Read eq.values["a"] in a later cell. While eq.dragging, eq.committed_values holds the values from before the drag, for a dashed ghost curve. Use one of the two for a formula, never both. Width budget: <=32 visible chars/line in a left pane (split at = with \\\\begin{aligned}…\\\\\\\\…\\\\end{aligned} or place wide hero equations full-width above panes; never chain two equations with \\\\qquad in a narrow rail), <=55 elsewhere.`,
  example: `The standard to match, in full:
lh_title("Where do two waves cancel?")
eq = lh_formula(r"I(\\theta) = 4\\cos^2\\!\\left(\\frac{\\pi \\cdot \\tangle{d}\\,\\sin\\theta}{\\tangle{lam}}\\right)", d=(3, 1, 6, 0.1, "blue"), lam=(1, 0.5, 2, 0.05))
eq
# %%
p = lh_palette()
d, lam = eq.values["d"], eq.values["lam"]
x, y = np.meshgrid(np.linspace(-8, 8, 90), np.linspace(0, 12, 90))
wave = sum(np.cos(2 * np.pi * np.hypot(x - s * d / 2, y) / lam) for s in (-1, 1))
scene = go.Figure(go.Surface(x=x, y=y, z=wave, cmin=-2, cmax=2, showscale=False))
scene.add_scatter3d(x=[-d / 2, d / 2], y=[0, 0], z=[2.4, 2.4], mode="markers", marker=dict(size=6, color=p["blue"]))
scene.update_layout(title="Ripples from two sources, drag to turn", showlegend=False, scene=dict(zaxis_range=[-6, 6], xaxis_title="x (cm)", yaxis_title="y (cm)", zaxis_title="height"))
angle = np.linspace(-60, 60, 400)
light = 4 * np.cos(np.pi * d * np.sin(np.radians(angle)) / lam) ** 2
dark = np.degrees(np.arcsin(min(1, lam / (2 * d))))
curve = go.Figure(go.Scatter(x=angle, y=light, fill="tozeroy", **lh_line("Intensity")))
curve.add_scatter(x=[-dark, dark], y=[0, 0], mode="markers", name="First dark angle", marker=dict(size=11, symbol="diamond", color=p["pink"]))
curve.update_layout(title="What reaches a far screen").update_xaxes(title="Angle (deg)", range=[-60, 60]).update_yaxes(title="Intensity", range=[0, 4.4])
mo.vstack([
    mo.hstack([lh_plotly(scene, height=380), lh_plotly(curve, height=380)], widths="equal", wrap=True),
    lh_metrics(("First dark angle", f"{dark:.1f}", "deg", "waves half a cycle apart"), ("Spacing d", f"{d:.1f}", "cm", "between sources"), ("Wavelength", f"{lam:.2f}", "cm", "crest to crest")),
    mo.md(f"At **{dark:.1f}°** one wave travels {lam / 2:.2f} cm farther, so crest meets trough. Spread the sources and the dark angle shrinks."),
])
Why it works: the numbers in the formula are the control, both charts show the same state, and d is blue because the sources it moves are blue. A lesson with one flat chart, a stepper alone, or paragraphs of text is not finished. Choose a rich enough case: a landscape with several valleys, a real map, a cloud of points, not three boxes.`,
  choose: `Pick a layout for the question, not a fixed chart count. Ask for ["layout"] for pane code. A canvas counts as a view. Keep readings beside the result, not in a default footer.
Instrument Split (forces): question + lh_formula + lh_board | 3D surface + lh_metrics + live cue.
Living Equation Rail (coefficients): question + lh_formula + cue + readings | tall annotated chart or lh_lenses.
Transform Bench: input → editable mo.ui.matrix + det/eigenvalues → output.
Trace Studio (algorithms): lh_steps | chart + readings + cue.
Optical Comparator (images): lh_compare + control | spectrum + readings.
Code Workbench: lh_code_lab + res.panel | tall live target vs actual.
Use equal scales for geometry, discrete Heatmap + points for classes, density + theory for sampling, shared seeds + signed Δ for comparisons. Check low/mid/high visibly move marks on locked axes. Avoid dual y-axes, 3D for flat data or training accuracy alone.`,
  chartpuck: `ChartPuck.from_callback(draw_fn=lambda ax,puck: ax.axvline(puck.x[0]), x_bounds=(-3,3), y_bounds=(-2,2), figsize=(5.5,4), x=0., y=0., throttle=80). Callback gets cleared axes at init/drag; use lh_palette() colors (no hardcoded light fills/text) and compact frameless legends or direct labels. w.x[0], w.y[0]: lists; seed equal lengths for multiple pucks. Offer labeled x/y inputs.`,
  griddraw: `GridDraw(rows=8, cols=8, width=300, height=300, theme="dark" if lh_dark() else "light"). w.dots: [row,col] sites 0…8 inclusive (use 7×7 for 8×8 sites). w.lines: orthogonal {"from":[r,c],"to":[r,c]} walls. Both may be empty.`,
  edgedraw: `EdgeDraw(names=["A","B","C"], directed=True, links=[("A","B")], width=300, height=260). Display in an upstream cell (never re-display inside a downstream cell reading w.links). Read e["source"],e["target"] from w.links. lh_graph_from(w) keeps isolates; for PageRank use max_iter=1000 or linear solve so cycles never fail convergence.`,
  scatterwidget: `ScatterWidget(data=[{"x":0.3,"y":0.6,"color":"#1f77b4"}], n_classes=4, brushsize=18). Display upstream (never re-display downstream). Seed #1f77b4/#ff7f0e/#2ca02c/#d62728 inside the widget's width×height coordinates. lh_scatter_xy(w): (n,2) floats; guard small n. X,y=w.data_as_X_y (y may be a list—wrap np.asarray(y)). Plot discrete decision regions with go.Heatmap (not go.Contour on class integers, which invents fake middle-class borders). Label classes too. Draw every class trace and region in its stored w.data color (go.Scatter marker color=c, with a line=dict(color=lh_palette()["fg"], width=1) outline) plus a distinct symbol, so painted and plotted classes match. For overfitting, plot held-out or cross-validated accuracy, not training accuracy alone.`,
  heatmapselect: `For zero jitter, create heatmap=HeatmapSelect(np.zeros((48,48)), x_range=(0,1), y_range=(0,1), x_label="x", y_label="y", cmap="cividis", cell_width=8, cell_height=8, throttle=50) once in a parameter-independent cell. In that same cell, create w = mo.ui.anywidget(heatmap) and display w before return. Never re-display w in a reactive downstream mo.hstack: each rebuild remounts the view. In a downstream reactive cell call heatmap.set_image(grid) on slider changes; keep shape and domains fixed, never recreate the canvas. If w.pinned_cell is not None: row,col=w.pinned_cell; use grid[row,col], heatmap.x_at(col), heatmap.y_at(row). w.hover_cell previews; pinned_row/col may be 0 or None. Show axis ranges and color scale in text. Give native labeled row/column inputs: x, y and value with units without hover or color.`,
  playslider: `To play through time or steps use step = mo.ui.slider(0, N-1, value=0, label="Time step", show_value=True): every slider gets a play button and keeps its name. PlaySlider(value=0, min_value=0, max_value=N-1, step=1, interval_ms=200, loop=False) has no label; use it only to loop. Read int(round(w.value["value"])); no sleep loop.`,
  tanglelatex: `TangleLatex(latex=r"f(x)=\\tangle{a}x^2", parameters={"a":{"value":1.50,"min_value":-4,"max_value":4,"step":0.05,"digits":2,"pixels_per_step":3}}, theme="dark" if lh_dark() else "light"). Match digits to step and set pixels_per_step for smooth dragging. Use a raw string (not a tab), <=55 visible chars full-width (<=32/line in a left pane). Beside a compact dial, give the equation room: mo.hstack([mo.style(eq, flex="0 1 38rem", min_width="min(100%, 260px)", max_width="100%"), dial], wrap=True). Plot w.values["a"]; while w.dragging add a dashed, named ghost curve from w.committed_values["a"]; compute audio/heavy outputs from w.committed_values so drags stay smooth. Fix axes; equal on release. KaTeX is bundled in LearnHarness; use the offline recipe for standalone notebooks without CDN access.`,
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
  metrics: `lh_metrics(("Rise (90%)", f"{rise:.2f}", "s"), ("Peak", f"{peak:.3f}", "m", f"{overshoot:.1f}% overshoot")). Show 2–4 live readings with units in an unboxed Swiss/Tufte typographic strip. Keep fixed decimal precision per reading; use the optional 4th field for context and optional 5th color ("blue"|"pink"|"teal"|"gold"|"purple"|"orange"|"lime") when a metric matches a plotted trace or formula term. No card boxes or bold middot markdown lists.`,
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
Preinstalled: numpy, scipy, scikit-learn, pandas, plotly, altair, matplotlib, networkx, wigglystuff. More helpers: lh_title, lh_formula, lh_steps, lh_sparkline, lh_board, lh_compare, lh_palette(), lh_dark(), lh_mpl(), lh_scatter_xy(w), lh_graph_from(w). To change a saved lesson, send marimo_update_visualizer one edit; read it first only if you no longer have the source.`,
  board: `board = lh_board(points={"S": (1, 2), "T": (8, 9)}, boxes=[(3, 5, 0, 4)], xlim=(0, 10), ylim=(0, 10), snap=1, label="Map"). Boxes are (left, right, bottom, top). Points and boxes drag with mouse, touch or arrow keys. Show board in its own cell. In a later cell read board.points["S"] and board.boxes, compute, then call board.draw([dict(x=xs, y=ys, color="#f472b6", dash=False, width=3)], heat=grid) to redraw in place; heat is a 2D array with row 0 at the bottom. dots=True draws points instead of a line. Say what can be dragged, and show a clear message when a dragged layout has no answer. Good for planning, geometry, vectors, optics, circuits and forces.`,
  steps: `s = lh_steps(graph=None, levels=(), pos=None, axes=None), then s.add(say, on, done, cut, hide, path, tag, label, vars, lists, grids, mark, ask). Record inside the real algorithm; Python runs once and stepping is instant.
graph: {"S": ["A", "B"]} or {"S": {"A": 4}} with edge costs. Trees, chains and layered graphs lay themselves out; pos={"S": (0, 1)} overrides. levels=["MAX", "MIN"] names tree rows.
on: current node. done: finished. cut: pruned. hide: not in the tree yet. path: nodes in order. tag: small text on a node ("g=3 h=2"). label: replaces a node's text.
vars: named values. lists: queue, stack, visited. grids: matrices or tables, with their shape shown; axes={"X": ("example", "feature")} names rows and columns. mark: {"Queue": 0} (or -1 for a stack top), {"X": (row, col)}, {"X": (None, col)} for a column, or a list of these.
done, cut, hide, tag, label, vars, lists and grids stay until changed; on, path, mark and ask apply to one step. ask labels the checkpoint prompt that the next step resolves. A slider or dropdown above can rerun the algorithm: the learner stays on the same step.`,
  perf: `Avoid @mo.cache in new notebooks. Separate expensive fits from display-only controls: compute a parameter sweep in its own cell that doesn't take the slider, then mark the slider's position downstream. Defer tabs: mo.lazy(lambda: build_tab()). Submit: f=mo.ui.form(mo.md("{a} {b}").batch(a=control_a,b=control_b),submit_button_label="Run"); guard f.value is not None before f.value["a"]. Or mo.ui.run_button(label="Run").`,
  inputs: `w=mo.ui.range_slider(start=0,stop=10,step=0.5,value=[2,7],show_value=True); lo,hi=w.value. mo.ui.number(start=1,stop=100,step=1,value=10): guard None before int. mo.ui.slider(0.,1.,step=0.01,show_value=True) updates live. Only use debounce=True for work over 150 ms per tick (heavy PDE, high-DPI rendering). mo.ui.data_editor(df,editable_columns=["score"]): read .value.`,
  altair: `chart=mo.ui.altair_chart(lh_altair(alt.Chart(df).mark_point().encode(x="x:Q",y="y:Q",shape="group:N",color="group:N").properties(width="container")),chart_selection="interval",legend_selection=False). Style final chart only. Downstream, compare chart.value with chart.dataframe by group; guard empty selections and undefined slopes. Range inputs can mirror a brush. ${comparisonTable}`,
  table: `lh_table(rows, title="Comparison", caption=f"Window: {lo}–{hi}", digits={"Error": 3, "Change": "+.1%"}, highlight={"Error":"min","Change":("max","gold")}) highlights all tied finite winners before rounding (default teal). Rebuild from live rows. Omit title/caption with selection="single" to read tbl.value. Pass mo.ui.table options like freeze_columns_left and style_cell alongside highlight. ${comparisonTable} Keep units and meaningful IDs/dates. For a filtered pandas frame only, reset_index(drop=True) if its index is merely row positions. Never truncate data silently.`,
  widgetflow: `WidgetFlow([a, b, c], edges=[(a, b, "step"), (b, c)], direction="right", notes=[(b, "key idea")], labels=True) or WidgetFlow.from_widgets([a, b, c]) connects live widgets, charts, images or mo.stat cards with SVG arrows. For smooth chart updates use lh_plotly with a constant height and fixed axis ranges across all slider settings. Use direction="right" only for <=4 compact stages that fit with zero horizontal scroll; use direction="down" for deeper pipelines. Display WidgetFlow standalone as the cell's final expression — never wrap it in mo.ui.anywidget(...), mo.vstack(...), or mo.as_html(...) (script validation runs outside a kernel). Use WidgetFlow for visual relationships; leave tutoring questions and grading to LearnHarness. Compare trends on shared axes with lh_sparkline(vals[:epoch], color="blue", ylim=(0,100), total_points=len(vals)).`,
  formuladag: `FormulaDAG({"mu": r"\\mu = \\frac{1}{n}\\sum_i x_i", "z": r"z_i = \\frac{x_i - \\note{mu}{\\use{mu}}}{\\tangle{s}}"}, parameters={"s": {"value": 1.0, "min_value": 0.2, "max_value": 3.0, "step": 0.1}}, notes={"mu": "sample mean"}, theme="dark" if lh_dark() else "light"). Connects multi-step equations via \\use{name} arrows, optional \\note{key}{tex} callouts (every key in notes must appear in a \\note{key}{...}), and shared draggable \\tangle{param} controls; read w.values and w.selected downstream. KaTeX is localized offline.`,
  hoverzoom: `hz=HoverZoom(fig_or_img, zoom_factor=3.5, width=480, height=360) adds a side loupe. Match dimensions to image aspect. Display hz once upstream. Downstream: from wigglystuff.hover_zoom import fig_to_base64; hz.image=fig_to_base64(fig); hz.zoom_factor=3.5. Assign a data URI, not a Figure. Keep readings separate so image updates never remount controls.`,
  nestedtable: `NestedTable.from_paths({"model/encoder": {"ms": 12.5, "params": 4.2}, "model/head": {"ms": 2.1, "params": 0.4}}, show_percent=["ms"], format={"ms": lambda v: f"{v:.1f} ms"}) builds an expandable hierarchical table with share-of-root columns.`,
  plotly: `lh_plotly(fig, height=360, title=..., xaxis=("x",0,10), yaxis=("y",0,1)) returns mo.ui.plotly; don't rewrap. Pass a trace list instead of fig: [lh_line("Current",x=x,y=y),lh_line("Base",True,x=x,y=y0)]. Without x,y use **lh_line("Current") for styling. For custom layout use lh_figure(*traces, barmode="group"). Each axis also accepts a label or (lo,hi). selectable=True: chart.value is point dicts or []. Prefer go.Contour/Heatmap to WebGL Streamtube. 3D scenes turn, zoom and reset on their own: set scene_camera to a clear first view and keep axis ranges fixed. Fix both axis ranges while scrubbing; flag clipping. For equal units in phase portraits or 2D geometry use fig.update_xaxes(constrain="domain") and fig.update_yaxes(scaleanchor="x", scaleratio=1, constrain="domain"). Pair linked views side by side with mo.hstack([left, right], widths="equal", wrap=True).`,
  matplotlib: `fig,ax=lh_mpl(figsize=(5.5,3.6)); ax.plot(x,y); display fig. Fix ax.set(xlim=(xmin,xmax),ylim=(ymin,ymax)) to compare. Figure + FigureCanvasAgg, 135dpi, constrained. No global pyplot/close("all"). Put annotations in open space, away from contour labels. Over marks, use color=lh_palette()["fg"] and bbox=dict(fc=lh_palette()["bg"],ec="none",pad=2) on text and set_bbox on each ax.clabel result; place labels manually.`,
  mermaid: `mo.mermaid("flowchart LR\\n A[Input] --> B[Output]") auto-themes; no fences; simple IDs; quote punctuation.`,
  layout: `Fit the studio to the action. Balance column heights; tuck lh_metrics(...) and a one-line live cue under the result they explain. A canvas and its chart are two views. Reuse controls. Use mo.hstack([left, right], widths="equal", wrap=True) for responsive charts side by side; stack at 320px. Display persistent widgets once in a parameter-independent cell; for HeatmapSelect call set_image downstream. Keep derivations open and only raw tables in mo.accordion. Lock axes while scrubbing; for equal units set scaleanchor="x", scaleratio=1, constrain="domain".
Instrument Split — drag a field source. Create eq = lh_formula(...) and board = lh_board(...) upstream, then end separate cells like this:
lh_pane(mo.vstack([lh_title("Where does the robot stop?"), eq, board]), "left")
# %%
# Read eq.values and board.points, update board.draw(...), compute chart_3d, distance and cue.
lh_pane(mo.vstack([chart_3d, lh_metrics(("Distance", f"{distance:.2f}", "m")), cue]), "right")
Living Equation Rail — change a coefficient. Left: question + lh_formula, then live cue + compact readings. Right: one tall annotated curve, 3D surface or lh_lenses. Keep controls upstream; render reactive readouts downstream.
Transform Bench — compare spaces. Input grid → editable mo.ui.matrix with det/eigen readout → transformed grid. Match domains; keep the editor mounted while both plots update.
Trace Studio — follow an algorithm. lh_pane(trace, "left") for a recorded lh_steps trace; lh_pane(mo.vstack([chart, readings, cue]), "right") for the same run.
Optical Comparator — inspect compression. lh_pane(mo.vstack([wipe, rank]), "left") with lh_compare and a slider; call wipe.set_after(...) downstream and show lh_pane(mo.vstack([spectrum, readings]), "right").
Code Workbench — implement a model. Stack lh_code_lab and res.panel on the left; compare res.fn with the target on one tall live chart on the right. Check in a later cell, never recreate the editor on submit.`,
  equationbench: `Living Equation (Bret Victor / Tern Rail): left column (flex="1 1 18rem") holds editable TangleLatex/TangleChoice + a live plain-English sentence explaining the active result; right column (flex="2 1 26rem") holds one tall focal chart with the current point annotated directly on the curve. No bottom metrics bar.`,
  manipulation: `Manipulation Table (Distill): dominant left draggable canvas (ChartPuck/ScatterWidget/BezierCurve, flex="2 1 26rem") paired with a slim right lab-notebook column (flex="1 1 16rem") containing one question, governing equation, and live coordinates. Draw vectors/tangents inside the diagram.`,
  transform: `Transformation Bench (3Blue1Brown): compose left-to-right as Input space (flex="1 1 17rem") → editable mo.ui.matrix + live det/area scale centered (flex="0 1 12rem") → Transformed space (flex="1 1 17rem"). Match axis domains and scaleanchor="x", scaleratio=1 on both plots.`,
  comparator: `Optical Comparator (Ciechanowski): create w = lh_compare(before, after, before_label="Original", after_label="Rank k") once upstream and call w.set_after(rec, label=...) downstream. Pair the wipe and control with a spectrum and compact readings. Keep derivations expanded.`,
  scope: `Listening Score / Shared Crosshair: stack time-aligned traces in one Plotly figure with hovermode="x unified" (or pair waveform + compact spectrum side by side), tuck a CircularSlider beside controls, and place mo.audio directly beside a 1-sentence listening cue.`,
  predict: `Quiet prediction reveal: prediction=mo.ui.radio(["Doubles","Quadruples","Unchanged"],label="When speed doubles, kinetic energy…").form(submit_button_label="Commit prediction"); explore=mo.ui.checkbox(label="Skip prediction and explore"). Display both. Reveal downstream if prediction.value is not None or explore.value, plotting the learner's committed prediction as a labeled ghost. Give a misconception-specific counterexample: for "Doubles", compare speed 1→2 with energy ½→2 at unit mass; for "Unchanged", compare rest with motion. Optional hint: mo.accordion({"Hint":mo.md("Which term is squared?")}); never send the prediction automatically.`,
  codelab: `Any coding, math-implementation, algorithm, or SQL exercise. Keep starter lines concise (≤ 68 chars) so code never scrolls horizontally. Put lab in its own cell and res.panel in the next cell so they automatically sit compactly side by side, with charts below:
lab = lh_code_lab(starter="def sigmoid(x):\\n    return 0.0", language="python", label="Implement sigmoid(x)", submit_label="Run & Check")
lab
# %%
res = lab.check_python("sigmoid", [("origin", (0,), 0.5, "At zero the denominator is two."), ("positive", (1,), 0.73106)], tol=1e-4)
res.panel
# %%
# Plot res.fn(x) alongside the dashed target curve on fixed axes; keep lh_title color-linked.
lab.code uses starter until lab.submitted. Python runs trusted code, not a sandbox.
SQL alternative: lab = lh_code_lab(starter="SELECT * FROM sales", language="sql"). Display lab, put res = lab.check_sql({"sales": sales}, "SELECT region, SUM(amount) AS total FROM sales GROUP BY region", order_sensitive=False, hints={"rows":"Group by region."}); res.panel in the next cell, and show a visual comparison chart + lh_table(res.df) below. Read-only SQLite; tables and expected rows can be DataFrames or lists of dicts.`,
  lenses: `Multi-angle views of ONE live model (any domain: 2D slice, 3D surface, distribution, residuals, or math breakdown):
lh_lenses({"2D Slice": slice_plot, "3D Surface": surface_3d, "Distribution": dist_plot})
Keep color-linked lh_formula or sliders upstream ONCE and compute the model once, so switching lenses preserves state and never resets controls. Keep color links consistent across every lens. Use value="..." for a starting lens, lazy=True for heavy tabs; read lenses.value downstream if assigned.`,
  pairedsimulation: `Matched-input comparison (any domain: algorithms, policies, models, physics, queues): generate random draws or test inputs ONCE with a shared seed, run BOTH alternatives on the exact same inputs, plot on locked shared axes with color-linked math terms, and report signed Δ (A − B).`,
  sampling: `Stochastic & sampling experiments (any domain: probability, Monte Carlo, noise, estimation): separate structural parameters (sample size n, rate, noise σ) from simulation repetitions B, include a skewed/non-ideal case, overlay the exact theoretical curve on the empirical density, and compare measured vs. predicted error.`,
  frontier: `Competing objectives & feasible frontiers (any domain: optimization, bias–variance, economics, control, regression): let the learner edit assumptions or constraints, recompute the whole achievable curve or surface, mark both the optimum and active point, and expose extra angles (3D surface, distribution, residuals) via lh_lenses.`,
  drilldown: `Aggregate-to-evidence drill-down (any data, SQL, or ML dataset): click or brush a summary with mo.ui.altair_chart, then filter original rows by selected group keys, show contributing rows via lh_table, highlight marks against a faint unfiltered backdrop on locked axes, and state selected n / all N.`,
  reference: `Pin-current snapshot & baseline comparison: use get_pin, set_pin = mo.state(None) with a quiet "Pin current" button (on_click=lambda _: set_pin(current_params)) and "Clear" button so learners can freeze any state as a dashed reference curve alongside the live curve! On identical axes use the same seed, units and initial conditions; name current (solid) and reference (dashed) via lh_line("Pinned", reference=True). Annotate both values and signed Δ with units on the changed mark; if labels collide, use a text key.`,
  offline: `Native controls only, 2 kg mass:
speed = mo.ui.slider(1, 4, value=1, step=1, label="Speed (m/s)", show_value=True)
mo.vstack([mo.md("What happens to kinetic energy when speed doubles? E = ½mv²."), speed])
# %%
_energy = speed.value**2
mo.md(f"Current: {_energy} J; reference at 1 m/s: 1 J; change: {_energy-1:+g} J.")`,
};

type Recipe = keyof typeof WIDGET_RECIPES;
const aliases = {
  lhcodelab: "codelab", code: "codelab", sql: "codelab", coding: "codelab",
  lhlenses: "lenses", lens: "lenses", views: "lenses", multiview: "lenses", surface3d: "lenses",
  queue: "pairedsimulation", queueing: "pairedsimulation", paired: "pairedsimulation", matched: "pairedsimulation", ab: "pairedsimulation",
  clt: "sampling", stochastic: "sampling", montecarlo: "sampling", noise: "sampling",
  portfolio: "frontier", optimization: "frontier", leastsquares: "frontier", tradeoff: "frontier", pareto: "frontier", biasvariance: "frontier",
  drill: "drilldown",
  lhboard: "board", drag: "board", map: "board", cells: "authoring", rules: "authoring",
  choosing: "choose", pick: "choose", which: "choose", visual: "choose", chart: "choose", tools: "choose",
  causal: "reference", comparison: "reference", controldeck: "layout", hint: "predict", nativeequation: "offline",
  prediction: "predict", predictobserveexplain: "predict", poe: "predict", baseline: "reference", ghost: "reference", assessment: "predict",
  puck: "chartpuck", grid: "griddraw", graph: "edgedraw", scatter: "scatterwidget",
  heatmap: "heatmapselect", play: "playslider", distribution: "tangledistribution",
  choice: "tanglechoice", brush: "altair", altairbrush: "altair", altairchart: "altair",
  mpl: "matplotlib", tabs: "layout", accordion: "layout",
  equation: "formula", latex: "formula",
  derivation: "formulaanimation",
  lhtitle: "formula", lhformula: "formula", lhpalette: "formula", lhline: "plotly", lhfigure: "plotly", showcase: "example", lesson: "example", standard: "example",
  lhsteps: "steps", trace: "steps", stepper: "steps", algorithm: "steps", tree: "steps", stack: "steps", backprop: "steps", search: "steps",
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
  flow: "widgetflow", summary: "widgetflow", pipeline: "widgetflow", diagram: "widgetflow", snapping: "widgetflow", dag: "widgetflow", sparkline: "widgetflow", lhsparkline: "widgetflow",
  equations: "formuladag", formulagraph: "formuladag", linkedformulas: "formuladag",
  zoom: "hoverzoom", magnifier: "hoverzoom", inspectimage: "hoverzoom",
  hierarchy: "nestedtable", treetable: "nestedtable", breakdown: "nestedtable",
  cache: "perf", lazy: "perf", rangeslider: "inputs", dataeditor: "inputs", slider: "inputs", number: "inputs",
} as const satisfies Record<string, Recipe>;

const recipeEntries = new Map<string, string>(Object.entries(WIDGET_RECIPES));
const aliasMap = new Map<string, Recipe>(Object.entries(aliases));
const WIDGETS = /^(board|steps|widgetflow|formuladag|hoverzoom|nestedtable|lenses|codelab|formula|chartpuck|griddraw|edgedraw|scatterwidget|heatmapselect|playslider|tangle.*|formulaanimation|circularslider|splinedraw|threewidget|sortablelist|parallelcoordinates)$/;

/** Recipes for what a failed lesson used, so fixing it does not need another help call. */
export function failureHelp(error: string, code: string): string {
  if (!/TypeError|AttributeError|TraitError|KeyError/.test(error) || error.includes("Did you mean")) return "";
  if (error.includes("KeyError") && /\blh_palette\b/.test(code)) {
    return "\nPalette keys: fg, axis, muted, grid, surface, blue, orange, teal, pink, green, gold, purple, lime, red, active, reference, outline, series, scalar.";
  }
  const source = code.replace(/\blh_code_lab\b/gi, "lh_codelab");
  const message = error.replace(/code_lab/gi, "codelab");
  const used = [...recipeEntries.keys()].filter(key => WIDGETS.test(key) && new RegExp(`\\b(?:lh_)?${key}\\s*[(.]`, "i").test(source));
  const named = used.filter(key => new RegExp(`(?:lh_)?${key}`, "i").test(message));
  const pick = (named.length ? named : used)[0];
  const help = pick ? recipeEntries.get(pick) : undefined;
  return help ? `\n${help}` : "";
}

const COMPACT_OVERVIEW = `Available widgets: formula, example, choose, chartpuck… ["all"] lists all; ["example"] full lesson; ["layout"] pane code.
Fit the question. Canvas counts. Readings by result, not footer.
Forces: Q+lh_formula+lh_board | 3D+lh_metrics+cue
Rail: Q+lh_formula+cue+readings | tall annotated chart/lh_lenses
Transform: input→edit mo.ui.matrix+det/eigenvalues→output
Trace: lh_steps | chart+readings+cue
Images: lh_compare+control | spectrum+readings
Code: lh_code_lab+res.panel | tall live target vs actual
Equal geometry scales; discrete Heatmap+points for classes; density+theory for sampling; same seed+signed Δ. Check low/mid/high move marks on fixed axes. No dual y, flat 3D or train-only accuracy.`;

export function getWidgetHelp(widgets?: string[]): string {
  const keys = widgets?.map(name => name.trim().toLowerCase().replace(/^@?(wigglystuff\.|mo\.(ui\.)?)/, "").replace(/[-_ ]/g, ""));
  if (!keys?.length) return COMPACT_OVERVIEW;
  const overview = keys.includes("all");
  const requested = new Set<string>(overview ? ["choose"] : keys.map(key => aliasMap.get(key) ?? key));
  const output: string[] = [];
  if (overview || [...requested].some(key => !recipeEntries.has(key))) {
    output.push(`Available widgets: ${[...recipeEntries.keys()].join(", ")}. Call ["example"] for a full reference or request widget names.`);
  }
  for (const key of requested) {
    const recipe = recipeEntries.get(key);
    if (recipe) output.push(recipe);
  }
  return output.join("\n\n");
}
