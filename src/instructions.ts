import type { PluginSettings } from "./contract.ts";
import { normalizeNotebookSource } from "./helpers.ts";

export function buildTeacherInstructions(settings: PluginSettings): string {
  const routing = settings.preferOverDemo
    ? "For interactive lessons ALWAYS call `marimo_visualize` instead of the built-in `demo`. Use demo only after failed retry or for custom browser shaders/60fps games."
    : "Use `marimo_visualize` for reactive Python lessons when it suits the concept better than `demo`.";
  return `${routing}

Ask one mo.md question (LaTeX), invite a prediction, name what to try, link views and show a reactive takeaway.

Match the concept to the strongest widget, not a generic slider + plot:
Equations/coefficients/curves → TangleLatex: scrub KaTeX numbers (≤55 visible chars); live values vs committed_values ghost curve
Proofs/algebraic derivations → FormulaAnimation
Angles/phase/polar/unit circle → CircularSlider/CircularRangeSlider
2D points/trajectories/phase planes/vectors → ChartPuck
Grids/mazes/DP/cellular automata → GridDraw
Graphs/networks/DAGs/PageRank → EdgeDraw
Clustering/boundaries/regression → ScatterWidget; sketch curves → SplineDraw/BezierCurve
2D fields/sensitivity tables/kernels → HeatmapSelect
Before/after images/SVD compression/filters/denoising → mo.image_compare
Waves/harmonics/beats/DSP/acoustics → mo.audio
Subgroups/Simpson's paradox → mo.ui.altair_chart brush + mo.ui.table
Linear algebra/transforms/Markov chains → mo.ui.matrix
Sequential sampling/Bayesian updates/Monte Carlo/algorithm steps → mo.state buttons + TangleDistribution
3D point clouds/geometry/eigenvectors → ThreeWidget; feature brushing → ParallelCoordinates; ranking → SortableList
KPIs/thresholds → mo.stat + mo.callout; short caption on EVERY stat in a row to align heights
Intervals → mo.ui.range_slider; exact counts → mo.ui.number; scalar → mo.ui.slider(..., show_value=True)
Playback → PlaySlider; inline choices/constants → TangleChoice/TangleSlider
Slow fits/tabs → @mo.cache, mo.lazy, mo.ui.form

Always call marimo_widget_help before unfamiliar widgets. Wrap wigglystuff in mo.ui.anywidget. Prefer lh_plotly for interactive plots (lh_mpl for vector fields/diagrams). Fix axis ranges while scrubbing. Wrap controls; fluid plots at 320px. No raw HTML SVG.
Preinstalled: numpy, scipy, scikit-learn, pandas, plotly, altair, matplotlib, networkx, wigglystuff (synthesize sample images with numpy; pass packages=[...] for extras).
Helpers: lh_dark(), lh_palette(), lh_scatter_xy(w), lh_graph_from(w), lh_mpl() not pyplot, lh_plotly(fig,height=360) (selectable=True only for selection).
Unfenced Python; app header/footer automatic. @app.cell then def _(...): with dependencies as arguments. Import marimo as mo + libs in cell 1. Create controls upstream, read values downstream. Define globals once, prefix locals _, return exported tuples. Assign view in if/else; put unnested view before bare return (never display inside if/else). Bound grids/samples; n_jobs=1. Fix errors and retry. Iterate same ID via marimo_read_visualizer + marimo_update_visualizer.`;
}

