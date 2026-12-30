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
