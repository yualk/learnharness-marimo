// Embedded Python ASGI notebook host, security policy, offline math patcher, validator, layout audit, and bridge wrapper.

import { MAX_CODE_BYTES } from "./contract.ts";

import { NORMALIZER_PY } from "./py-helpers.ts";

/* __LH_DEV_BRIDGE_START__ */
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const compileBridgeHalf = (entryExport: "bootCore" | "bootExt"): string => {
  const resolveDir = dirname(fileURLToPath(import.meta.url));
  const result = buildSync({
    stdin: { contents: `import { ${entryExport} } from "./bridge.ts"; ${entryExport}();`, resolveDir, loader: "ts" },
    bundle: true,
    treeShaking: true,
    format: "iife",
    target: "es2022",
    supported: { "template-literal": false },
    write: false,
  });
  const code = result.outputFiles[0]?.text ?? "";
  if (/'''|<\/(?:style|script)>/i.test(code)) throw new Error(`Unsafe bridge delimiter in ${entryExport}`);
  return code;
};

export const BRIDGE_HTML_PY =
  `BRIDGE_HTML = r'''<style>\n${readFileSync(new URL("./bridge-base.css", import.meta.url), "utf8")}</style><style id="lh-widget-styles">\n${readFileSync(new URL("./bridge-widgets.css", import.meta.url), "utf8")}</style><script>${compileBridgeHalf("bootCore")}window.__lhExtStart=1;${compileBridgeHalf("bootExt")}window.__lhExtEnd=1;</script>'''`;
/* __LH_DEV_BRIDGE_END__ */

// Fast static AST layout quality checks and notebook validation endpoint.
export const HOST_AUDIT_PY = String.raw`def brief_failure(text, code):
    """The error and the lesson line that caused it. The full traceback costs tokens and says no more."""
    found = list(re.finditer(r'(?m)^\s*((?:\w+\.)*\w*(?:Error|Exception|Interrupt|Iteration|Exit|Warning)\b(?::.*)?)$', text))
    if not found:
        return text[-1500:]
    message = re.sub(r'\s*\n\s*', '\n', text[found[-1].start():].strip())[:600]
    helpers = [(n.lineno, n.end_lineno) for n in ast.walk(ast.parse(code)) if isinstance(n, ast.FunctionDef) and n.name.startswith('lh_')]
    lines = [int(n) for n in re.findall(r'visualizer\.py", line (\d+)', text)]
    lines = [n for n in lines if n <= len(code.splitlines()) and not any(a <= n <= b for a, b in helpers)]
    at = code.splitlines()[lines[-1] - 1].strip() if lines else ''
    return message + (f'\nAt: {at[:240]}' if at and at != 'app.run()' else '')

NOTHING_SHOWN = 'Authoring rule [nothing-shown]: No cell ends with something to show. Put the chart or text on the last line of its cell.'

def audit_layout_quality(tree):
    errors = []
    warnings = []
    canvas_ctors = {'GridDraw', 'EdgeDraw', 'ScatterWidget', 'HeatmapSelect', 'ChartPuck', 'BezierCurve', 'SplineDraw'}
    widget_ctors = canvas_ctors | {'TangleLatex', 'TangleDistribution'}
    widget_reads = {'value', 'values', 'dots', 'lines', 'links', 'data_as_X_y', 'points', 'pinned_cell', 'params', 'x', 'y'}
    lesson_layouts = {'lh_lenses', 'lh_code_lab'}
    control_ctors = widget_ctors | lesson_layouts | {'code_editor', 'slider', 'range_slider', 'number', 'matrix', 'anywidget', 'dropdown', 'radio', 'checkbox'}
    walkthroughs = {'FormulaAnimation', 'lh_steps'}
    walkthrough_vars = set()
    widget_vars = set()
    canvas_vars = set()
    matrix_vars = set()
    plotly_vars = set()
    has_left_pane = False
    has_right_pane = False
    has_tabs = False
    has_controls = False
    has_contour = False
    has_heatmap = False
    has_sklearn_predict = False
    plotly_calls = 0
    var_heights = {}
    cells = [n for n in tree.body if isinstance(n, ast.FunctionDef) and any(
        isinstance(d, ast.Attribute) and d.attr == 'cell' or (isinstance(d, ast.Call) and isinstance(d.func, ast.Attribute) and d.func.attr == 'cell')
        for d in n.decorator_list
    )]

    def _cname(call):
        return call.func.id if isinstance(call.func, ast.Name) else (call.func.attr if isinstance(call.func, ast.Attribute) else '')

    def _plotly_heights(expr):
        found = []
        for sub in ast.walk(expr):
            if isinstance(sub, ast.Call) and _cname(sub) == 'lh_plotly':
                h_val = next((k.value.value for k in sub.keywords if k.arg == 'height' and isinstance(k.value, ast.Constant) and isinstance(k.value.value, (int, float))), None)
                if h_val is None and len(sub.args) >= 2 and isinstance(sub.args[1], ast.Constant) and isinstance(sub.args[1].value, (int, float)):
                    h_val = sub.args[1].value
                found.append(float(h_val if h_val is not None else 360))
        return found

    def _is_dynamic_bound(expr):
        for sub in ast.walk(expr):
            if isinstance(sub, ast.Call) and _cname(sub) in ('min', 'max'):
                if any(isinstance(a, ast.Call) and _cname(a) == 'len' for a in ast.walk(sub)):
                    continue
                return True
        return False

    def _displays_bare_var(node, wname):
        if isinstance(node, ast.Name):
            return node.id == wname
        if isinstance(node, (ast.List, ast.Tuple)):
            return any(_displays_bare_var(e, wname) for e in node.elts)
        if isinstance(node, ast.Dict):
            return any(_displays_bare_var(v, wname) for v in node.values if v is not None)
        if isinstance(node, ast.IfExp):
            return _displays_bare_var(node.body, wname) or _displays_bare_var(node.orelse, wname)
        if isinstance(node, ast.Call) and _cname(node) in ('hstack', 'vstack', 'style', 'tabs', 'lh_pane', 'lh_lenses', 'anywidget', 'accordion'):
            return any(_displays_bare_var(a, wname) for a in node.args)
        return False

    # The walkthrough can be made in an earlier cell than the accordion.
    for fn in cells:
        for stmt in fn.body:
            if isinstance(stmt, ast.Assign) and any(isinstance(c, ast.Call) and _cname(c) in walkthroughs for c in ast.walk(stmt.value)):
                walkthrough_vars.update(t.id for t in stmt.targets if isinstance(t, ast.Name))

    for fn in cells:
        for node in ast.walk(fn):
            if isinstance(node, ast.Assign):
                is_widget = is_canvas = is_matrix = is_plotly = False
                for sub in ast.walk(node.value):
                    if isinstance(sub, ast.Call):
                        name = _cname(sub)
                        if name in widget_ctors: is_widget = True
                        if name in canvas_ctors: is_canvas = True
                        row = sub.args[0].elts[0] if sub.args and isinstance(sub.args[0], ast.List) and sub.args[0].elts else None
                        if isinstance(sub.func, ast.Attribute) and sub.func.attr == 'matrix' and not (isinstance(row, ast.List) and len(row.elts) > 4):
                            is_widget = is_canvas = is_matrix = True
                        if name == 'lh_plotly': is_plotly = True
                hs = _plotly_heights(node.value)
                for tgt in node.targets:
                    if isinstance(tgt, ast.Name):
                        if is_widget: widget_vars.add(tgt.id)
                        if is_canvas: canvas_vars.add(tgt.id)
                        if is_matrix: matrix_vars.add(tgt.id)
                        if is_plotly: plotly_vars.add(tgt.id)
                        if hs: var_heights[tgt.id] = hs
            if isinstance(node, ast.Call):
                cname = _cname(node)
                if cname in control_ctors: has_controls = True
                if cname == 'tabs' or cname in lesson_layouts: has_tabs = True
                if cname == 'Contour': has_contour = True
                elif cname == 'Heatmap': has_heatmap = True
                elif cname == 'predict': has_sklearn_predict = True
                elif cname == 'lh_pane':
                    side = next((a.value for a in node.args[1:2] if isinstance(a, ast.Constant)), None) or next((k.value.value for k in node.keywords if k.arg == 'side' and isinstance(k.value, ast.Constant)), 'left')
                    if side == 'left':
                        has_left_pane = True
                        w_kw = next((k.value.value for k in node.keywords if k.arg == 'width' and isinstance(k.value, ast.Constant) and isinstance(k.value.value, str)), '')
                        m_px = re.fullmatch(r'(\d+(?:\.\d+)?)px', w_kw.strip())
                        if m_px and float(m_px.group(1)) < 240 and any(isinstance(sub, ast.Name) and sub.id in matrix_vars for sub in ast.walk(node)):
                            warnings.append(f"Layout note [matrix-rail-width]: Matrix rail width='{w_kw}' is narrow; use >= 260px so matrix entries feel proportional beside paired charts.")
                    elif side == 'right':
                        has_right_pane = True
                elif cname == 'lh_plotly':
                    plotly_calls += 1
                    for kw in node.keywords:
                        if kw.arg in ('xaxis', 'yaxis') and isinstance(kw.value, (ast.Tuple, ast.List)) and len(kw.value.elts) in (2, 3):
                            if any(_is_dynamic_bound(bound) for bound in kw.value.elts[-2:]):
                                errors.append(f"Layout rule [locked-axes]: Dynamic min/max in lh_plotly({kw.arg}=...) causes scrubbing jitter. Lock constant numeric bounds (e.g. {kw.arg}=(0, 10)).")
                elif cname in ('update_xaxes', 'update_yaxes'):
                    for kw in node.keywords:
                        if kw.arg == 'range' and _is_dynamic_bound(kw.value):
                            errors.append(f"Layout rule [locked-axes]: Dynamic min/max axis range in {cname}(range=...) causes scrubbing jitter. Lock constant numeric bounds (e.g. range=[0, 10]).")
                elif cname == 'accordion':
                    if (any(isinstance(sub, ast.Call) and _cname(sub) in walkthroughs for sub in ast.walk(node))
                            or any(_displays_bare_var(node, name) for name in walkthrough_vars)):
                        warnings.append("Layout note [expanded-derivations]: Show FormulaAnimation and lh_steps expanded by default so the next step is visible. Reserve mo.accordion for raw data tables.")
                elif cname == 'lh_code_lab':
                    starter_node = node.args[0] if node.args else next((k.value for k in node.keywords if k.arg == 'starter'), None)
                    if isinstance(starter_node, ast.Constant) and isinstance(starter_node.value, str):
                        longest = max((len(line) for line in starter_node.value.splitlines()), default=0)
                        if longest > 84:
                            warnings.append(f"Layout note [codelab-line-width]: lh_code_lab starter has a {longest}-char line; wrap lines <= 72 chars so the side-by-side editor never needs horizontal scrolling.")
                elif cname == 'hstack' and node.args and isinstance(node.args[0], (ast.List, ast.Tuple)):
                    p_heights = []
                    for elt in node.args[0].elts:
                        hs = _plotly_heights(elt)
                        if not hs and isinstance(elt, ast.Name) and elt.id in var_heights:
                            hs = var_heights[elt.id]
                        if hs:
                            p_heights.extend(hs)
                    if len(p_heights) >= 2 and (max(p_heights) - min(p_heights)) > 10:
                        errors.append(f"Layout rule [paired-chart-heights]: Side-by-side lh_plotly charts in mo.hstack have mismatched heights ({int(min(p_heights))} vs {int(max(p_heights))}); pass the same height=... to both so baselines align cleanly.")
                elif cname == 'lh_lenses':
                    lens_hs = _plotly_heights(node)
                    if len(lens_hs) >= 2 and (max(lens_hs) - min(lens_hs)) > 10:
                        errors.append(f"Layout rule [paired-chart-heights]: Charts across lh_lenses tabs have mismatched heights ({int(min(lens_hs))} vs {int(max(lens_hs))}); pass the same height=... to every tab so switching lenses never shifts the layout.")
                elif cname == 'style' and node.args:
                    first_arg = node.args[0]
                    wraps_plotly = (
                        (isinstance(first_arg, ast.Call) and _cname(first_arg) == 'lh_plotly')
                        or (isinstance(first_arg, ast.Name) and first_arg.id in plotly_vars)
                    )
                    if wraps_plotly:
                        for kw in node.keywords:
                            val = kw.value.value if isinstance(kw.value, ast.Constant) and isinstance(kw.value.value, str) else ''
                            if kw.arg in ('width', 'max_width') and re.search(r'\d+px\b', val):
                                errors.append(f"Layout rule [fluid-charts]: Do not cap lh_plotly(...) with fixed pixel {kw.arg}='{val}'; let charts expand fluidly (widths='equal' or flex='1 1 0') to fill available horizontal space.")
                            elif kw.arg == 'flex' and re.match(r'\s*0\b', val):
                                errors.append(f"Layout rule [fluid-charts]: Do not cap lh_plotly(...) with flex='{val}'; use flex='1 1 0' or mo.hstack(..., widths='equal') so charts fill wide screens without right-side dead space.")

    any_paired_row = False
    for fn in cells:
        has_paired_row = any(
            isinstance(c, ast.Call) and (
                (_cname(c) == 'hstack' and c.args and isinstance(c.args[0], (ast.List, ast.Tuple))
                 and sum(1 for elt in c.args[0].elts if _plotly_heights(elt) or (isinstance(elt, ast.Name) and elt.id in var_heights)) >= 2)
                or (_cname(c) == 'lh_lenses' and len(_plotly_heights(c)) >= 2)
            )
            for c in ast.walk(fn)
        )
        any_paired_row = any_paired_row or has_paired_row
        if has_paired_row:
            top_margins = []
            for c in ast.walk(fn):
                if isinstance(c, ast.Call) and _cname(c) == 'update_layout':
                    m_kw = next((k.value for k in c.keywords if k.arg == 'margin'), None)
                    if isinstance(m_kw, ast.Call) and _cname(m_kw) == 'dict':
                        t_val = next((mk.value.value for mk in m_kw.keywords if mk.arg == 't' and isinstance(mk.value, ast.Constant) and isinstance(mk.value.value, (int, float))), None)
                        if t_val is not None:
                            top_margins.append(float(t_val))
                    elif isinstance(m_kw, ast.Dict):
                        for mk, mv in zip(m_kw.keys, m_kw.values):
                            if isinstance(mk, ast.Constant) and mk.value == 't' and isinstance(mv, ast.Constant) and isinstance(mv.value, (int, float)):
                                top_margins.append(float(mv.value))
            if len(top_margins) >= 2 and (max(top_margins) - min(top_margins)) > 12:
                errors.append(f"Layout rule [paired-top-margins]: Paired charts in the same row have mismatched top margins ({int(min(top_margins))} vs {int(max(top_margins))}); use the same margin t (e.g. t=72) on both figures so titles and gridlines align.")
        params = {a.arg for a in fn.args.args}
        used_widgets = params & canvas_vars
        if not used_widgets:
            continue
        read_in_cell = {node.value.id for node in ast.walk(fn) if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id in used_widgets and node.attr in widget_reads}
        display_stmts = [s for s in fn.body if isinstance(s, ast.Expr)]
        for wname in sorted(read_in_cell):
            if any(_displays_bare_var(s.value, wname) for s in display_stmts):
                errors.append(f"Layout rule [no-widget-remount]: Widget '{wname}' is read and re-displayed in the same cell (causes remount jitter). Display '{wname}' in an upstream cell wrapped in lh_pane(..., 'left') and place reactive outputs in a downstream cell wrapped in lh_pane(..., 'right').")

    if canvas_vars and plotly_calls > 0 and not (has_left_pane and has_right_pane) and not has_tabs and not any_paired_row:
        for fn in cells:
            defs = {t.id for s in fn.body if isinstance(s, ast.Assign) for t in s.targets if isinstance(t, ast.Name) and t.id in canvas_vars}
            if defs and any(isinstance(s, ast.Expr) for s in fn.body):
                if not any(isinstance(c, ast.Call) and _cname(c) == 'lh_plotly' for c in ast.walk(fn)):
                    errors.append("Layout rule [side-by-side-panes]: Interactive widget cell and downstream chart cell are stacked vertically, creating dead space and vertical scroll. Wrap the upstream widget cell in lh_pane(..., 'left', width='...') and the downstream chart cell in lh_pane(..., 'right').")
                    break

    shown = 0
    for fn in cells:
        body = [s for s in fn.body if not isinstance(s, ast.Return)]
        last = body[-1] if body else None
        shown += isinstance(last, ast.Expr) and not isinstance(last.value, ast.Constant)
        if isinstance(last, ast.If):
            branches, node = [], last
            while isinstance(node, ast.If):
                branches.append(node.body)
                node = node.orelse[0] if len(node.orelse) == 1 and isinstance(node.orelse[0], ast.If) else branches.append(node.orelse)
            if any(b and isinstance(b[-1], ast.Expr) and isinstance(b[-1].value, ast.Call) and (_cname(b[-1].value).startswith('lh_') or ast.unparse(b[-1].value.func).startswith('mo.')) for b in branches):
                errors.append("Authoring rule [hidden-output]: A cell shows its last expression, but this one ends in an if, so nothing appears. Assign the result in each branch and put it on the last line.")
        for node in ast.walk(fn):
            if isinstance(node, ast.keyword) and node.arg == 'n_jobs' and not (isinstance(node.value, ast.Constant) and node.value.value in (1, None)):
                errors.append("Authoring rule [single-job]: Use n_jobs=1. Worker processes are blocked in lessons.")
            elif isinstance(node, ast.Attribute) and node.attr in ('cache', 'persistent_cache') and isinstance(node.value, ast.Name) and node.value.id == 'mo':
                warnings.append(f"Authoring note [no-cache]: Remove mo.{node.attr}. Compute slow results in an earlier cell that does not read the control.")
            elif isinstance(node, ast.Call) and _cname(node) == 'WidgetFlow':
                dir_kw = next((k.value for k in node.keywords if k.arg == 'direction'), None)
                nodes_arg = node.args[0] if node.args else next((k.value for k in node.keywords if k.arg == 'nodes'), None)
                if isinstance(dir_kw, ast.Constant) and dir_kw.value == 'right' and isinstance(nodes_arg, (ast.List, ast.Tuple)) and len(nodes_arg.elts) > 8:
                    warnings.append(f"Layout note [flow-direction]: WidgetFlow(direction='right') has {len(nodes_arg.elts)} nodes and may scroll horizontally; use direction='down' for deep multi-stage flows.")
            elif isinstance(node, ast.Call) and _cname(node) == 'update_layout':
                meta_kw = next((k.value for k in node.keywords if k.arg == 'meta'), None)
                if meta_kw is not None and 'lhAutoHeight' in ast.unparse(meta_kw) and 'False' in ast.unparse(meta_kw) and 'scaleanchor' in ast.unparse(fn):
                    warnings.append("Layout note [square-optout]: Avoid meta={'lhAutoHeight': False} on a square (scaleanchor) chart; managed sizing closes side-by-side gaps automatically.")
    if cells and not shown:
        warnings.insert(0, NOTHING_SHOWN)
    calls = [_cname(n) for fn in cells if not fn.body or not (isinstance(fn.body[0], ast.FunctionDef) and fn.body[0].name.startswith('lh_')) for n in ast.walk(fn) if isinstance(n, ast.Call)]
    if 'lh_title' in calls or 'lh_steps' in calls:
        views = sum(calls.count(name) for name in ('lh_plotly', 'lh_altair', 'lh_board', 'lh_compare', 'lh_steps', *lesson_layouts, 'image', 'image_compare', *canvas_ctors, 'from_callback', 'ThreeWidget'))
        missing = [text for ok, text in (
            ('lh_title' in calls, 'lh_title with the question and its color-linked formula'),
            (views >= 2, 'a second linked view of the same state'),
            ('lh_metrics' in calls, 'live readings with lh_metrics')) if not ok]
        # Direct manipulation or a trace can be the other view; a live 3D equation
        # need not acquire a second chart or a metrics strip to look complete.
        has_chart = not {'lh_plotly', 'lh_altair', 'ThreeWidget'}.isdisjoint(calls)
        instrument = not {'lh_board', 'lh_compare', 'lh_steps', *canvas_ctors}.isdisjoint(calls)
        equation_3d = 'lh_formula' in calls and not {'Surface', 'Scatter3d', 'Mesh3d', 'Cone', 'Volume', 'Isosurface', 'scatter_3d', 'line_3d', 'ThreeWidget'}.isdisjoint(calls)
        if missing and lesson_layouts.isdisjoint(calls) and not (has_chart and (instrument or equation_3d)):
            warnings.append('Lesson note [unfinished]: Still missing ' + '; '.join(missing) + '.')
        prose = sum(len(re.sub(r'\$\$.*?\$\$', '', part.value, flags=re.S)) for fn in cells for n in ast.walk(fn) if isinstance(n, ast.Call) and _cname(n) == 'md'
                    for part in ast.walk(n) if isinstance(part, ast.Constant) and isinstance(part.value, str))
        if prose > 700:
            warnings.append(f'Lesson note [wall-of-text]: {prose} characters of text push the instrument off the screen. Keep the question and one live sentence; move the rest to your chat reply.')

    if not has_controls:
        errors = [e for e in errors if '[locked-axes]' not in e]
    # A model sweep that never uses a control should not rerun on that control's every step.
    for fn in cells:
        params = {a.arg for a in fn.args.args}
        controls = {n.value.id for n in ast.walk(fn) if isinstance(n, ast.Attribute) and n.attr == 'value'
                    and isinstance(n.value, ast.Name) and n.value.id in params}
        loops = [n for n in ast.walk(fn) if isinstance(n, (ast.For, ast.ListComp))
                 and any(isinstance(c, ast.Call) and _cname(c) == 'fit' for c in ast.walk(n))]
        for control in sorted(controls) if loops else ():
            tainted, size = {control}, 0
            while size != len(tainted):
                size = len(tainted)
                for node in ast.walk(fn):
                    if isinstance(node, (ast.Assign, ast.AugAssign, ast.AnnAssign)) and node.value is not None and any(
                            isinstance(s, ast.Name) and s.id in tainted for s in ast.walk(node.value)):
                        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
                        tainted |= {s.id for t in targets for s in ast.walk(t) if isinstance(s, ast.Name)}
            if any(not any(isinstance(s, ast.Name) and s.id in tainted for s in ast.walk(loop)) for loop in loops):
                warnings.append(f"Layout note [repeated-fits]: This cell refits a model sweep whenever '{control}' changes, but the sweep doesn't use it. Compute the sweep in its own upstream cell and only draw it here.")
                break
    for call in (n for n in ast.walk(tree) if isinstance(n, ast.Call) and _cname(n) == 'TangleLatex'):
        for spec in (d for d in ast.walk(call) if isinstance(d, ast.Dict)):
            items = {k.value: v.value for k, v in zip(spec.keys, spec.values) if isinstance(k, ast.Constant) and isinstance(v, ast.Constant)}
            step, digits = items.get('step'), items.get('digits', 1)
            if isinstance(step, (int, float)) and isinstance(digits, int) and abs(round(step, digits) - step) > 1e-12:
                warnings.append(f"Layout note [tangle-digits]: TangleLatex shows {digits} decimal(s) but moves in steps of {step}, so the equation and chart can disagree. Set digits to match step.")
    if has_contour and has_sklearn_predict and not has_heatmap:
        warnings.append("Layout note [discrete-contour]: Use discrete go.Heatmap(zsmooth=False) + binary (z == i) contours for classifier regions instead of go.Contour on class integers (which invents fake middle-class border slivers).")
    # Catch explicit small bottom margins when multiline <br> x-ticks are present.
    has_br_ticks = any(isinstance(k.value, (ast.List, ast.Tuple)) and any(isinstance(e, ast.Constant) and isinstance(e.value, str) and '<br>' in e.value for e in k.value.elts)
                       for n in ast.walk(tree) if isinstance(n, ast.Call) for k in n.keywords if k.arg == 'ticktext')
    if has_br_ticks:
        for n in ast.walk(tree):
            if isinstance(n, ast.Call) and _cname(n) == 'update_layout':
                for k in n.keywords:
                    if k.arg == 'margin' and isinstance(k.value, ast.Call):
                        for mk in k.value.keywords:
                            if mk.arg == 'b' and isinstance(mk.value, ast.Constant) and isinstance(mk.value.value, (int, float)) and mk.value.value < 72:
                                warnings.append(f"Layout note [multiline-tick-margin]: Multiline <br> x-axis ticks need margin b >= 80 (found b={mk.value.value}) so tick labels never collide with the x-axis title.")

    return list(dict.fromkeys(errors))[:4], list(dict.fromkeys(warnings))[:4]

_LINTER_ENGINE = None

async def validate(request,data):
    global _LINTER_ENGINE
    start = time.perf_counter()
    warnings = []
    def reply(**kwargs):
        return JSONResponse(dict(**kwargs, warnings=warnings, durationMs=round((time.perf_counter()-start)*1000)))
    stage = 'syntax'
    try:
        code = data['code'].removeprefix('\ufeff')
        if len(code.encode()) > MAX_SOURCE_BYTES:
            raise ValueError('Notebook too large')
        tree = ast.parse(code)
        stage = 'marimo'
        notebook = parse_notebook(code)
        if not notebook or not notebook.valid or not notebook.cells or not _lh_apps(tree):
            raise ValueError('Expected import marimo, app = marimo.App(...) and @app.cell functions')
        if _LINTER_ENGINE is None:
            _LINTER_ENGINE = Linter()._rule_engine_for_file('visualizer.py')
        diagnostics = await _LINTER_ENGINE.check_notebook(notebook, code)
        errors = []
        for d in diagnostics:
            if d.code == 'MF007':  # Markdown indentation has no effect on the lesson.
                continue
            target = errors if d.severity.value == 'breaking' else warnings
            target.append(f'{d.code} line {d.line}: {d.message}')
        if errors:
            raise ValueError('; '.join(errors))
        # Reject static layout violations before starting a Python subprocess.
        layout_errors, layout_warnings = audit_layout_quality(tree)
        warnings.extend(layout_warnings)
        if layout_errors:
            return reply(ok=False, stage='layout', error='; '.join(layout_errors))
        # A missing run guard would let Python silently skip every cell.
        if not any(_lh_guard(n) or (isinstance(n, ast.Expr) and isinstance(n.value, ast.Call)
                   and _lh_attr(n.value.func, 'app', 'run')) for n in tree.body):
            code += '\napp.run()\n'
        stage = 'runtime'
        timeout = min(12, max(0.1, float(data.get('timeoutSeconds', 12))))
        report = {}
        error = await run_connected(request, code, timeout, report)
        warnings.extend(f'Interaction note {note}' for note in report.get('notes', ()))
        if error:
            return reply(ok=False, stage=stage, error=brief_failure(error, code))
        if NOTHING_SHOWN in warnings:
            warnings.remove(NOTHING_SHOWN)
            return reply(ok=False, stage='layout', error=NOTHING_SHOWN)
        return reply(ok=True, sliders=report.get('tested', 0))
    except Exception as exc:
        return reply(ok=False, stage=stage, error=str(exc)[-1500:])`;

// RUN kernels have separate threads and asyncio loops, but share CPython's
// extension loader. Never lock arbitrary Python imports or the uvicorn thread.
export const KERNEL_STARTUP_PY = String.raw`
def _serialize_startup(kernel, timeout=15):
    import functools, inspect, sys
    from contextlib import aclosing, contextmanager
    instantiate = getattr(kernel, 'instantiate', None)
    # marimo's kernel_tracer wraps this coroutine in a synchronous function.
    target = inspect.unwrap(instantiate)
    gate = threading.RLock()

    @contextmanager
    def startup():
        if threading.current_thread() is threading.main_thread():
            yield
            return
        acquired = gate.acquire(timeout=timeout)
        if not acquired:
            try:
                sys.stderr.write('[lh-marimo] kernel startup lock timed out; continuing without serialization\n')
            except (OSError, ValueError):
                pass
        try:
            yield
        finally:
            if acquired:
                gate.release()

    if inspect.isasyncgenfunction(target):
        @functools.wraps(instantiate)
        async def guarded(*args, **kwargs):
            with startup():
                async with aclosing(instantiate(*args, **kwargs)) as stream:
                    async for item in stream:
                        yield item
    elif inspect.iscoroutinefunction(target):
        @functools.wraps(instantiate)
        async def guarded(*args, **kwargs):
            with startup():
                return await instantiate(*args, **kwargs)
    else:
        return
    kernel.instantiate = guarded
`;

// Trusted local Python: limits protect host resources; they do not isolate OS access.
export const HOST_POLICY_PY = String.raw`
from starlette.responses import Response
from starlette.exceptions import HTTPException

class LocalPerimeter:
    def __init__(self, app, origin):
        self.app, self.origin = app, origin.encode()
        ws = origin.replace('http://', 'ws://', 1)
        self.headers = [
            (b'referrer-policy', b'no-referrer'),
            (b'x-dns-prefetch-control', b'off'),
            (b'content-security-policy', (
                "default-src 'none'; base-uri 'self'; form-action 'none'; "
                "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data:; "
                "style-src 'self' 'unsafe-inline' blob: data:; "
                "font-src 'self' data:; img-src 'self' data: blob:; media-src 'self' data: blob:; "
                "frame-src 'self' blob: data:; worker-src 'self' blob:; manifest-src 'self'; "
                f"connect-src 'self' {ws} data: blob:"
            ).encode()),
        ]
    async def __call__(self, scope, receive, send):
        kind = scope['type']
        if kind not in ('http','websocket'):
            return await self.app(scope,receive,send)
        # Decide against the original path, before a mounted app can rewrite its scope.
        asset = scope.get('path', '').startswith('/lh-assets/')
        async def safe_send(msg):
            if msg.get('type') == 'http.response.start':
                headers = [h for h in msg.get('headers', ()) if h[0].lower() not in
                    (b'referrer-policy', b'x-dns-prefetch-control')]
                if not (asset and msg['status'] in (200, 206, 304) and any(
                    {b'public', b'immutable'} <= {part.strip() for part in value.lower().split(b',')}
                    for key, value in headers if key.lower() == b'cache-control'
                )):
                    headers = [h for h in headers if h[0].lower() != b'cache-control']
                    headers.append((b'cache-control', b'no-store'))
                msg = dict(msg, headers=headers + self.headers)
            await send(msg)
        origins = [v for k,v in scope['headers'] if k == b'origin']
        if (origins and origins != [self.origin]) or (kind == 'websocket' and not origins):
            # Never echo request-controlled bytes (including path, query or Origin).
            origin = 'missing' if not origins else 'same-origin' if origins == [self.origin] else 'mismatched'
            route = '/r/<cap>' if scope.get('path', '').startswith('/r/') else '<other>'
            status = 1008 if kind == 'websocket' else 403
            try:
                sys.stderr.write(f'[lh-marimo] denied {kind} {status} route={route} origin={origin}\n')
            except (OSError, ValueError):
                pass
            if kind == 'websocket':
                return await send({'type':'websocket.close','code':1008})
            return await Response(status_code=403)(scope,receive,safe_send)
        return await self.app(scope,receive,safe_send)

class _LogTail:
    def __init__(self):
        r,w=os.pipe()
        self.writer=os.fdopen(w,'wb',buffering=0)
        self.tail=bytearray()
        self.done=threading.Event()
        def drain():
            try:
                with os.fdopen(r,'rb',buffering=0) as reader:
                    while chunk:=reader.read(8192):
                        self.tail.extend(chunk)
                        if len(self.tail)>6000: del self.tail[:-6000]
            finally: self.done.set()
        threading.Thread(target=drain,daemon=True).start()
    def fileno(self): return self.writer.fileno()
    def finish(self):
        self.done.wait(.15)
        return self.tail.decode('utf-8','replace')

ADMISSION=threading.BoundedSemaphore(2)
async def limited_json(request):
    limit=MAX_SOURCE_BYTES*6+4096
    async def read():
        body=bytearray()
        async for chunk in request.stream():
            if len(body)+len(chunk)>limit: raise HTTPException(413,'Validation body too large')
            body.extend(chunk)
        data=json.loads(body)
        code=data.get('code') if isinstance(data,dict) else None
        if not isinstance(code,str): raise ValueError('Expected notebook source')
        if len(code.encode())>MAX_SOURCE_BYTES: raise HTTPException(413,'Notebook too large')
        return data
    try: return await asyncio.wait_for(read(),timeout=10)
    except asyncio.TimeoutError: raise HTTPException(408,'Validation body timed out')

class _RunLease:
    def __init__(self):
        self.lock=threading.Lock()
        self.cancelled=False
        self.proc=None
        self.report={}
    def bind(self,proc):
        with self.lock:
            if self.cancelled: raise RuntimeError('Validation cancelled')
            self.proc=proc
    def cancel(self):
        with self.lock:
            self.cancelled=True
            if self.proc is not None: kill_validator(self.proc)

async def run_connected(request, code, timeout, report=None):
    lease=_RunLease()
    if report is not None: lease.report=report
    job=asyncio.create_task(asyncio.to_thread(dry_run,code,timeout,lease))
    try:
        while not job.done():
            await asyncio.wait({job},timeout=.08)
            if not job.done() and await request.is_disconnected():
                await asyncio.to_thread(lease.cancel)
                break
        return await asyncio.shield(job)
    finally:
        if not job.done():
            await asyncio.to_thread(lease.cancel)
            await asyncio.shield(job)
`;

// Install in both fresh interpreters, before importing marimo or notebook code.
// Guards normal CPython APIs, not hostile code, native extensions or OS access.
export const OFFLINE_PY = String.raw`
def _install_offline():
    import _socket, os, socket, sys, threading
    from contextlib import contextmanager

    os.environ.update(PIP_DISABLE_PIP_VERSION_CHECK='1', PIP_NO_INDEX='1', UV_OFFLINE='1',
                      HF_HUB_OFFLINE='1', HF_DATASETS_OFFLINE='1', DO_NOT_TRACK='1',
                      # joblib/scikit-learn otherwise launch a process to count CPU cores.
                      LOKY_MAX_CPU_COUNT='1')
    local = threading.local()

    @contextmanager
    def allow_process():
        # Only for the controller's validator launch and Windows tree cleanup.
        previous = getattr(local, 'process', False)
        local.process = True
        try:
            yield
        finally:
            local.process = previous

    def denied(*args, **kwargs):
        raise PermissionError('Offline visualizer: network access is disabled')

    def loopback(address):
        return isinstance(address, tuple) and address and address[0] in ('127.0.0.1', '::1')

    process_events = {'subprocess.Popen', 'os.system', 'os.exec', 'os.spawn', 'os.posix_spawn',
                      'os.fork', 'os.forkpty', 'os.startfile', 'os.startfile/2',
                      '_winapi.CreateProcess', '_posixsubprocess.fork_exec'}
    network_events = {'socket.getaddrinfo', 'socket.getnameinfo', 'socket.gethostbyname',
                      'socket.gethostbyaddr', 'socket.sendto', 'socket.sendmsg',
                      'http.client.connect', 'urllib.Request', 'ftplib.connect',
                      'smtplib.connect', 'imaplib.open', 'poplib.connect', 'telnetlib.Telnet'}

    def audit(event, args):
        if event in process_events:
            if not getattr(local, 'process', False):
                raise PermissionError('Offline visualizer: starting other processes is disabled')
        elif event in network_events:
            if event == 'urllib.Request' and args[0].lower().startswith(('file:', 'data:')):
                return
            denied()
        elif event == 'socket.connect':
            if not getattr(local, 'pair', False) or not loopback(args[1]):
                denied()
        elif event == 'socket.bind':
            if not loopback(args[1]) or args[0].type != socket.SOCK_STREAM:
                denied()

    sys.addaudithook(audit)

    # CPython can resolve a hostname while parsing a socket address, BEFORE
    # emitting connect/bind/sendto. Reject at the Python boundary as well.
    original = socket.socket
    connect, bind, listen = original.connect, original.bind, original.listen

    def guarded_connect(sock, address):
        if not getattr(local, 'pair', False) or not loopback(address):
            denied()
        return connect(sock, address)

    def guarded_bind(sock, address):
        if not loopback(address) or sock.type != socket.SOCK_STREAM:
            denied()
        return bind(sock, address)

    def guarded_listen(sock, *args, **kwargs):
        # listen() on an unbound socket can implicitly bind to all interfaces.
        if not loopback(sock.getsockname()):
            denied()
        return listen(sock, *args, **kwargs)

    original.connect = guarded_connect
    original.connect_ex = denied
    original.bind = guarded_bind
    original.listen = guarded_listen
    original.sendto = denied
    if hasattr(original, 'sendmsg'):
        original.sendmsg = denied
    socket.SocketType = original
    socket.gethostbyaddr = socket.getnameinfo = denied

    # On Windows asyncio's wakeup pair is implemented with a temporary TCP
    # listener and a single loopback connect, not a native Unix socketpair.
    if not hasattr(_socket, 'socketpair'):
        pair = socket.socketpair
        def socketpair(*args, **kwargs):
            local.pair = True
            try:
                return pair(*args, **kwargs)
            finally:
                local.pair = False
        socket.socketpair = socketpair

    if sys.platform == 'win32':
        # IOCP uses ConnectEx/WSASendTo directly, bypassing socket methods.
        from asyncio.windows_events import IocpProactor
        IocpProactor.connect = IocpProactor.sendto = denied

    return allow_process

_offline_allow_process = _install_offline()
`;

// marimo and wigglystuff hardcode these CDN URLs; serve the plugin's own copies instead.
export const OFFLINE_ASSETS_PY = String.raw`
# The host can set a versioned public mount before installing this snippet.
MATH_ROOT = globals().get('MATH_ROOT', '/lh-assets/math')
_MATHJAX_CDN = b'https://cdn.jsdelivr.net/npm/mathjax-full@3.2.2/es5/tex-mml-svg.min.js'
_KATEX_CDN = 'https://cdn.jsdelivr.net/npm/katex@${"${KATEX_VERSION}"}/dist/'

_OFFLINE_PATCH_WARNINGS = []

def _localize_widgets(math_root):
    import wigglystuff
    def patch(name, old, new):
        cls = getattr(wigglystuff, name, None)
        raw = getattr(cls, '_esm', '')
        source = raw.read_text(encoding='utf-8') if isinstance(raw, Path) else str(raw)
        if old in source:
            cls._esm = source.replace(old, new)
        else:
            msg = f'offline asset patch did not match {name}'
            if msg not in _OFFLINE_PATCH_WARNINGS:
                _OFFLINE_PATCH_WARNINGS.append(msg)
            sys.stderr.write(f'[lh-marimo] {msg}\n')
    for name in ('TangleLatex', 'FormulaAnimation', 'FormulaDAG'):
        patch(name, _KATEX_CDN, '${"${location.origin}"}' + math_root + '/katex/')
    # The widget's bundled CSS also imports a decorative web font.
    patch('ParallelCoordinates',
        '@import"https://fonts.googleapis.com/css?family=Lato:400,700,400italic&display=swap"', '')

def localize_assets(body, math_root=MATH_ROOT):
    # BRIDGE_HTML configures the SVG-only renderer before marimo loads this URL.
    return body.replace(_MATHJAX_CDN, (math_root + '/mathjax/tex-mml-svg.js').encode())

def _localized_scripts(static_dir, output, math_root=MATH_ROOT):
    try:
        _localize_widgets(math_root)
    except Exception as err:
        msg = f'offline widget assets unavailable: {err}'
        if msg not in _OFFLINE_PATCH_WARNINGS:
            _OFFLINE_PATCH_WARNINGS.append(msg)
        sys.stderr.write(f'[lh-marimo] {msg}\n')
    # Real files keep StaticFiles' ETag and range handling. Never edit the installed package.
    scripts = {}
    output.mkdir(exist_ok=True)
    for path in (static_dir / 'assets').glob('index-*.js'):
        body = path.read_bytes()
        localized = localize_assets(body, math_root)
        if localized != body:
            local = output / path.name
            local.write_bytes(localized)
            scripts['assets/' + path.name] = str(local)
    if not scripts:
        msg = 'offline MathJax patch did not match marimo'
        if msg not in _OFFLINE_PATCH_WARNINGS:
            _OFFLINE_PATCH_WARNINGS.append(msg)
        sys.stderr.write(f'[lh-marimo] {msg}\n')
    return scripts
`;

// Only the plugin holds the write end of stdin. An EOF after a parent crash also
// requests cleanup, but is NOT evidence for a future activation to release a claim.
export const OWNER_SHUTDOWN_PY = String.raw`
def serve_owned(server, validator, control):
    import os as _lh_os, sys as _lh_sys, time as _lh_time
    requested = threading.Event()
    def read_command():
        if _lh_os.name == 'nt':
            # A pending synchronous stdin read can stall native DLL initialization
            # on Windows. This pipe has one reader; read only when a byte is ready.
            import _winapi, msvcrt
            handle = msvcrt.get_osfhandle(control.fileno())
            try:
                while not _winapi.PeekNamedPipe(handle, 0)[0]:
                    _lh_time.sleep(0.1)
            except OSError:
                # Broken pipe or unreadable owner channel: stop without a receipt.
                return b''
        return control.read(1)

    def listen():
        if read_command() == b'Q':
            requested.set()
        server.should_exit = True
        # Bound waiting on open WebSockets so graceful shutdown completes cleanly.
        def force():
            _lh_time.sleep(1.5)
            server.force_exit = True
        threading.Thread(target=force, daemon=True).start()
    threading.Thread(target=listen, daemon=True).start()
    server.run()
    validator.shutdown()
    try:
        _lh_sys.stdout.flush()
        _lh_sys.stderr.flush()
    except Exception:
        pass
    if not requested.is_set():
        _lh_os._exit(1)
    # A dedicated process exit status, not just a PID disappearing. Keep 0 for
    # ordinary/unexpected exits, including a local import that calls sys.exit(0).
    # Exit immediately after verified validator cleanup so background marimo/AnyIO
    # worker threads cannot stall interpreter teardown past the shutdown window.
    _lh_os._exit(73)
`;

// Shared with the lifecycle contract test; host supplies subprocess, signal, threading and os.
export const VALIDATOR_CLEANUP_PY = String.raw`
_UNCERTAIN_VALIDATOR_CLEANUP = threading.Event()

def kill_validator(proc):
    # A completed POSIX group leader can leave ordinary descendants holding
    # resource pipes. Clean up this owned process group on successful exit too.
    if os.name == 'nt' and proc.poll() is not None:
        return
    try:
        if os.name == 'nt':
            taskkill = os.path.join(os.environ.get('SystemRoot') or 'C:\\Windows', 'System32', 'taskkill.exe')
            with _offline_allow_process():
                subprocess.run([taskkill, '/PID', str(proc.pid), '/T', '/F'], check=True,
                    timeout=2, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        if os.name == 'nt':
            _UNCERTAIN_VALIDATOR_CLEANUP.set()
    except (OSError, subprocess.SubprocessError):
        # Killing just the leader is a last resort, NOT a confirmed tree cleanup.
        _UNCERTAIN_VALIDATOR_CLEANUP.set()
        if proc.poll() is None:
            proc.kill()
    try:
        proc.wait(timeout=2)
    except subprocess.TimeoutExpired:
        _UNCERTAIN_VALIDATOR_CLEANUP.set()
        raise
`;

// Runs a submitted notebook once, then moves its sliders and reports what does not answer.
export const VALIDATOR_RUNNER_PY = String.raw`
import os, runpy, sys
from pathlib import Path

sys.argv = sys.argv[1:]
_receipt = os.environ.pop('LH_VALIDATOR_RECEIPT', None)
_token = os.environ.pop('LH_VALIDATOR_TOKEN', None)
if len(sys.argv) >= 4:
    _receipt, _token = sys.argv[2:4]
    del sys.argv[2:4]
_path = sys.argv[0]
_notes = sys.argv[1] if len(sys.argv) > 1 else None

import marimo as mo

def _execute():
    # Run the submitted source unchanged, including its own __main__ guard.
    original = mo.App.run
    captured = None
    def capture(self, *args, **kwargs):
        nonlocal captured
        result = original(self, *args, **kwargs)
        if captured is None and getattr(sys.modules['__main__'], 'app', None) is self:
            captured = self, result[1]
        return result
    mo.App.run = capture
    try:
        app = runpy.run_path(_path, run_name='__main__').get('app')
    finally:
        mo.App.run = original
    if captured is not None and captured[0] is app:
        return captured
    return app, app.run()[1] if app is not None else {}

_app, _defs = _execute()
sys.stdout.flush()
if _receipt and _token:
    Path(_receipt).write_text(_token, encoding='utf-8')

# Advice only: a slow or failed probe cannot invalidate a successful notebook.
def _probe_sliders(app, defs, notes_path, budget=2.5):
    import json
    def report(notes, tested):
        notes_path.write_text(json.dumps(dict(notes=notes, tested=tested)), encoding='utf-8')
    report([], 0)
    sliders = []
    for name, control in defs.items():
        if type(control) is not mo.ui.slider:
            continue
        stops = control.steps or None
        lo, hi = (0, len(stops) - 1) if stops else (control.start, control.stop)
        step = 1 if stops else (control.step or (hi - lo) / 100)
        picks = sorted({min(hi, lo + round((hi - lo) * part / step) * step) for part in (0, 1/3, 2/3, 1)})
        if len(picks) >= 4:
            sliders.append((name, control, picks))
    if not sliders:
        return
    source = Path(_path).read_text(encoding='utf-8')
    if any(word in source for word in ('mo.state(', 'open(', 'mo.stop(')):
        return
    import threading
    stop = threading.Timer(budget, os._exit, (0,))
    stop.daemon = True
    stop.start()
    import base64, hashlib, html, math, re
    np = sys.modules.get('numpy')
    noise = re.compile(r'''(object-id|random-id|id|data-[a-z-]*id)=['"][^'"]*['"]|&quot;uid&quot;:&quot;[^&]*&quot;''')
    figure = re.compile(r"data-figure='([^']*)'")
    def extent(fig, axis):
        nonlocal np
        low, high = math.inf, -math.inf
        for trace in fig.get('data', ()):
            data = trace.get(axis)
            if data is None:
                continue
            if isinstance(data, dict):
                if np is None:
                    import numpy as np
                data = np.frombuffer(base64.b64decode(data['bdata']), dtype=data['dtype'])
            if np is not None and isinstance(data, (list, np.ndarray)) and len(data) > 32:
                try:
                    values = np.asarray(data)
                except (TypeError, ValueError, OverflowError):
                    values = None
                if values is not None and values.ndim == 1 and values.dtype.kind in 'iuf':
                    if values.dtype.kind == 'f':
                        finite = np.isfinite(values)
                        if not finite.all():
                            values = values[finite]
                    if values.size:
                        low = min(low, values.min().item())
                        high = max(high, values.max().item())
                    continue
            for value in data:
                if (isinstance(value, (int, float)) or (np is not None and isinstance(value, np.number))) and math.isfinite(value):
                    low, high = min(low, value), max(high, value)
        return low, high
    def axes(fig):
        layout = fig.get('layout', {})
        title = (layout.get('title') or {}).get('text') or 'untitled'
        spans = {}
        if all(t.get('type', 'scatter') in ('scatter', 'scattergl', 'bar') for t in fig.get('data', ())):
            for axis in 'xy':
                if (layout.get(axis + 'axis') or {}).get('range') is None:
                    spans[axis] = extent(fig, axis)
        return title[:40], spans
    def summarize(outputs):
        digest = hashlib.blake2b(digest_size=16)
        figures = []
        for out in outputs:
            if out is None:
                continue
            text = mo.as_html(out).text
            clean = noise.sub('', text).encode()
            digest.update(len(clean).to_bytes(8, 'little'))
            digest.update(clean)
            if "data-figure='" not in text:
                continue
            for match in figure.finditer(text):
                figures.append(axes(json.loads(html.unescape(match[1]))))
        return digest.digest(), figures
    def loose_axes(runs):
        loose = {}
        for figs in zip(*runs):
            for axis in 'xy':
                if not all(axis in spans for _, spans in figs):
                    continue
                spans = [spans[axis] for _, spans in figs]
                size = max((b - a for a, b in spans if b >= a), default=0)
                if size and max(abs(a - c) + abs(b - d) for a, b in spans for c, d in spans if b >= a and d >= c) > size * .1:
                    loose[f"{axis} ('{figs[0][0]}')"] = None
        return loose
    notes, tested, moving = [], 0, {}
    # A slider can belong to a view that is not selected right now.
    views = any(type(control) in (mo.ui.radio, mo.ui.dropdown, mo.ui.tabs) for control in defs.values())
    cells = [cell for cell in app._cell_manager.cells() if cell is not None]
    setup_defs = set(app._setup._glbls) if getattr(app, '_setup', None) is not None else set()
    homes, consumers, reusable = {}, {}, {}
    for index, cell in enumerate(cells):
        for key in cell.defs:
            homes[key] = index
        for key in cell.refs:
            consumers.setdefault(key, []).append(index)
        if cell.defs and not (cell.defs & setup_defs) and all(key in defs for key in cell.defs):
            reusable.update((key, defs[key]) for key in cell.defs)
    for name, control, picks in sliders:
        home = homes.get(name)
        if home is None:
            continue
        # A move changes only this name, not other controls defined alongside it.
        known = reusable.copy()
        known.update((key, defs[key]) for key in cells[home].defs if key in defs)
        visited = {home}
        pending = [name]
        while pending:
            for index in consumers.get(pending.pop(), ()):
                if index in visited:
                    continue
                visited.add(index)
                for key in cells[index].defs:
                    known.pop(key, None)
                    pending.append(key)
        # Convert like a real move does, so an integer slider stays an integer.
        values = [control._convert_value(pick) for pick in picks]
        original, seen, runs = control._value, set(), []
        try:
            for value in values:
                control._value = value
                # marimo leaves the replaced cell out of the outputs, so the slider itself is not compared.
                signature, figures = summarize(app.run(defs=known)[0])
                seen.add(signature)
                runs.append(figures)
        except Exception as error:
            cause = error.__cause__ or error
            notes.append(f"[slider-error]: '{name}' = {value:g} fails with {type(cause).__name__}: {str(cause)[:160]}. Guard that value or narrow the range.")
        else:
            different = len(seen)
            if different <= 2 and not (views and different == 1):
                what = 'nothing changes' if different == 1 else 'the result changes only once'
                notes.append(f"[inert-control]: Moving '{name}' from {values[0]:g} to {values[-1]:g} ({len(values)} positions tried): {what}. Pick a range, scale or model where each part of the slider visibly changes the chart.")
            else:
                tested += 1
                for axis in loose_axes(runs):
                    moving.setdefault(axis, []).append(name)
        finally:
            control._value = original
        report(notes + [f"[free-axes]: The {axis} axis rescales as {', '.join(names)} moves, which hides the change. Give it a fixed range that fits every position." for axis, names in moving.items()], tested)

try:
    if _notes:
        _probe_sliders(_app, _defs, Path(_notes))
except BaseException:
    pass
sys.stdout.flush()
sys.stderr.flush()
os._exit(0)
`;


export const sensitive = /API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|^AWS_|^OPENAI_|^ANTHROPIC_|^GEMINI_|^GH_|^GITHUB_|^AZURE_/i;

export const HOST = String.raw`import ast, asyncio, atexit, hashlib, hmac, json, os, re, signal, subprocess, sys, tempfile, threading, time
import secrets
from contextlib import ExitStack
from importlib.metadata import distributions
from importlib.machinery import PathFinder, SourceFileLoader
from pathlib import Path
${OFFLINE_PY}
import marimo, uvicorn
from marimo._ast.parse import parse_notebook
from marimo._lint.linter import Linter
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

SECRET = os.environ.pop('LH_MARIMO_SECRET')
CAP_PATH = '/r/' + os.environ.pop('LH_MARIMO_CAPABILITY')
_LH_DIR = str(Path(__file__).parent)
if _LH_DIR not in sys.path:
    sys.path.insert(0, _LH_DIR)
MAX_SOURCE_BYTES = ${MAX_CODE_BYTES}
${HOST_POLICY_PY}
${NORMALIZER_PY}
SENSITIVE = re.compile(r'${sensitive.source}', re.I)

# Reactive reruns can retire a virtual file before the browser finishes fetching it.
try:
    from marimo._runtime.virtual_file.storage import InMemoryStorage as _LHVirtualStorage
    _orig_vf_store = _LHVirtualStorage.store
    _orig_vf_remove = _LHVirtualStorage.remove
    MAX_PENDING_MEDIA = 32
    MAX_PENDING_MEDIA_BYTES = 16 * 1024 * 1024
    _vf_media_extensions = ('.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.wav', '.mp3', '.ogg')
    _vf_pending = {}
    _vf_media = {}
    _vf_changed = threading.Condition(threading.Lock())

    def _vf_queue(key):
        return _vf_media if key.endswith(_vf_media_extensions) else _vf_pending

    def _evict_oldest(queue):
        token = next(iter(queue))
        _, storage, buf = queue.pop(token)
        if storage._storage.get(token[1]) is buf:
            _orig_vf_remove(storage, token[1])
        return len(buf)

    def _evict_files():
        with _vf_changed:
            while True:
                if not _vf_pending and not _vf_media:
                    _vf_changed.wait()
                    continue
                # Each TTL has its own deadline-ordered queue; compare both heads.
                queue = min((q for q in (_vf_pending, _vf_media) if q),
                            key=lambda q: next(iter(q.values()))[0])
                remaining = next(iter(queue.values()))[0] - time.monotonic()
                if remaining > 0:
                    _vf_changed.wait(remaining)
                else:
                    _evict_oldest(queue)

    def _lh_vf_store(self, key, buffer):
        with _vf_changed:
            _vf_queue(key).pop((id(self), key), None)
            return _orig_vf_store(self, key, buffer)

    def _lh_deferred_vf_remove(self, key):
        with _vf_changed:
            queue = _vf_queue(key)
            if key not in self._storage or (queue is _vf_pending and not key.endswith(('.js', '.css'))):
                return _orig_vf_remove(self, key)
            token = (id(self), key)
            queue.pop(token, None)
            ttl = 5 if queue is _vf_media else 15
            queue[token] = (time.monotonic() + ttl, self, self._storage[key])
            if queue is _vf_media:
                total = sum(len(entry[2]) for entry in queue.values())
                while len(queue) > MAX_PENDING_MEDIA or total > MAX_PENDING_MEDIA_BYTES:
                    total -= _evict_oldest(queue)
            if len(queue) == 1:
                _vf_changed.notify()

    def _lh_vf_shutdown(self, keys=None):
        with _vf_changed:
            for key in list(self._storage if keys is None else keys):
                _vf_queue(key).pop((id(self), key), None)
                _orig_vf_remove(self, key)
            _vf_changed.notify()

    threading.Thread(target=_evict_files, daemon=True).start()
    _LHVirtualStorage.store = _lh_vf_store
    _LHVirtualStorage.remove = _lh_deferred_vf_remove
    _LHVirtualStorage.shutdown = _lh_vf_shutdown
except Exception as _vf_err:
    sys.stderr.write(f'[lh-marimo] virtual-file grace patch skipped: {_vf_err}\n')

def _lh_patch_widgets():
    try:
        from wigglystuff import TangleLatex as _LHTangleLatex
        _tangle_raw = getattr(_LHTangleLatex, '_esm', '')
        _tangle_esm = _tangle_raw.read_text(encoding='utf-8') if isinstance(_tangle_raw, Path) else str(_tangle_raw)
        _tangle_old = """  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      model.save_changes();
    }, 50);
  }"""
        _tangle_new = """  let lastSave = 0;
  function scheduleSave() {
    if (!saveTimer && performance.now() - lastSave >= 24) {
      lastSave = performance.now();
      model.save_changes();
      return;
    }
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      lastSave = performance.now();
      model.save_changes();
    }, Math.max(8, 28 - (performance.now() - lastSave)));
  }"""
        _tangle_flush = """  function flushSave() {
    clearTimeout(saveTimer);
    saveTimer = null;
    model.save_changes();
  }"""
        # Traitlets applies dragging and values together before notifying _follow_values.
        _tangle_drag = '      model.set("dragging", true);'
        _tangle_saves = (
            (_tangle_old, _tangle_new),
            (_tangle_flush, _tangle_flush.replace('    model.save_changes();', '    lastSave = performance.now();\n    model.save_changes();')),
            (_tangle_drag + '\n      flushSave();', _tangle_drag),
        )
        if all(_tangle_esm.count(_old) == 1 for _old, _new in _tangle_saves):
            for _old, _new in _tangle_saves:
                _tangle_esm = _tangle_esm.replace(_old, _new)
        else:
            sys.stderr.write('[lh-marimo] TangleLatex save patch did not match\n')
        # Show "a - 6b" when b is negative, not "a + -6b". A squared number keeps its own sign.
        _tangle_sign = """          parameterTex(name),
        )"""
        _tangle_signed = _tangle_sign + r"""
        .replace(/([\w)}\]]\s*)([+-])(\s*(?:\\[,;:!]\s*)*(?:\\textcolor\{[^{}]*\}\{\s*)?\\htmlData\{tangle-param=[\w-]+\}\{)-([^{}]*\})(?!\s*\}?\s*\^)/g,
          (_, before, sign, open, rest) => before + (sign === "+" ? "-" : "+") + open + rest)"""
        if _tangle_esm.count(_tangle_sign) == 1:
            _tangle_esm = _tangle_esm.replace(_tangle_sign, _tangle_signed)
        else:
            sys.stderr.write('[lh-marimo] TangleLatex sign patch did not match\n')
        _LHTangleLatex._esm = _tangle_esm
    except Exception:
        pass

    try:
        from wigglystuff import HeatmapSelect as _LHHeatmap
        _hm_raw = getattr(_LHHeatmap, '_esm', '')
        _hm_esm = _hm_raw.read_text(encoding='utf-8') if isinstance(_hm_raw, Path) else str(_hm_raw)
        # Draw smaller cells when the card is narrow. Labels stay full size and pointer math stays unscaled.
        _hm_edits = (
            ('  function gridWidth() {', """  let fit = 1;
  const cellSize = name => model.get(name) * fit;
  function refit() {
    fit = 1;
    draw();
    const room = el.clientWidth;
    if (!room || totalWidth() <= room) return;
    fit = Math.max(0.2, (room - MARGIN.left - MARGIN.right) / gridWidth());
    draw();
  }

  function gridWidth() {"""),
            ('  // === EVENT BINDING ===', """  window.addEventListener("resize", refit);
  const mounted = new ResizeObserver(() => { if (el.clientWidth) { mounted.disconnect(); refit(); } });
  mounted.observe(el);

  // === EVENT BINDING ==="""),
            ('    window.removeEventListener("mouseup", handleUp);', """    window.removeEventListener("mouseup", handleUp);
    window.removeEventListener("resize", refit);
    mounted.disconnect();"""),
            ("""  function throttledSync() {
    const throttle = model.get("throttle");
    if (throttle === "dragend") return;
    if (throttle === 0) {
      syncToModel();
      return;
    }
    if (throttleTimer === null) {
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
        syncToModel();
      }, throttle);
    }
  }""", """  let lastSync = 0;
  function throttledSync() {
    const throttle = model.get("throttle");
    if (throttle === "dragend") return;
    const gap = throttle === 0 ? 0 : Math.min(Number(throttle) || 28, 28);
    const now = performance.now();
    if (throttleTimer === null && now - lastSync >= gap) {
      lastSync = now;
      syncToModel();
      return;
    }
    if (throttleTimer === null) {
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
        lastSync = performance.now();
        syncToModel();
      }, Math.max(8, gap - (now - lastSync)));
    }
  }"""),
        )
        if all(_hm_esm.count(old) == 1 for old, _ in _hm_edits):
            _hm_esm = re.sub(r'model\.get\("(cell_(?:width|height))"\)', r'cellSize("\1")', _hm_esm)
            for _hm_old, _hm_new in _hm_edits:
                _hm_esm = _hm_esm.replace(_hm_old, _hm_new, 1)
            _LHHeatmap._esm = _hm_esm
        else:
            sys.stderr.write('[lh-marimo] HeatmapSelect scaling patch did not match\n')
    except Exception:
        pass

    try:
        from wigglystuff import ThreeWidget as _LHThree
        _tw_raw = getattr(_LHThree, '_esm', '')
        _tw_esm = _tw_raw.read_text(encoding='utf-8') if isinstance(_tw_raw, Path) else str(_tw_raw)
        # Shrink the scene to a narrow card instead of cropping it.
        _tw_old = 'function vt(){let T=i.get("width"),'
        if _tw_esm.count(_tw_old) == 1:
            _LHThree._esm = _tw_esm.replace(_tw_old, 'let lhWidth=0;new ResizeObserver(()=>{let w=t.clientWidth;if(!lhWidth)t.dispatchEvent(new CustomEvent("lh-scene",{bubbles:true,composed:true}));if(w&&w!==lhWidth){lhWidth=w;vt()}}).observe(t);t.addEventListener("lh-view-reset",()=>bt());function vt(){let T=Math.min(i.get("width"),t.clientWidth||1/0),', 1)
        else:
            sys.stderr.write('[lh-marimo] ThreeWidget scaling patch did not match\n')
    except Exception:
        pass

    try:
        from wigglystuff import ChartPuck as _LHChartPuck
        _puck_make = _LHChartPuck.from_callback.__func__

        def _lh_lift_dark(color, neutral='#CBD5E1'):
            import colorsys
            from matplotlib import colors as _mc
            try:
                r, g, b, a = _mc.to_rgba(color)
            except Exception:
                return None
            lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
            if lum >= 0.42:
                return None
            h, l, s = colorsys.rgb_to_hls(r, g, b)
            if s < 0.12 or max(r, g, b) - min(r, g, b) < 0.08:
                nr, ng, nb, _ = _mc.to_rgba(neutral)
                return (nr, ng, nb, a)
            nr, ng, nb = colorsys.hls_to_rgb(h, max(0.66, 1.0 - l * 0.75), min(0.88, max(s, 0.55)))
            return (nr, ng, nb, a)

        def _lh_puck(cls, draw_fn, *args, **kwargs):
            """Draw on the card in its own theme instead of on a white sheet."""
            import marimo as mo
            from matplotlib import colors as _mc
            dark = (mo.query_params().get('theme') or mo.app_meta().theme) == 'dark'
            ink, axis, spine_c, pink = ('#E8EAED', '#B4BAC4', '#3B3F47', '#F472B6') if dark else ('#18181B', '#52525B', '#CBD5E1', '#BE185D')
            kwargs.setdefault('puck_color', pink)

            def draw(ax, puck):
                ax.figure.set_facecolor('none')
                ax.set_facecolor('none')
                ax.tick_params(colors=axis, labelsize=9)
                for side in ('top', 'right'):
                    ax.spines[side].set_visible(False)
                for side in ('bottom', 'left'):
                    ax.spines[side].set_color(spine_c)
                _orig_legend = ax.legend
                def _themed_legend(*largs, **lkwargs):
                    lkwargs.setdefault('frameon', True)
                    lkwargs.setdefault('borderpad', 0.35)
                    lkwargs.setdefault('labelspacing', 0.28)
                    lkwargs.setdefault('handlelength', 1.35)
                    lkwargs.setdefault('handletextpad', 0.45)
                    lkwargs.setdefault('borderaxespad', 0.35)
                    lkwargs.setdefault('markerscale', 0.68)
                    if 'fontsize' in lkwargs and isinstance(lkwargs['fontsize'], (int, float)):
                        lkwargs['fontsize'] = min(lkwargs['fontsize'], 7.5)
                    else:
                        lkwargs.setdefault('fontsize', 7.5)
                    if dark:
                        lkwargs.setdefault('facecolor', (0.11, 0.12, 0.15, 0.84))
                        lkwargs.setdefault('edgecolor', '#3F444D')
                        lkwargs.setdefault('labelcolor', ink)
                    else:
                        lkwargs.setdefault('facecolor', (0.99, 0.99, 0.98, 0.88))
                        lkwargs.setdefault('edgecolor', '#D8DADD')
                        lkwargs.setdefault('labelcolor', ink)
                    leg = _orig_legend(*largs, **lkwargs)
                    if leg is not None:
                        frame = leg.get_frame()
                        frame.set_linewidth(0.75)
                        if hasattr(frame, 'set_boxstyle'):
                            frame.set_boxstyle('round,pad=0.28,rounding_size=0.18')
                    return leg
                ax.legend = _themed_legend
                try:
                    draw_fn(ax, puck)
                finally:
                    ax.legend = _orig_legend
                for text in (ax.title, ax.xaxis.label, ax.yaxis.label):
                    if text.get_color() in ('black', 'k') or (dark and _lh_lift_dark(text.get_color(), ink) is not None):
                        text.set_color(ink)
                if dark:
                    # Remap hardcoded light-mode backdrop fills (e.g. #f1f5f9, white) to a sleek dark surface.
                    for patch in ax.patches:
                        try:
                            fc = _mc.to_rgba(patch.get_facecolor())
                        except Exception:
                            continue
                        lum = 0.2126 * fc[0] + 0.7152 * fc[1] + 0.0722 * fc[2]
                        chroma = max(fc[:3]) - min(fc[:3])
                        if fc[3] >= 0.35 and lum > 0.72 and chroma < 0.14:
                            patch.set_facecolor((0.14, 0.17, 0.22, 0.72))
                            try:
                                ec = _mc.to_rgba(patch.get_edgecolor())
                                if ec[3] > 0 and (0.2126 * ec[0] + 0.7152 * ec[1] + 0.0722 * ec[2]) < 0.35:
                                    patch.set_edgecolor((0.39, 0.45, 0.55, 0.75))
                            except Exception:
                                pass
                    # Lift unreadable dark hardcoded annotations/labels while preserving their hue.
                    for text in ax.texts:
                        lifted = _lh_lift_dark(text.get_color(), '#CBD5E1')
                        if lifted is not None:
                            text.set_color(lifted)
                    # Ensure any legend created via direct figure/axes API also matches dark theme.
                    leg = ax.get_legend()
                    if leg is not None:
                        frame = leg.get_frame()
                        fc = _mc.to_rgba(frame.get_facecolor())
                        if (0.2126 * fc[0] + 0.7152 * fc[1] + 0.0722 * fc[2]) > 0.5:
                            frame.set_facecolor((0.11, 0.12, 0.15, 0.84))
                            frame.set_edgecolor('#3F444D')
                            frame.set_linewidth(0.75)
                        for t in (*leg.get_texts(), leg.get_title()):
                            lifted = _lh_lift_dark(t.get_color(), ink)
                            if lifted is not None:
                                t.set_color(lifted)
            return _puck_make(cls, draw, *args, **kwargs)

        _LHChartPuck.from_callback = classmethod(_lh_puck)
        # Draw sharply on dense screens, and shrink to a narrow card instead of being cropped.
        import wigglystuff.chart_puck as _puck_module
        _pk_raw = _LHChartPuck._esm
        _pk_esm = _pk_raw.read_text(encoding='utf-8') if isinstance(_pk_raw, Path) else str(_pk_raw)
        _pk_edits = (
            ('canvas.width = model.get("width");', 'const W = model.get("width"), H = model.get("height");canvas.width = W * 2;'),
            ('canvas.height = model.get("height");', 'canvas.height = H * 2;canvas.style.width = W + "px";canvas.style.height = "auto";canvas.style.maxWidth = container.style.maxWidth = "100%";'),
            ('const ctx = canvas.getContext("2d");', 'const ctx = canvas.getContext("2d");ctx.scale(2, 2);'),
            ('ctx.drawImage(chartImage, 0, 0);', 'ctx.drawImage(chartImage, 0, 0, W, H);'),
            ('x: event.clientX - rect.left,', 'x: (event.clientX - rect.left) * W / rect.width,'),
            ('y: event.clientY - rect.top,', 'y: (event.clientY - rect.top) * W / rect.width,'),
            ("""  // Throttle state for save_changes
  let throttleTimer = null;

  function syncToModel() {
    model.save_changes();
  }

  function throttledSync() {
    const throttle = model.get("throttle");
    if (throttle === "dragend") return;
    if (throttle === 0) {
      syncToModel();
    } else {
      if (throttleTimer === null) {
        throttleTimer = setTimeout(() => {
          throttleTimer = null;
          syncToModel();
        }, throttle);
      }
    }
  }""", """  // Leading + closed-loop sync: instant frame-0 response and 60fps canvas puck tracking.
  let throttleTimer = null, syncBusy = false, syncDirty = false, lastSync = 0, drawFrame = 0;

  function scheduleDraw() {
    if (!drawFrame) drawFrame = requestAnimationFrame(() => { drawFrame = 0; draw(); });
  }

  function syncToModel() {
    if (throttleTimer !== null) { clearTimeout(throttleTimer); throttleTimer = null; }
    syncDirty = false;
    syncBusy = true;
    lastSync = performance.now();
    model.save_changes();
  }

  function throttledSync() {
    const throttle = model.get("throttle");
    if (throttle === "dragend") return;
    const gap = throttle === 0 ? 0 : Math.min(Number(throttle) || 28, 28);
    const now = performance.now();
    if (!syncBusy && now - lastSync >= gap) {
      syncToModel();
      return;
    }
    syncDirty = true;
    if (throttleTimer === null) {
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
        if (syncDirty) syncToModel();
      }, Math.max(12, gap - (now - lastSync)));
    }
  }"""),
            ('    throttledSync();\n    draw();', '    throttledSync();\n    scheduleDraw();'),
            ('  canvas.addEventListener("mousemove", handleMove);', '  document.addEventListener("mousemove", handleMove);'),
            ('  canvas.addEventListener("touchmove", handleMove);', '  document.addEventListener("touchmove", handleMove, { passive: false });'),
            ("""  model.on("change:chart_base64", function () {
    chartImage.src = model.get("chart_base64");
  });""", """  model.on("change:chart_base64", function () {
    syncBusy = false;
    chartImage.src = model.get("chart_base64");
    if (syncDirty && isDragging) throttledSync();
  });"""),
        )
        _pk_touch = re.compile(r'coords = \{\s*x: event\.touches\[0\]\.clientX[^}]*\};')
        if all(_pk_esm.count(old) == 1 for old, _ in _pk_edits) and len(_pk_touch.findall(_pk_esm)) == 2:
            for _pk_old, _pk_new in _pk_edits:
                _pk_esm = _pk_esm.replace(_pk_old, _pk_new)
            _LHChartPuck._esm = _pk_touch.sub('coords = getCanvasCoords(event.touches[0]);', _pk_esm)

            def _sharp_png(fig):
                import base64, io
                buf = io.BytesIO()
                fig.savefig(buf, format='png', dpi=fig.dpi * 1.5, pil_kwargs={'compress_level': 1})
                return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()
            _puck_module.fig_to_base64 = _sharp_png
        else:
            sys.stderr.write('[lh-marimo] ChartPuck scaling patch did not match\n')
    except Exception as _puck_err:
        sys.stderr.write(f'[lh-marimo] ChartPuck theme patch skipped: {_puck_err}\n')
    try:
        from wigglystuff import SplineDraw as _LHSplineDraw
        _sd_raw = getattr(_LHSplineDraw, '_esm', '')
        _sd_esm = _sd_raw.read_text(encoding='utf-8') if isinstance(_sd_raw, Path) else str(_sd_raw)
        _sd_patched = _sd_esm.replace(
            ',z.style("fill",E)', ',z&&z.style("fill",E)', 1
        ).replace(
            ',z.attr("r",Number(b.value)*_()),x&&x.length>0&&H(),O()}let z=w.append("circle")',
            ';if(!z)return;z.attr("r",Number(b.value)*_()),x&&x.length>0&&H(),O()}var z=w.append("circle")', 1
        )
        if _sd_patched != _sd_esm:
            _LHSplineDraw._esm = _sd_patched
    except Exception:
        pass

    try:
        from wigglystuff import CircularSlider as _LHCircularSlider, CircularRangeSlider as _LHCircularRangeSlider
        for _cs_cls in (_LHCircularSlider, _LHCircularRangeSlider):
            _cs_raw = getattr(_cs_cls, '_esm', '')
            _cs_esm = _cs_raw.read_text(encoding='utf-8') if isinstance(_cs_raw, Path) else str(_cs_raw)
            _cs_old = """  function setSingleFromFraction(fraction) {
    const start = model.get("start");
    const stop = model.get("stop");
    const step = model.get("step");
    const raw = fractionToValue(fraction);
    model.set("value", snap(raw, start, stop, step));
    model.save_changes();
  }

  function setRangeFromFraction(which, fraction) {
    const start = model.get("start");
    const stop = model.get("stop");
    const step = model.get("step");
    const raw = fractionToValue(fraction);
    const snapped = snap(raw, start, stop, step);
    const current = model.get("value");
    let lo = current[0];
    let hi = current[1];
    if (which === "low") lo = snapped;
    else hi = snapped;
    model.set("value", [lo, hi]);
    model.save_changes();
  }"""
            _cs_new = """  let saveTimer = null;
  let pendingSave = false;
  let lastSave = 0;
  function scheduleSave(immediate = false) {
    if (immediate) {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      pendingSave = false;
      lastSave = performance.now();
      model.save_changes();
      return;
    }
    const now = performance.now();
    const wait = 28 - (now - lastSave);
    if (wait <= 0) {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      pendingSave = false;
      lastSave = now;
      model.save_changes();
    } else {
      pendingSave = true;
      if (!saveTimer) {
        saveTimer = setTimeout(() => {
          saveTimer = null;
          if (!pendingSave) return;
          pendingSave = false;
          lastSave = performance.now();
          model.save_changes();
        }, wait);
      }
    }
  }

  function setSingleFromFraction(fraction, immediate = false) {
    const start = model.get("start");
    const stop = model.get("stop");
    const step = model.get("step");
    const next = snap(fractionToValue(fraction), start, stop, step);
    if (next === model.get("value")) return;
    model.set("value", next);
    scheduleSave(immediate);
  }

  function setRangeFromFraction(which, fraction, immediate = false) {
    const start = model.get("start");
    const stop = model.get("stop");
    const step = model.get("step");
    const snapped = snap(fractionToValue(fraction), start, stop, step);
    const current = model.get("value");
    let lo = current[0];
    let hi = current[1];
    if (which === "low") lo = snapped;
    else hi = snapped;
    if (lo === current[0] && hi === current[1]) return;
    model.set("value", [lo, hi]);
    scheduleSave(immediate);
  }"""
            if _cs_old in _cs_esm:
                _cs_patched = (
                    _cs_esm.replace(_cs_old, _cs_new, 1)
                    .replace("setSingleFromFraction(fraction);", "setSingleFromFraction(fraction, true);", 1)
                    .replace(
                        "      model.set(\"value\", [newLow, newHigh]);\n      model.save_changes();",
                        "      model.set(\"value\", [newLow, newHigh]);\n      scheduleSave(false);",
                        1,
                    )
                    .replace(
                        "  function endDrag() {\n    dragging = null;\n    translateState = null;\n  }",
                        "  function endDrag() {\n    if (pendingSave) scheduleSave(true);\n    dragging = null;\n    translateState = null;\n  }",
                        1,
                    )
                    .replace(
                        "  return () => {\n    window.removeEventListener(\"mousemove\", moveDrag);",
                        "  return () => {\n    if (saveTimer) clearTimeout(saveTimer);\n    window.removeEventListener(\"mousemove\", moveDrag);",
                        1,
                    )
                )
                _cs_cls._esm = _cs_patched
    except Exception:
        pass

    try:
        from wigglystuff import TangleSlider as _LHTangleSlider
        _ts_raw = getattr(_LHTangleSlider, '_esm', '')
        _ts_esm = _ts_raw.read_text(encoding='utf-8') if isinstance(_ts_raw, Path) else str(_ts_raw)
        _ts_old = """    let updateTimeout;
    function debouncedUpdateModel() {
        clearTimeout(updateTimeout);
        updateTimeout = setTimeout(updateModel, 50); // Debounce for 100ms
    }"""
        _ts_new = """    let updateTimeout = null, lastUpdate = 0;
    function debouncedUpdateModel() {
        const now = performance.now();
        if (!updateTimeout && now - lastUpdate >= 24) {
            lastUpdate = now;
            updateModel();
            return;
        }
        if (updateTimeout) return;
        updateTimeout = setTimeout(() => {
            updateTimeout = null;
            lastUpdate = performance.now();
            updateModel();
        }, Math.max(8, 28 - (now - lastUpdate)));
    }"""
        if _ts_esm.count(_ts_old) == 1:
            _LHTangleSlider._esm = _ts_esm.replace(_ts_old, _ts_new, 1)
    except Exception:
        pass

_asset_tag = f"{marimo.__version__}-{secrets.token_hex(6)}"
asset_root = f'/lh-assets/marimo-{_asset_tag}'
MATH_ROOT = f'/lh-assets/math-{_asset_tag}'
${OFFLINE_ASSETS_PY}

# _localized_scripts asks to localize widgets too. Defer both sets of patches
# until package initialization completes, before the first importing cell resumes.
_patch_widget_assets = _localize_widgets

def _localize_widgets(math_root):
    lock = threading.Lock()

    class WidgetLoader(SourceFileLoader):
        def exec_module(self, module):
            super().exec_module(module)
            with lock:
                if finder in sys.meta_path:
                    sys.meta_path.remove(finder)
                    patch()

    class WidgetFinder:
        def find_spec(self, fullname, path=None, target=None):
            # Importing a submodule always initializes its parent first.
            if fullname != 'wigglystuff':
                return None
            spec = PathFinder.find_spec(fullname, path)
            if spec and isinstance(spec.loader, SourceFileLoader):
                spec.loader = WidgetLoader(fullname, spec.origin)
            return spec

    def patch():
        _lh_patch_widgets()
        try:
            _patch_widget_assets(math_root)
        except Exception as err:
            msg = f'offline widget assets unavailable: {err}'
            if msg not in _OFFLINE_PATCH_WARNINGS:
                _OFFLINE_PATCH_WARNINGS.append(msg)
            sys.stderr.write(f'[lh-marimo] {msg}\n')

    if 'wigglystuff' in sys.modules:
        patch()
    else:
        finder = WidgetFinder()
        sys.meta_path.insert(0, finder)

static_dir = Path(marimo.__file__).parent / '_static'

${BRIDGE_HTML_PY}

def installed_packages():
    return sorted({name.lower() for d in distributions() if (name := d.name)})

packages = None

def health(request):
    global packages
    if packages is None or request.query_params.get('refresh') == '1':
        packages = installed_packages()
    state = dict(ok=True, marimoVersion=marimo.__version__, packages=packages, pid=os.getpid())
    if _OFFLINE_PATCH_WARNINGS:
        state['offlinePatchWarnings'] = list(_OFFLINE_PATCH_WARNINGS)
    if hmac.compare_digest(request.headers.get('x-lh-secret', '').encode(), SECRET.encode()):
        worker = VALIDATOR.standby
        proc = VALIDATOR.active.get(worker)
        state.update(validatorCount=len(VALIDATOR.active),
            standbyPid=proc.pid if proc and worker.log.tail.ready else None)
    return JSONResponse(state,
        headers={'X-LH-Instance': hashlib.sha256(SECRET.encode()).hexdigest()})

# Install the same guard before the notebook, while keeping its __main__ semantics.
VALIDATOR_RUNNER = ${JSON.stringify(OFFLINE_PY)} + r'''
import os as _lh_os, sys
_lh_hdir = _lh_os.environ.pop('LH_HELPERS_DIR', '')
if _lh_hdir and _lh_hdir not in sys.path:
    sys.path.insert(0, _lh_hdir)

def _warm_framework():
    import marimo
    from marimo._lint import run_check
    from marimo._ast.load import load_app
    app = marimo.App()

    @app.cell
    def _():
        import marimo as mo
        import numpy
        import plotly.graph_objects as go
        mo.ui.slider(0, 1, value=0)
        mo.ui.plotly(go.Figure(go.Scatter(x=[0], y=[0])))
        return

    app.run()

def _accept_once():
    import json, os, threading, time
    deadline = float(sys.argv[1])
    stop = threading.Timer(max(0, deadline - time.monotonic()), os._exit, (0,))
    stop.daemon = True
    stop.start()
    # Prime the lazy script runner and serializers in the standby's own cwd.
    try:
        _warm_framework()
    except Exception as err:
        print(f'[lh-marimo] validator warmup skipped: {err}', file=sys.stderr)
    print('READY', flush=True)
    # No pending synchronous read during Windows DLL initialization. The final
    # newline commits the job; an incomplete write can never run user code.
    if os.name == 'nt':
        import _winapi, msvcrt
        handle = msvcrt.get_osfhandle(0)
        ready_at = time.monotonic()
        while not _winapi.PeekNamedPipe(handle, 0)[0]:
            elapsed = time.monotonic() - ready_at
            time.sleep(.002 if elapsed < .5 else .008 if elapsed < 2.5 else .020)
    line = sys.stdin.buffer.readline()
    if not line.endswith(b'\n') or time.monotonic() >= deadline:
        os._exit(0)
    stop.cancel()
    job = json.loads(line)
    with open(os.devnull, 'rb') as null:
        os.dup2(null.fileno(), 0)
    os.chdir(job['cwd'])
    sys.argv = [sys.argv[0], job['path'], job['notes'], job['receipt'], job['token']]

if len(sys.argv) == 2:
    _accept_once()
del _accept_once, _warm_framework
''' + ${JSON.stringify(VALIDATOR_RUNNER_PY)}

def spawn_validator(directory, log, args, standby):
    env = {k:v for k,v in os.environ.items() if not SENSITIVE.search(k)}
    env.update(MPLBACKEND='Agg', PYTHONIOENCODING='utf-8', OMP_NUM_THREADS='1',
        OPENBLAS_NUM_THREADS='1', MKL_NUM_THREADS='1', NUMEXPR_NUM_THREADS='1',
        VECLIB_MAXIMUM_THREADS='1', BLIS_NUM_THREADS='1', LH_HELPERS_DIR=_LH_DIR)
    runner = directory / '_lh_offline_runner.py'
    runner.write_text(VALIDATOR_RUNNER, encoding='utf-8')
    with _offline_allow_process():
        return subprocess.Popen([sys.executable, '-I', '-X', 'utf8', str(runner), *args], cwd=directory, env=env,
            stdin=subprocess.PIPE if standby else subprocess.DEVNULL, bufsize=0,
            stdout=log, stderr=log, start_new_session=os.name != 'nt')

${VALIDATOR_CLEANUP_PY}

# Installed before Popen, so _LogTail's drain thread signals even a split READY line.
class _StandbyTail(bytearray):
    ready = False

    def __init__(self, event):
        super().__init__()
        self.event = event

    def extend(self, chunk):
        super().extend(chunk)
        if not self.ready and self.endswith((b'READY\n', b'READY\r\n')):
            self.ready = True
            self.event.set()

class _Validators:
    def __init__(self):
        self.lock = threading.Lock()
        self.closed = False
        self.active = {}
        self.standby = None

    def _spawn(self, path=None, args=None):
        # Hold the registry lock through Popen: shutdown can never snapshot a
        # partially launched worker. Its stack owns the directory until exit.
        worker = ExitStack()
        self.active[worker] = None
        try:
            worker.log = _LogTail()
            with worker.log.writer:
                if path is None:
                    worker.ready_event = threading.Event()
                    worker.log.tail = _StandbyTail(worker.ready_event)
                    directory = Path(worker.enter_context(tempfile.TemporaryDirectory()))
                    worker.started = time.monotonic()
                    worker.deadline = worker.started + 45
                    args = [str(worker.deadline)]
                else:
                    directory = path.parent
                proc = worker.enter_context(spawn_validator(directory, worker.log, args, path is None))
                worker.callback(kill_validator, proc)
                self.active[worker] = proc
                return worker
        except BaseException:
            self._close(worker)
            raise

    def _close(self, worker):
        if self.standby is worker:
            self.standby = None
            worker.ready_event.set()
        worker.close()
        del self.active[worker]

    def _prepare(self):
        with self.lock:
            if self.closed or self.standby or len(self.active) >= 2:
                return
            worker = self.standby = self._spawn()
            proc = self.active[worker]
        proc.wait()
        worker.ready_event.set()
        with self.lock:
            if self.standby is worker:
                self._close(worker)

    def start(self, stack, path, notes, receipt, token, lease):
        with self.lock:
            candidate = self.standby
            if candidate and (candidate.ready_event.is_set() or self.active[candidate].poll() is not None):
                candidate = None
        if candidate:
            # A full framework warmup can exceed a second. Avoid paying for
            # both a partial wait and another cold Python on consecutive jobs.
            until = min(candidate.started + 2.5, candidate.deadline - .1)
            while not lease.cancelled:
                remaining = until - time.monotonic()
                if remaining <= 0 or candidate.ready_event.wait(min(.08, remaining)):
                    break
        with self.lock:
            if lease.cancelled:
                raise RuntimeError('Validation cancelled')
            if self.closed:
                raise RuntimeError('Validator is shutting down')
            worker = self.standby
            if worker:
                proc = self.active[worker]
                alive = proc.poll() is None and time.monotonic() < worker.deadline - .1
                if alive and worker.log.tail.ready:
                    self.standby = None
                    payload = json.dumps(dict(path=str(path), notes=str(notes), receipt=str(receipt),
                        token=token, cwd=str(path.parent))).encode() + b'\n'
                    # Unbuffered, single write. Only a broken pipe or a short
                    # write proves that the terminating newline was not sent.
                    try:
                        sent = proc.stdin.write(payload)
                    except BrokenPipeError:
                        sent = 0
                    except OSError:
                        self._close(worker)
                        raise
                    if sent != len(payload):
                        self._close(worker)
                        worker = None
                else:
                    if not alive or len(self.active) >= 2:
                        self._close(worker)
                    worker = None
            if worker is None:
                worker = self._spawn(path, [str(path), str(notes), str(receipt), token])
            stack.callback(self.release, worker)
            # Pre-spawn the next standby IN PARALLEL while this validation executes so
            # back-to-back validations hit a warm standby instead of sawtoothing cold.
            if not self.closed and not self.standby and len(self.active) < 2:
                threading.Thread(target=self._prepare, daemon=True).start()
            return self.active[worker], worker.log

    def release(self, worker):
        with self.lock:
            if worker in self.active:
                self._close(worker)
            if not self.closed and not self.standby and len(self.active) < 2:
                threading.Thread(target=self._prepare, daemon=True).start()

    def shutdown(self):
        with self.lock:
            self.closed = True
            for worker in list(self.active):
                self._close(worker)
        if _UNCERTAIN_VALIDATOR_CLEANUP.is_set():
            raise RuntimeError('Could not verify cleanup of managed validators')

if __name__ == '__main__':
    VALIDATOR = _Validators()
    atexit.register(VALIDATOR.shutdown)

${KERNEL_STARTUP_PY}
if sys.platform == 'win32':
    try:
        from marimo._runtime.runtime import Kernel
        _serialize_startup(Kernel)
    except (ImportError, AttributeError, TypeError):
        sys.stderr.write('[lh-marimo] kernel startup guard unavailable\n')

def dry_run(code, timeout, lease):
    with tempfile.TemporaryDirectory() as tmp, ExitStack() as stack:
        path = Path(tmp) / 'visualizer.py'
        path.write_bytes(code.encode('utf-8'))
        notes, receipt = path.with_name('_lh_notes.json'), path.with_name('_lh_receipt')
        token = secrets.token_hex(24)
        proc, log = VALIDATOR.start(stack, path, notes, receipt, token, lease)
        lease.bind(proc)
        try:
            proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            if not notes.exists() or not receipt.exists() or receipt.read_bytes() != token.encode():
                return f'Notebook validation timed out after {timeout:g} seconds'
            return None
        if not receipt.exists() or receipt.read_bytes() != token.encode():
            if proc.returncode:
                return log.finish() or f'Python exited {proc.returncode}'
            return 'Notebook validation exited without a valid completion receipt'
        try:
            lease.report.update(json.loads(notes.read_text(encoding='utf-8')))
        except (OSError, ValueError):
            pass

async def source_request(request):
    if not hmac.compare_digest(request.headers.get('x-lh-secret', '').encode(), SECRET.encode()):
        return JSONResponse({'ok':False},status_code=403)
    if not ADMISSION.acquire(blocking=False):
        return JSONResponse({'error':'Validation busy; retry shortly'},status_code=429,headers={'Retry-After':'1'})
    try:
        data = await limited_json(request)
        if request.url.path.endswith('/normalize'):
            code, notices = normalize_source(data['code'])
            if len(code.encode()) > MAX_SOURCE_BYTES:
                raise HTTPException(413, 'Normalized notebook too large')
            return JSONResponse(dict(code=code, normalized=notices))
        return await validate(request,data)
    except HTTPException as exc:
        return JSONResponse({'error':str(exc.detail)}, status_code=exc.status_code)
    except (ValueError, TypeError, SyntaxError, RecursionError) as exc:
        return JSONResponse({'error':str(exc)[:1500]},status_code=400)
    finally:
        ADMISSION.release()

${HOST_AUDIT_PY}

def _lh_split_bridge(bridge_html, asset_root):
    def asset(text, suffix):
        data = text.encode('utf-8')
        name = 'lh-bridge-' + hashlib.sha256(data).hexdigest()[:8] + suffix
        (asset_root / name).write_bytes(data)
        return name

    css, widgets, script = bridge_html.split('</style>', 2)
    css = css.removeprefix('<style>')
    widget_css = widgets.removeprefix('<style id="lh-widget-styles">')
    bootstrap, start, tail = script.partition('window.__lhExtStart=1;')
    extension = ''
    if start:
        extension, end, after = tail.partition('window.__lhExtEnd=1;')
        if not end:
            raise ValueError('Missing bridge enhancement end marker')
        bootstrap += after

    stylesheet = asset(css, '.css')
    bundle = asset('window.__lhWidgetCss=' + json.dumps(widget_css) + ';\n' + extension, '.js')
    html = (f'<link rel="stylesheet" href="/lh-assets/{stylesheet}">' + bootstrap +
            f'<script defer src="/lh-assets/{bundle}"></script>')
    return html, stylesheet, bundle

local_assets = Path(__file__).parent / '_lh_marimo_assets'
localized_scripts = _localized_scripts(static_dir, local_assets, math_root=MATH_ROOT)
BRIDGE_HTML, bridge_css, bridge_js = _lh_split_bridge(BRIDGE_HTML, local_assets)

class SharedStatic(StaticFiles):
    def __init__(self, directory, *, immutable, **kwargs):
        super().__init__(directory=directory, **kwargs)
        self.immutable = immutable

    def lookup_path(self, path):
        local = localized_scripts.get(path.replace(os.sep, '/')) if self.directory == static_dir else None
        return (local, os.stat(local)) if local else super().lookup_path(path)

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        public = self.immutable and response.status_code in (200, 206, 304)
        response.headers['Cache-Control'] = 'public, max-age=31536000, immutable' if public else 'no-store'
        return response

# Expose only the two current content hashes, never the local directory.
def bridge_routes(immutable):
    static = SharedStatic(local_assets, immutable=immutable)
    def route(name, mime):
        async def serve(request):
            response = await static.get_response(name, request.scope)
            if response.status_code == 200:
                response.headers['Content-Type'] = mime + '; charset=utf-8'
            return response
        return Route('/lh-assets/' + name, serve)
    return [route(bridge_css, 'text/css'), route(bridge_js, 'application/javascript')]

static_assets = SharedStatic(static_dir, immutable=True)
math_assets = SharedStatic(sys.argv[4], immutable=True, check_dir=False)
notebooks_dir = str(Path(__file__).parent / 'notebooks')
# Select the Windows add_reader-compatible policy before uvicorn creates its
# loop. The rest of marimo's server imports aren't needed for validation.
from marimo._utils.asyncio_utils import initialize_asyncio
initialize_asyncio()
_notebooks = None

async def notebooks(scope, receive, send):
    global _notebooks
    # No await during construction: all requests share one directory/session cache.
    if _notebooks is None:
        _notebooks = marimo.create_asgi_app(quiet=True, include_code=sys.argv[2]=='true', session_ttl=int(sys.argv[3]),
            show_tracebacks=True, html_head=BRIDGE_HTML, asset_url=asset_root).with_dynamic_directory(path='/nb', directory=notebooks_dir).build()
    await _notebooks(scope, receive, send)

private = Starlette(routes=[
    *bridge_routes(False),
    Route('/lh-api/health', health),
    Route('/lh-api/validate', source_request, methods=['POST']),
    Route('/lh-api/normalize', source_request, methods=['POST']),
    Mount(asset_root, app=SharedStatic(static_dir, immutable=False)),
    Mount(MATH_ROOT, app=SharedStatic(sys.argv[4], immutable=False, check_dir=False)),
    Mount('/', app=notebooks),
])
# No bare-origin fallback: browser capability guards every notebook HTTP/WS endpoint.
app = Starlette(routes=[
    *bridge_routes(True),
    Mount(CAP_PATH, app=private), Mount(asset_root, app=static_assets), Mount(MATH_ROOT, app=math_assets),
])
app.add_middleware(TrustedHostMiddleware, allowed_hosts=['127.0.0.1'])
asgi_app = LocalPerimeter(app, origin='http://127.0.0.1:'+sys.argv[1])
${OWNER_SHUTDOWN_PY}
if __name__ == '__main__':
    config = uvicorn.Config(asgi_app, host='127.0.0.1', port=int(sys.argv[1]), log_level='warning', access_log=False, timeout_graceful_shutdown=2)
    class HostServer(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets)
            if self.started:
                print('READY', flush=True)
    serve_owned(HostServer(config), VALIDATOR, sys.stdin.buffer)
`;