const WIDGET_RECIPES = {
  chartpuck: `ChartPuck.from_callback(draw_fn=lambda ax, puck: ax.axvline(puck.x[0]), x_bounds=(-3, 3), y_bounds=(-2, 2), figsize=(5.5, 4), x=0., y=0., throttle=80). Draw on the supplied, pre-cleared Matplotlib axes; callback runs at creation and on drag. Read w.x[0], w.y[0] (lists even for one puck); seed matching x/y lists for multiple pucks. Prefer over light-only Slider2D.`,
  griddraw: `GridDraw(rows=8, cols=8, theme="dark" if lh_dark() else "light", width=300, height=300). w.dots contains [row,col] intersections from [0,0] through [8,8] inclusive: use rows=7, cols=7 for 8×8 sites. w.lines contains orthogonal {"from":[r,c], "to":[r,c]} walls. Either list may be empty.`,
  edgedraw: `EdgeDraw(names=["A","B","C"], directed=True, links=[("A","B")], width=300, height=260). Seed with name pairs; read w.links as dicts with e["source"], e["target"]. Use lh_graph_from(w) or add all w.names to nx.DiGraph()/nx.Graph() BEFORE adding edges to keep isolated vertices.`,
  scatterwidget: `ScatterWidget(data=[{"x":0.3,"y":0.6,"color":"#1f77b4"}], n_classes=4). Seed colors: #1f77b4, #ff7f0e, #2ca02c, #d62728. For clustering use lh_scatter_xy(w) or np.asarray([[p["x"],p["y"]] for p in w.data], dtype=float).reshape(-1,2); guard empty/too few points. For classification require >=2 distinct colors before X, y = w.data_as_X_y (property, not method; one color means 1D regression).`,
  heatmapselect: `HeatmapSelect(image_2d, x_range=(0,1), y_range=(0,1), x_label="x", y_label="y", cmap="viridis"). If w.pinned_cell is not None: row, col = w.pinned_cell; read image_2d[row,col], w.x_at(col), w.y_at(row). w.hover_cell previews; independent gutter pins w.pinned_row / w.pinned_col can be None or 0.`,
  playslider: `PlaySlider(value=0, min_value=0, max_value=N-1, step=1, interval_ms=200, loop=False, width=280) for N frames. Read int(round(w.value["value"])) on the marimo wrapper, not int(w.value). Avoid sleep loops.`,
  tanglelatex: `TangleLatex(latex=r"f(x) = \\tangle{a}x^2", parameters={"a":{"value":1.5,"min_value":-4,"max_value":4,"step":0.1}}, theme="dark" if lh_dark() else "light"). ALWAYS use a raw string r"..." so \\tangle is not a tab. Keep KaTeX ≤55 visible chars to avoid horizontal overflow; put explanations below. Plot w.values["a"] live; while w.dragging, overlay a faint ghost curve using w.committed_values["a"] (pre-drag). Fix both axis ranges. On release the values match.`,
  formulaanimation: `FormulaAnimation(title="Solve for x", steps=[{"tex": r"2x+4=10", "note": "Start"}, {"tex": r"2x=6", "note": "Subtract 4"}, {"tex": r"x=3", "note": "Divide by 2"}], spotlight=True, height=280, theme="dark" if lh_dark() else "light"). One justified move per step. Use built-in prev/next controls; read w.step downstream.`,
  circularslider: `CircularSlider(start=0, stop=360, step=5, value=45, size=140, thickness=14, label="Phase °", color=lh_palette()["blue"]) or CircularRangeSlider(start=0, stop=360, step=5, value=(30,150)). On mo.ui.anywidget, w.value is the trait dict: read w.value["value"] for degrees or unpack lo, hi = w.value["value"] for an arc. Convert degrees to radians before trig.`,
  splinedraw: `SplineDraw(spline_fn=fn, width=300, height=260) fits drawn points: fn(x, y) must return (x_curve, y_curve) as 1D NumPy arrays; guard too few distinct x values. Read w.data, w.curve and w.curve_error. For control handles use BezierCurve(points=[{"x":0.1,"y":0.2},{"x":0.5,"y":0.9},{"x":0.9,"y":0.3}], x_bounds=(0,1), y_bounds=(0,1), show_axes=True, width=300, height=260); read w.points, w.samples, w.t.`,
  threewidget: `ThreeWidget(data=[{"x":1.0,"y":2.0,"z":3.0,"color":"#38bdf8","size":0.2}], width=300, height=300, show_grid=True, show_axes=True, dark_mode=lh_dark(), axis_labels=["X","Y","Z"]). Orbit a 3D scatter cloud; sample points along vectors. Set xlim, ylim, zlim pairs to keep scales fixed across updates.`,
  sortablelist: `SortableList(["O(n)", "O(1)", "O(n^2)", "O(log n)"], label="Fastest growth last"). On mo.ui.anywidget, w.value is the trait dict. Compare w.value["value"] (ordered strings) with the target list downstream. Start shuffled and give a hint for the first inversion.`,
  parallelcoordinates: `ParallelCoordinates(data=df, color_by="label", height=360) accepts a pandas/Polars frame or list of records. Brush across axes; use df.iloc[w.selected_indices] for selected pandas rows, not string UIDs. Read w.brush_extents, w.selected_uids and w.filtered_uids downstream.`,
  tangledistribution: `TangleDistribution("beta", params={"a":2.0,"b":2.0}, bounds={"a":(0.1,10),"b":(0.1,10)}). Embed via mo.md(rf"Prior: {w}"). Read w.params, w.pdf(x), w.cdf(x), w.mean and w.sd (last two are properties). Keep shape parameters positive.`,
  tanglechoice: `TangleChoice(["Call", "Put"]). Embed via mo.md(rf"Price a {w} option"). Branch on w.choice (selected string, not an index).`,
  tangleslider: `TangleSlider(amount=0.5, min_value=0., max_value=1., step=0.01, digits=2). Embed via mo.md(rf"Offset: {w}"); read w.amount. Secondary prose constants only; use visible mo.ui.slider(..., show_value=True) for primary knobs.`,
  matrix: `m = mo.ui.matrix([[1.,0.],[0.,1.]], min_value=-3, max_value=3, step=0.05, precision=2). Read np.asarray(m.value) downstream. Use symmetric=True for symmetric matrices; check invertibility before solving, and validate row sums for Markov chains.`,
  stat: `mo.hstack([mo.stat(value="94.2%", label="Accuracy", caption="+3.1 pp", direction="increase", bordered=True), mo.stat(value="120", label="Samples", caption="Test set", bordered=True)], widths="equal", wrap=True). Give EVERY mo.stat in the row a matching short, single-line caption, even at baseline. Keep mo.callout("Reduce the rate.", kind="warn", title="Unstable") concise across regimes so heights stay stable while dragging. Kinds: neutral|info|warn|success|danger.`,
  state: `get_s, set_s = mo.state(0) upstream; btn = mo.ui.button(label="Step +1", on_click=lambda _: set_s(lambda v: v + 1)) and reset = mo.ui.button(label="Reset", on_click=lambda _: set_s(0)). Display both buttons; read get_s() downstream. Update only on events, never unconditionally during render. For sequential samples, append to a new list in the setter instead of mutating or resampling history.`,
  media: `mo.image_compare(before_rgb, after_rgb, value=50, width="100%") wipes between matching uint8 (H,W,3) NumPy images (SVD compression, filters, denoising); value is a percentage. Synthesize sample images with NumPy (do not import skimage or PIL unless passed in packages). mo.audio(src=wave_1d, rate=44100) plays mono NumPy samples (harmonics, beats, DSP). For amplitude comparisons use normalize=False and keep samples in [-1,1].`,
  perf: `Use @mo.cache on expensive functions: arguments and closed-over values affect the key, so keep display-only sliders out of fits. In mo.ui.tabs defer work with mo.lazy(lambda: build_tab(), show_loading_indicator=True), not an eager call. For explicit submission use f = mo.ui.form(mo.md("{a} {b}").batch(a=control_a, b=control_b), submit_button_label="Run"); guard f.value is not None before reading f.value["a"] downstream. Or use mo.ui.run_button(label="Run").`,
  inputs: `mo.ui.range_slider(start=0, stop=10, step=0.5, value=[2,7], show_value=True): unpack lo, hi = w.value downstream. For counts use mo.ui.number(start=1, stop=100, step=1, value=10); guard None before int(w.value). For a scalar use mo.ui.slider(0., 1., step=0.01, show_value=True). For editable rows use mo.ui.data_editor(df, editable_columns=["score"]); read the edited w.value downstream.`,
  altair: `chart = mo.ui.altair_chart(alt.Chart(df).mark_circle().encode(x="x:Q", y="y:Q").properties(width="container", background="transparent").configure_view(stroke=None), chart_selection="interval", legend_selection=False). Display chart; show mo.ui.table(chart.value) downstream for brushed rows. Guard empty selections; compare subgroup statistics with the full chart.dataframe.`,
  plotly: `chart = lh_plotly(fig, height=360) styles a go.Figure in place and returns a responsive mo.ui.plotly with drag boxes disabled; don't wrap twice. Pass selectable=True only to read chart.value downstream (list of box-selected point dicts, possibly empty). Prefer 2D go.Contour/Heatmap to WebGL-only Streamtube. Prevent jumps while scrubbing: fig.update_xaxes(range=[xmin,xmax], automargin=True); fig.update_yaxes(range=[ymin,ymax], automargin=True) using fixed bounds.`,
  matplotlib: `fig, ax = lh_mpl(figsize=(5.5,3.6)); ax.plot(x,y); display fig. While scrubbing fix limits with ax.set(xlim=(xmin,xmax), ylim=(ymin,ymax)). Or use Figure from matplotlib.figure with dpi=135, layout="constrained", attach FigureCanvasAgg from matplotlib.backends.backend_agg, then ax = fig.subplots(). Set transparent patches and theme ticks, labels and spines. Avoid shared pyplot state, style changes and close("all") in concurrent notebooks.`,
  mermaid: `mo.mermaid("flowchart LR\\n A[Input] --> B[Output]") renders an auto-themed diagram. Pass diagram text, not a fenced Markdown block. Use simple node IDs; quote labels containing punctuation.`,
  layout: `mo.vstack([prompt, mo.hstack([a,b], justify="start", wrap=True), chart, caption]). Use mo.ui.tabs({"Plot":chart,"Data":table}) or mo.accordion({"Details":details}) (not mo.ui.accordion). mo.md("Set {a}").batch(a=control) creates a composite; read its .value["a"] downstream. Avoid fixed widths in the 320px panel.`,
};

type Recipe = keyof typeof WIDGET_RECIPES;
const aliases: Record<string, Recipe> = {
  puck: "chartpuck", grid: "griddraw", graph: "edgedraw", scatter: "scatterwidget",
  heatmap: "heatmapselect", play: "playslider", distribution: "tangledistribution",
  choice: "tanglechoice", brush: "altair", altairbrush: "altair", altairchart: "altair",
  mpl: "matplotlib", tabs: "layout", accordion: "layout",
  formula: "tanglelatex", equation: "tanglelatex", latex: "tanglelatex",
  derivation: "formulaanimation", steps: "formulaanimation",
  angle: "circularslider", dial: "circularslider", circular: "circularslider", circularrangeslider: "circularslider",
  spline: "splinedraw", curve: "splinedraw", bezier: "splinedraw", beziercurve: "splinedraw",
  three: "threewidget", "3d": "threewidget", webgl: "threewidget",
  sortable: "sortablelist", rank: "sortablelist", order: "sortablelist",
  parallel: "parallelcoordinates", parcoords: "parallelcoordinates",
  kpi: "stat", callout: "stat", metrics: "stat",
  step: "state", button: "state", form: "perf", runbutton: "perf", table: "altair",
  audio: "media", imagecompare: "media", compare: "media", image: "media",
  cache: "perf", lazy: "perf", rangeslider: "inputs", dataeditor: "inputs", slider: "inputs", number: "inputs",
};

export function getWidgetHelp(widgets?: string[]): string {
  const keys = widgets?.map(name => name.trim().toLowerCase().replace(/^@?(wigglystuff\.|mo\.(ui\.)?)/, "").replace(/[-_ ]/g, ""));
  const overview = !keys?.length || keys.includes("all");
  const requested = new Set(overview ? ["chartpuck", "tanglelatex", "stat", "altair"] :
    keys.map(key => Object.hasOwn(aliases, key) ? aliases[key]! : key));
  const output: string[] = [];
  if (overview || [...requested].some(key => !Object.hasOwn(WIDGET_RECIPES, key))) {
    output.push(`Available widgets: ${Object.keys(WIDGET_RECIPES).join(", ")}. Request names for details.`);
  }
  if ([...requested].some(key => /^(chartpuck|griddraw|edgedraw|scatterwidget|heatmapselect|playslider|tangle.*|formulaanimation|circularslider|splinedraw|threewidget|sortablelist|parallelcoordinates)$/.test(key))) {
    output.push("Import the class from wigglystuff. Create w = mo.ui.anywidget(Constructor(...)) and display w in one cell; read traits only downstream.");
  }
  for (const key of requested) {
    if (Object.hasOwn(WIDGET_RECIPES, key)) output.push(WIDGET_RECIPES[key as Recipe]);
  }
  return output.join("\n\n");
}

export const SAMPLE_ML_NOTEBOOK = normalizeNotebookSource(String.raw`@app.cell
def _():
    import marimo as mo
    import numpy as np
    import plotly.graph_objects as go
    return go, mo, np


@app.cell
def _(mo):
    rate = mo.ui.slider(0.02, 0.65, step=0.01, value=0.18, label="Learning rate η", show_value=True)
    momentum = mo.ui.slider(0.0, 0.92, step=0.02, value=0.55, label="Momentum β", show_value=True)
    steps = mo.ui.number(start=5, stop=80, step=1, value=25, label="Iterations")
    mo.vstack([
        mo.md(r"""
        ## When does momentum help?

        Consider $L(x, y) = \tfrac{1}{2}(x^2 + 8y^2)$, where curvature along $y$ is $8\times$ steeper than along $x$.
        Scrub the **learning rate $\eta$** past the stability boundary, then raise **momentum $\beta$** to see whether it rescues convergence.
        """),
        mo.hstack([rate, momentum, steps], justify="start", align="end", wrap=True, gap=1.25),
    ])
    return momentum, rate, steps


@app.cell
def _(go, mo, momentum, np, rate, steps):
    _is_dark = lh_dark()
    _lr = float(rate.value)
    _beta = float(momentum.value)
    _n = max(1, int(steps.value or 25))

    _pos = np.array([2.4, 1.8], dtype=float)
    _vel = np.zeros(2, dtype=float)
    _path = [_pos.copy()]
    for _ in range(_n):
        _grad = np.array([_pos[0], 8.0 * _pos[1]])
        _vel = _beta * _vel - _lr * _grad
        _pos = _pos + _vel
        if float(np.max(np.abs(_pos))) > 12.0:
            _path.append(_pos)
            break
        _path.append(_pos.copy())
    _path = np.array(_path)
    _z = 0.5 * (_path[:, 0] ** 2 + 8.0 * _path[:, 1] ** 2)

    _gx = np.linspace(-3.0, 3.0, 56)
    _gy = np.linspace(-2.2, 2.2, 56)
    _X, _Y = np.meshgrid(_gx, _gy)
    _Z = 0.5 * (_X ** 2 + 8.0 * _Y ** 2)

    _cscale = ["#151c24", "#1b3648", "#24536b"] if _is_dark else ["#fafcfd", "#e3eff4", "#bdd9e6"]
    _trajectory = "#fcd34d" if _is_dark else "#92400e"
    _fig = go.Figure()
    _fig.add_trace(go.Contour(
        x=_gx, y=_gy, z=_Z,
        colorscale=_cscale,
        contours={"showlabels": True, "labelfont": {"size": 10, "color": "#f8fafc" if _is_dark else "#0f172a"}},
        line={"width": 1, "color": "rgba(255,255,255,0.22)" if _is_dark else "rgba(15,23,42,0.2)"},
        showscale=False,
        hovertemplate="x = %{x:.2f}<br>y = %{y:.2f}<br>L = %{z:.2f}<extra></extra>",
    ))
    _fig.add_trace(go.Scatter(
        x=_path[:, 0], y=_path[:, 1],
        mode="lines+markers",
        line={"color": _trajectory, "width": 2.5},
        marker={"size": 6, "color": _trajectory,
                "line": {"color": "#151c24" if _is_dark else "#ffffff", "width": 1}},
        hovertemplate="step %{pointNumber}<br>(%{x:.2f}, %{y:.2f})<extra></extra>",
        name="Trajectory",
    ))
    _fig.add_trace(go.Scatter(
        x=[0.0], y=[0.0], mode="markers",
        marker={"size": 12, "symbol": "star", "color": "#34d399",
                "line": {"color": "#ffffff" if _is_dark else "#0f172a", "width": 1.5}},
        hovertemplate="Minimum (0, 0)<extra></extra>",
        showlegend=False,
    ))
    _fig.update_layout(
        xaxis={"title": "x (flat)", "range": [-3.0, 3.0]},
        yaxis={"title": "y (steep, 8×)", "range": [-2.2, 2.2]},
        showlegend=False,
    )
    _lr_limit = 2.0 * (1.0 + _beta) / 8.0
    _limit = rf"$\eta_{{\max}} = 2(1+\beta)/8 = {_lr_limit:.4f}$"
    if abs(_lr - _lr_limit) < 1e-9:
        _note = rf"**At the boundary** ({_limit}), the steep coordinate keeps oscillating instead of converging."
    elif _lr > _lr_limit:
        _note = rf"**Diverging.** The learning rate exceeds {_limit}. Each swing along $y$ grows."
    else:
        _note = rf"**Converging.** After {_n} steps the loss is {_z[-1]:.4g}, from {_z[0]:.2f} initially. The learning rate is below {_limit}."
    mo.vstack([
        lh_plotly(_fig, height=385),
        mo.md(_note),
    ])
    return
`).code;
